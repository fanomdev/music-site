/**
 * Side B API — Cloudflare Worker.
 *
 * Same routes as the Express server in server/index.mjs, backed by the shared InnerTube and
 * lyrics modules. The static frontend is hosted on Vercel and reaches this Worker through a
 * same-origin rewrite (/api/*), so the browser only ever talks to one origin.
 *
 * Routes:
 *   GET  /api/health
 *   GET  /api/search?q=&limit=           (public search page HTML; pinned-region fallback)
 *   GET  /api/track/:videoId
 *   GET  /api/stream/:videoId?itag=      (Range requests passed through to googlevideo; falls back
 *                                         to the pinned-region Egress Durable Object when YouTube
 *                                         refuses the Worker's own egress)
 *   GET  /api/cover/:videoId             (cached at the edge for 6 hours)
 *   GET  /api/lyrics?title=&artist=&album=&duration=&isrc=&videoId=&provider=
 *   GET  /api/account/profile            (Authorization: Bearer <Google OAuth token>)
 *   GET  /api/account/playlists          (Authorization: Bearer <Google OAuth token>)
 *   GET  /api/account/history            (Authorization: Bearer <Google OAuth token>)
 *   GET  /api/playlist?list=<id>         (public playlists; Bearer token for the listener's own)
 *   GET  /api/video-types?ids=<a,b,…>    (music label of up to 40 videos, anonymous)
 */

import {
  AccountError,
  MUSIC_TYPE_BATCH,
  PlaybackError,
  getAccountHistory,
  getAccountPlaylists,
  getAccountProfile,
  getMusicTypes,
  getPlaylistTracks,
  getTrack,
  openStream,
  searchSongsHtml,
  setSessionCookie,
} from "../shared/innertube.mjs";
import { resolveLyrics } from "../shared/lyrics.mjs";

export { Egress } from "./egress.mjs";

const VERSION = "2.0.0";

// YouTube periodically refuses the Worker's own egress with a bot check (LOGIN_REQUIRED). A Durable
// Object pinned to one of these regions makes its outbound requests from clean addresses: it
// resolves the track and proxies the audio back (see worker/egress.mjs). The Worker tries its own
// egress first and falls back to these regions when it is refused. YouTube refuses address ranges
// in waves, so the list covers several continents; the last region that worked is tried first.
const EGRESS_HINTS = ["weur", "eeur", "enam", "wnam", "sam", "afr", "me", "apac", "oc"];
const DIRECT_COOLDOWN_MS = 5 * 60 * 1000;
let preferredHint = EGRESS_HINTS[0];
let directBlockedUntil = 0;

function orderedHints() {
  return [preferredHint, ...EGRESS_HINTS.filter((hint) => hint !== preferredHint)];
}

function egressStub(env, hint) {
  return env.EGRESS.get(env.EGRESS.idFromName(`egress:${hint}`), { locationHint: hint });
}

function corsHeaders(base) {
  const headers = new Headers(base);
  for (const [key, value] of Object.entries(CORS_HEADERS)) headers.set(key, value);
  return headers;
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range, Content-Type, Accept, Authorization",
  "Access-Control-Expose-Headers":
    "Content-Length, Content-Range, Accept-Ranges, X-SideB-Itag, X-SideB-Bitrate, X-SideB-Title",
  "Access-Control-Max-Age": "86400",
};

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
      ...headers,
    },
  });
}

function empty(status = 404, headers = {}) {
  return new Response(null, { status, headers: { ...CORS_HEADERS, ...headers } });
}

/* ------------------------------------------------------------------ */
/* Handlers                                                            */
/* ------------------------------------------------------------------ */

function handleHealth() {
  return json({
    ok: true,
    name: "Side B",
    version: VERSION,
    mode: "cloudflare",
    runtime: "cloudflare-workers",
    uptime: 0,
    time: new Date().toISOString(),
  });
}

async function handleCover(videoId, ctx) {
  if (!VIDEO_ID_RE.test(videoId)) return empty(400);

  const cache = caches.default;
  const cacheKey = new Request(`https://sideb-cover.internal/${videoId}`, { method: "GET" });
  const cached = await cache.match(cacheKey).catch(() => undefined);
  if (cached) {
    return new Response(cached.body, {
      status: 200,
      headers: {
        "Content-Type": cached.headers.get("content-type") || "image/jpeg",
        "Cache-Control": "public, max-age=21600",
        ...CORS_HEADERS,
      },
    });
  }

  try {
    let upstream = await fetch(`https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!upstream.ok) {
      upstream = await fetch(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, {
        signal: AbortSignal.timeout(8000),
      });
    }
    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      return empty(404);
    }
    const type = upstream.headers.get("content-type") || "image/jpeg";
    const body = await upstream.arrayBuffer();
    const response = new Response(body, {
      status: 200,
      headers: {
        "Content-Type": type,
        "Cache-Control": "public, max-age=21600",
        ...CORS_HEADERS,
      },
    });
    ctx.waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
    return response;
  } catch {
    return empty(502);
  }
}

async function handleSearch(url, env) {
  const query = String(url.searchParams.get("q") || "").trim();
  const limit = Math.min(30, Math.max(1, Number(url.searchParams.get("limit")) || 20));
  if (!query) return json({ query, results: [] });
  const ok = (results) => json({ query, results }, 200, { "Cache-Control": "public, max-age=60" });

  // 1. The public YouTube Music search page (HTML), fetched from the Worker's own egress.
  //    InnerTube's search POST is refused from datacenter egress (403 "Sorry" page), while the
  //    search page itself still renders and carries the results in its embedded initial data.
  let detail = "";
  try {
    const results = await searchSongsHtml(query, limit);
    if (results.length > 0) return ok(results);
    detail = "Search page returned no songs.";
  } catch (error) {
    detail = error?.message || String(error);
  }

  // 2. A Durable Object pinned to a region with clean egress (same fallback as streams).
  if (env?.EGRESS) {
    for (const hint of orderedHints()) {
      try {
        const target = new URL("https://egress.internal/search");
        target.searchParams.set("q", query);
        target.searchParams.set("limit", String(limit));
        const res = await egressStub(env, hint).fetch(target.toString());
        if (!res.ok) continue;
        const data = await res.json().catch(() => null);
        if (data && Array.isArray(data.results) && data.results.length > 0) {
          preferredHint = hint;
          return ok(data.results);
        }
      } catch {
        // Try the next region.
      }
    }
  }

  return json(
    {
      error: "SEARCH_UNAVAILABLE",
      message: "YouTube Music search is not reachable right now. Your local library still works.",
      detail: detail || "YouTube refused search from every egress region.",
    },
    502,
  );
}

async function handleTrack(videoId, env) {
  try {
    const track = await getTrack(videoId);
    if (track && track.playable && track.title) return json({ track });
    // The Worker's egress may be refused by YouTube's bot check; metadata from a pinned region
    // still resolves, so direct links keep working.
    if (env?.EGRESS) {
      for (const hint of orderedHints()) {
        try {
          const res = await egressStub(env, hint).fetch(`https://egress.internal/track?id=${encodeURIComponent(videoId)}`);
          if (!res.ok) continue;
          const data = await res.json();
          if (data?.track?.playable) {
            preferredHint = hint;
            return json({ track: data.track });
          }
        } catch {
          // Try the next region.
        }
      }
    }
    if (!track) return json({ error: "NOT_FOUND", message: "Track not found." }, 404);
    return json({ track });
  } catch (error) {
    return json(
      {
        error: error?.code || "TRACK_UNAVAILABLE",
        message: error?.message || "Could not load track information.",
      },
      error instanceof PlaybackError ? 400 : 502,
    );
  }
}

// Forward a single byte range as the browser sent it (including open-ended "bytes=N-").
// Multi-range and suffix requests are rare for audio; drop them and let upstream send the whole file.
function normalizeUpstreamRange(range) {
  if (typeof range !== "string") return undefined;
  const match = /^bytes=(\d+)-(\d*)$/.exec(range.trim());
  if (!match) return undefined;
  return `bytes=${match[1]}-${match[2]}`;
}

function streamErrorJson(error) {
  const throttled = error instanceof PlaybackError && error.code === "LOGIN_REQUIRED";
  const status = error instanceof PlaybackError ? (throttled ? 503 : 502) : 502;
  const message = throttled
    ? "YouTube is busy for this track right now. Pick another version or try the next song."
    : error instanceof PlaybackError
      ? error.message
      : "The stream could not be resolved right now.";
  return {
    status,
    data: {
      error: throttled ? "STREAM_BUSY" : error?.code || "STREAM_UNAVAILABLE",
      message,
      detail: throttled ? "YouTube temporarily refused the stream." : error?.message || String(error),
    },
  };
}

function streamAudioResponse(resolved, upstream, head) {
  const headers = {
    "Content-Type": resolved.mimeType || upstream.headers.get("content-type") || "audio/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "X-SideB-Itag": String(resolved.itag),
    "X-SideB-Bitrate": String(resolved.bitrate || ""),
    ...CORS_HEADERS,
  };
  if (resolved.title) headers["X-SideB-Title"] = encodeURIComponent(resolved.title);
  const length = upstream.headers.get("content-length");
  const contentRange = upstream.headers.get("content-range");
  if (length) headers["Content-Length"] = length;
  if (contentRange) headers["Content-Range"] = contentRange;

  if (!upstream.body || head) {
    upstream.body?.cancel().catch(() => {});
    return new Response(null, { status: upstream.status, headers });
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}

async function handleStream(videoId, url, request, env) {
  if (!VIDEO_ID_RE.test(videoId)) {
    return json({ error: "INVALID_VIDEO", message: "That video id is not valid." }, 400);
  }
  const range = normalizeUpstreamRange(request.headers.get("range") || undefined);
  const itag = url.searchParams.get("itag") ? Number(url.searchParams.get("itag")) : undefined;
  const head = request.method === "HEAD";
  const hasEgress = Boolean(env?.EGRESS);

  // 1. The Worker's own egress, unless it was refused by YouTube's bot check recently.
  let directError = null;
  if (!hasEgress || Date.now() >= directBlockedUntil) {
    try {
      const { resolved, upstream } = await openStream(videoId, { itag, range });
      if (upstream.ok || upstream.status === 206) return streamAudioResponse(resolved, upstream, head);
      await upstream.body?.cancel().catch(() => {});
      const code = upstream.status === 403 || upstream.status === 410 ? "STREAM_EXPIRED" : "STREAM_UNAVAILABLE";
      directError = {
        status: 502,
        data: {
          error: code,
          message:
            code === "STREAM_EXPIRED"
              ? "YouTube rejected the audio link. Try again or pick the next track."
              : "YouTube did not return audio for this track.",
          detail: `Upstream HTTP ${upstream.status}`,
        },
      };
    } catch (error) {
      directError = streamErrorJson(error);
      if (error instanceof PlaybackError && error.code === "LOGIN_REQUIRED") {
        directBlockedUntil = Date.now() + DIRECT_COOLDOWN_MS;
      }
    }
  }

  // 2. A Durable Object pinned to a region with clean egress resolves the stream and proxies the
  //    audio bytes back. Objects are tried in order and the last working region is preferred.
  let lastError = directError;
  if (hasEgress) {
    for (const hint of orderedHints()) {
      try {
        const target = new URL("https://egress.internal/stream");
        target.searchParams.set("id", videoId);
        if (range) target.searchParams.set("range", range);
        if (itag) target.searchParams.set("itag", String(itag));
        const res = await egressStub(env, hint).fetch(target.toString(), { method: head ? "HEAD" : "GET" });
        if (res.status === 200 || res.status === 206) {
          preferredHint = hint;
          return new Response(res.body, { status: res.status, headers: corsHeaders(res.headers) });
        }
        const data = await res.json().catch(() => null);
        if (data) lastError = { status: res.status, data };
        // A 4xx means the request itself is wrong; another region will not help.
        if (res.status >= 400 && res.status < 500) break;
      } catch (error) {
        lastError = {
          status: 502,
          data: {
            error: "STREAM_UNAVAILABLE",
            message: "The stream could not be resolved right now.",
            detail: error?.message || String(error),
          },
        };
      }
    }
  }

  return json(
    lastError?.data || { error: "STREAM_UNAVAILABLE", message: "The stream could not be resolved right now." },
    lastError?.status || 502,
  );
}

async function handleLyrics(url) {
  const videoId = String(url.searchParams.get("videoId") || "");
  const meta = {
    title: String(url.searchParams.get("title") || "").trim(),
    artist: String(url.searchParams.get("artist") || "").trim(),
    album: String(url.searchParams.get("album") || "").trim(),
    duration: Number(url.searchParams.get("duration")) || 0,
    isrc: String(url.searchParams.get("isrc") || "").trim(),
    videoId: VIDEO_ID_RE.test(videoId) ? videoId : "",
    provider: String(url.searchParams.get("provider") || "").trim(),
  };
  if (!meta.title) {
    return json({ error: "MISSING_TITLE", message: "A track title is required to look up lyrics." }, 400);
  }
  try {
    const result = await resolveLyrics(meta);
    return json(result);
  } catch (error) {
    return json(
      { error: "LYRICS_UNAVAILABLE", message: "Lyrics lookup failed.", detail: error?.message || String(error) },
      502,
    );
  }
}


/* ------------------------------------------------------------------ */
/* Signed-in account                                                   */
/* ------------------------------------------------------------------ */

// The browser sends its Google OAuth access token as `Authorization: Bearer …` for account routes.
// The Worker only relays it to YouTube Music for that request; it is not stored or logged.
function accountErrorStatus(code) {
  if (code === "AUTH_REQUIRED" || code === "AUTH_EXPIRED") return 401;
  if (code === "SCOPE_MISSING") return 403;
  if (code === "PLAYLIST_UNAVAILABLE") return 404;
  if (code === "INVALID_PLAYLIST") return 400;
  return 502;
}

function accountErrorBody(error) {
  if (error instanceof AccountError) return { error: error.code, message: error.message };
  return { error: "ACCOUNT_UNAVAILABLE", message: "YouTube Music did not answer right now." };
}

/**
 * Run an account lookup on the Worker's own egress, falling back to a pinned-region Durable
 * Object when YouTube refuses the Worker's address. Auth and input errors are returned as-is.
 */
async function runAccountTask(env, auth, fallbackPath, task) {
  let failure = { status: 502, data: { error: "ACCOUNT_UNAVAILABLE", message: "YouTube Music did not answer right now." } };
  try {
    return json(await task());
  } catch (error) {
    failure = { status: accountErrorStatus(error?.code), data: accountErrorBody(error) };
    if (error instanceof AccountError && error.code !== "ACCOUNT_UNAVAILABLE") return json(failure.data, failure.status);
  }
  if (env?.EGRESS) {
    for (const hint of orderedHints()) {
      try {
        const res = await egressStub(env, hint).fetch(`https://egress.internal${fallbackPath}`, {
          headers: auth ? { Authorization: auth } : {},
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data) {
          preferredHint = hint;
          return json(data);
        }
        if (data) failure = { status: res.status, data };
        if (res.status === 400 || res.status === 401 || res.status === 403) break;
      } catch {
        // Try the next region.
      }
    }
  }
  return json(failure.data, failure.status);
}

function handleAccountProfile(request, env) {
  const auth = request.headers.get("authorization") || "";
  if (!auth.trim()) return json({ error: "AUTH_REQUIRED", message: "Sign in with Google to continue." }, 401);
  return runAccountTask(env, auth, "/account/profile", async () => ({ profile: await getAccountProfile(auth) }));
}

function handleAccountPlaylists(request, env) {
  const auth = request.headers.get("authorization") || "";
  if (!auth.trim()) return json({ error: "AUTH_REQUIRED", message: "Sign in with Google to continue." }, 401);
  return runAccountTask(env, auth, "/account/playlists", async () => ({ playlists: await getAccountPlaylists(auth) }));
}

function handleAccountHistory(request, env) {
  const auth = request.headers.get("authorization") || "";
  if (!auth.trim()) return json({ error: "AUTH_REQUIRED", message: "Sign in with Google to continue." }, 401);
  return runAccountTask(env, auth, "/account/history", async () => ({ sections: await getAccountHistory(auth) }));
}

function handlePlaylist(url, request, env) {
  const list = String(url.searchParams.get("list") || "").trim();
  if (!/^[A-Za-z0-9_-]{2,100}$/.test(list)) {
    return json({ error: "INVALID_PLAYLIST", message: "That playlist link is not valid." }, 400);
  }
  const auth = request.headers.get("authorization") || "";
  return runAccountTask(env, auth, `/playlist?list=${encodeURIComponent(list)}`, async () => ({
    playlist: await getPlaylistTracks(list, auth),
  }));
}

// Anonymous: the music label (song / music video / other) of up to MUSIC_TYPE_BATCH videos, used
// to keep imported YouTube playlists to songs. The browser sends one small batch per call.
function handleVideoTypes(url, env) {
  const ids = String(url.searchParams.get("ids") || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (ids.length === 0 || ids.length > MUSIC_TYPE_BATCH || ids.some((id) => !/^[A-Za-z0-9_-]{11}$/.test(id))) {
    return json({ error: "INVALID_REQUEST", message: "Ask for up to 40 video ids at a time." }, 400);
  }
  return runAccountTask(env, "", `/video-types?ids=${encodeURIComponent(ids.join(","))}`, async () => ({
    types: await getMusicTypes(ids),
  }));
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */

export default {
  async fetch(request, env, ctx) {
    // Optional: a signed-in YouTube cookie (set with `wrangler secret put YT_COOKIE`) lets InnerTube
    // player calls pass YouTube's datacenter-IP bot check. Without it, resolution is anonymous.
    setSessionCookie(env?.YT_COOKIE || env?.COOKIE || "");
    const method = request.method.toUpperCase();
    if (method === "OPTIONS") return empty(204);

    const url = new URL(request.url);
    const segments = url.pathname.split("/").filter(Boolean);

    try {
      if (segments[0] !== "api") {
        return json({ error: "NOT_FOUND", message: "Side B API. See /api/health." }, 404);
      }

      if (method !== "GET" && method !== "HEAD") {
        return json({ error: "METHOD_NOT_ALLOWED", message: "Only GET and HEAD are supported." }, 405, {
          Allow: "GET, HEAD, OPTIONS",
        });
      }

      const [, route, param] = segments;

      if (route === "health" && !param) return handleHealth();
      if (route === "cover" && param && !segments[3]) return await handleCover(decodeURIComponent(param), ctx);
      if (route === "search" && !param) return await handleSearch(url, env);
      if (route === "track" && param && !segments[3]) return await handleTrack(decodeURIComponent(param), env);
      if (route === "stream" && param && !segments[3]) return await handleStream(decodeURIComponent(param), url, request, env);
      if (route === "lyrics" && !param) return await handleLyrics(url);
      if (route === "playlist" && !param) return await handlePlaylist(url, request, env);
      if (route === "video-types" && !param) return await handleVideoTypes(url, env);
      if (route === "account" && param && !segments[3]) {
        if (param === "profile") return await handleAccountProfile(request, env);
        if (param === "playlists") return await handleAccountPlaylists(request, env);
        if (param === "history") return await handleAccountHistory(request, env);
      }

      return json({ error: "NOT_FOUND", message: "Unknown API route." }, 404);
    } catch (error) {
      return json(
        { error: "INTERNAL", message: "Unexpected API error.", detail: error?.message || String(error) },
        500,
      );
    }
  },
};
