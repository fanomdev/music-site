/**
 * Google sign-in for Side B.
 *
 * Uses Google Identity Services' OAuth 2.0 token flow (implicit, browser-only) with the public
 * web client id. No client secret ever reaches the browser. The access token is kept in
 * sessionStorage so it lasts for this browser tab/session only, and is sent as a Bearer token to
 * Side B's own `/api/account/*` routes, which relay it to YouTube Music and never store it.
 */

const GIS_SRC = "https://accounts.google.com/gsi/client";
// YouTube Music's own backend (InnerTube) rejects the narrower `youtube.readonly` scope with
// ACCESS_TOKEN_SCOPE_INSUFFICIENT for account data (profile, library playlists, watch history);
// `youtube` is the scope it accepts. Side B only ever makes read requests with it.
const SCOPE = "https://www.googleapis.com/auth/youtube";
const TOKEN_KEY = "sideb.google.token";
const EXPIRES_KEY = "sideb.google.tokenExpiresAt";
/** Treat a token as expired slightly early so a request is never sent with a token about to lapse. */
const EXPIRY_MARGIN_MS = 60_000;

export interface GoogleToken {
  accessToken: string;
  /** Epoch milliseconds. */
  expiresAt: number;
}

export class AuthError extends Error {
  code: "AUTH_UNAVAILABLE" | "AUTH_CANCELLED" | "AUTH_FAILED";

  constructor(code: AuthError["code"], message: string) {
    super(message);
    this.name = "AuthError";
    this.code = code;
  }
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface TokenClientConfig {
  client_id: string;
  scope: string;
  callback: (response: TokenResponse) => void;
  error_callback?: (error: { type?: string; message?: string }) => void;
}

interface GoogleOAuth2 {
  initTokenClient: (config: TokenClientConfig) => TokenClient;
  revoke: (token: string, done?: () => void) => void;
}

declare global {
  interface Window {
    google?: { accounts?: { oauth2?: GoogleOAuth2 } };
  }
}

export function googleClientId(): string {
  return String(import.meta.env.VITE_GOOGLE_CLIENT_ID || "").trim();
}

export function isSignInConfigured(): boolean {
  return googleClientId().length > 0;
}

let gisPromise: Promise<GoogleOAuth2> | null = null;

function loadGis(): Promise<GoogleOAuth2> {
  const ready = window.google?.accounts?.oauth2;
  if (ready) return Promise.resolve(ready);
  if (gisPromise) return gisPromise;
  gisPromise = new Promise<GoogleOAuth2>((resolve, reject) => {
    const fail = () => {
      gisPromise = null;
      reject(new AuthError("AUTH_UNAVAILABLE", "Google sign-in couldn't load. Check your connection and try again."));
    };
    const script = document.createElement("script");
    script.src = GIS_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      const oauth2 = window.google?.accounts?.oauth2;
      if (oauth2) resolve(oauth2);
      else fail();
    };
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return gisPromise;
}

/* ------------------------------ token storage ------------------------------ */

export function loadStoredToken(): GoogleToken | null {
  try {
    const token = sessionStorage.getItem(TOKEN_KEY);
    const expiresAt = Number(sessionStorage.getItem(EXPIRES_KEY) || 0);
    if (!token || !Number.isFinite(expiresAt)) return null;
    if (expiresAt - EXPIRY_MARGIN_MS <= Date.now()) {
      clearStoredToken();
      return null;
    }
    return { accessToken: token, expiresAt };
  } catch {
    return null;
  }
}

function storeToken(token: GoogleToken): void {
  try {
    sessionStorage.setItem(TOKEN_KEY, token.accessToken);
    sessionStorage.setItem(EXPIRES_KEY, String(token.expiresAt));
  } catch {
    /* Private mode or full storage: the session simply won't survive a reload. */
  }
}

export function clearStoredToken(): void {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(EXPIRES_KEY);
  } catch {
    /* nothing to clear */
  }
}

/* ------------------------------ token flow ------------------------------ */

/**
 * Opens Google's account prompt and resolves with an access token for the YouTube scope.
 * Must be called from a user gesture (click). Rejects with an AuthError on cancel/failure.
 */
export async function requestGoogleToken(prompt: "" | "select_account" | "consent" = "select_account"): Promise<GoogleToken> {
  const clientId = googleClientId();
  if (!clientId) throw new AuthError("AUTH_UNAVAILABLE", "Google sign-in isn't set up for this build.");
  const oauth2 = await loadGis().catch((error: unknown) => {
    throw error instanceof AuthError ? error : new AuthError("AUTH_UNAVAILABLE", "Google sign-in couldn't load. Check your connection and try again.");
  });

  return new Promise<GoogleToken>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };
    try {
      const client = oauth2.initTokenClient({
        client_id: clientId,
        scope: SCOPE,
        callback: (response) => {
          const accessToken = response?.access_token || "";
          if (!accessToken) {
            finish(() => reject(new AuthError("AUTH_FAILED", "Sign-in didn't complete. Try again.")));
            return;
          }
          const lifetime = Number(response.expires_in) || 3600;
          const token: GoogleToken = { accessToken, expiresAt: Date.now() + lifetime * 1000 };
          storeToken(token);
          finish(() => resolve(token));
        },
        error_callback: (error) => {
          const type = error?.type || "";
          if (type === "popup_closed" || type === "popup_closed_by_user" || type === "access_denied") {
            finish(() => reject(new AuthError("AUTH_CANCELLED", "Sign-in was cancelled.")));
            return;
          }
          finish(() => reject(new AuthError("AUTH_FAILED", "Sign-in didn't complete. Try again.")));
        },
      });
      client.requestAccessToken(prompt ? { prompt } : undefined);
    } catch {
      finish(() => reject(new AuthError("AUTH_FAILED", "Sign-in didn't complete. Try again.")));
    }
  });
}

/** Ask Google to revoke the token and drop it from this session. Best effort. */
export async function revokeToken(accessToken: string): Promise<void> {
  clearStoredToken();
  if (!accessToken) return;
  try {
    const oauth2 = await loadGis();
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      const timer = window.setTimeout(finish, 2500);
      try {
        oauth2.revoke(accessToken, () => {
          window.clearTimeout(timer);
          finish();
        });
      } catch {
        window.clearTimeout(timer);
        finish();
      }
    });
  } catch {
    /* Revoking is best effort; the local token is already cleared. */
  }
}
