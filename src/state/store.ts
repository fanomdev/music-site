import { useSyncExternalStore } from "react";
import type {
  AccountPlaylist,
  AccountProfile,
  HistoryEntry,
  HistorySection,
  HistorySource,
  LyricLine,
  LyricsFont,
  LyricsProvider,
  LyricsResult,
  PersistedState,
  PlayerStyle,
  Playlist,
  RepeatMode,
  Route,
  Toast,
  Track,
  ViewName,
} from "../types";
import { ARTIST_ACCENTS, CATALOG_BY_ID, SEED_PLAYLISTS, STARTER_IDS } from "../data/catalog";
import { ApiError, fetchHistory, fetchPlaylist, fetchPlaylists, fetchProfile } from "../lib/account";
import { clearStoredToken, loadStoredToken, requestGoogleToken, revokeToken, type GoogleToken } from "../lib/auth";
import { DEFAULT_ACCENT, coverOf, extractAccent, peekAccent, type AccentPair } from "../lib/color";
import { clamp, uid } from "../lib/format";
import { importLocalFiles, loadLocalTracks, removeLocalRecord } from "../lib/local";
import { loadPersisted, savePersisted } from "../lib/storage";

/* ------------------------------------------------------------------ */
/* Routing                                                             */
/* ------------------------------------------------------------------ */

export function parseRoute(pathname: string): Route {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return { view: "home" };
  if (path === "/search") return { view: "search" };
  if (path === "/library") return { view: "library" };
  if (path === "/liked") return { view: "liked" };
  if (path === "/now") return { view: "now" };
  if (path === "/flow") return { view: "coverflow" };
  const playlist = /^\/playlist\/(.+)$/.exec(path);
  if (playlist) return { view: "playlist", id: decodeURIComponent(playlist[1]) };
  const artist = /^\/artist\/(.+)$/.exec(path);
  if (artist) return { view: "artist", id: decodeURIComponent(artist[1]) };
  return { view: "home" };
}

export function routeToPath(route: Route): string {
  switch (route.view) {
    case "home":
      return "/";
    case "search":
      return "/search";
    case "library":
      return "/library";
    case "liked":
      return "/liked";
    case "now":
      return "/now";
    case "coverflow":
      return "/flow";
    case "playlist":
      return `/playlist/${encodeURIComponent(route.id || "")}`;
    case "artist":
      return `/artist/${encodeURIComponent(route.id || "")}`;
    default:
      return "/";
  }
}

const VIEW_TITLES: Record<ViewName, string> = {
  home: "Home",
  search: "Search",
  library: "Library",
  liked: "Liked songs",
  now: "Now playing",
  coverflow: "Cover Flow",
  playlist: "Playlist",
  artist: "Artist",
};

export function viewTitle(view: ViewName): string {
  return VIEW_TITLES[view];
}

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

export type OverlayName = "queue" | "import" | "settings" | "newPlaylist";

export interface AccountHistoryState {
  status: "idle" | "loading" | "ready" | "error";
  sections: HistorySection[];
  message?: string;
  loadedAt?: number;
}

export interface AccountPlaylistsState {
  status: "idle" | "loading" | "ready" | "error";
  items: AccountPlaylist[];
  message?: string;
}

/** Snapshot copies the songs into Side B; linked re-reads the YouTube playlist when opened. */
export type PlaylistImportMode = "snapshot" | "linked";

export type ImportPlaylistResult = { ok: true; playlist: Playlist } | { ok: false; message: string };

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export interface AppState {
  route: Route;
  initialized: boolean;

  // library & user data
  likes: string[];
  history: HistoryEntry[];
  playlists: Playlist[];
  localTracks: Track[];
  userTracks: Record<string, Track>;

  // playback
  queue: Track[];
  queueIndex: number;
  current: Track | null;
  playing: boolean;
  buffering: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  repeat: RepeatMode;
  shuffle: boolean;
  playError: string | null;
  accent: AccentPair;

  // preferences & ui
  style: PlayerStyle;
  lyricsFont: LyricsFont;
  lyricsProvider: LyricsProvider;
  toasts: Toast[];
  overlays: Record<OverlayName, boolean>;
  playlistPicker: { trackId: string | null };

  // Google account (session token lives in sessionStorage; nothing is stored server-side)
  historySource: HistorySource;
  account: AccountProfile | null;
  accountToken: GoogleToken | null;
  accountBusy: boolean;
  accountHistory: AccountHistoryState;
  accountPlaylists: AccountPlaylistsState;
  refreshingPlaylistId: string | null;
}

type Listener = () => void;

const MAX_HISTORY = 24;

export class PlayerStore {
  private state: AppState;
  private listeners = new Set<Listener>();
  private audio: HTMLAudioElement;
  private registry = new Map<string, Track>();
  private order: number[] | null = null;
  private loadToken = 0;
  private retryCount = 0;
  private historyCounted = false;
  private toastSeq = 0;
  private lyricsCache = new Map<string, LyricsResult>();
  private lyricsInflight = new Map<string, Promise<LyricsResult>>();
  private initPromise: Promise<void> | null = null;
  private historyRequest = 0;
  private playlistsRequest = 0;
  private refreshAttempts = new Map<string, number>();

  constructor() {
    this.state = {
      route: typeof window !== "undefined" ? parseRoute(window.location.pathname) : { view: "home" },
      initialized: false,
      likes: [],
      history: [],
      playlists: SEED_PLAYLISTS,
      localTracks: [],
      userTracks: {},
      queue: [],
      queueIndex: -1,
      current: null,
      playing: false,
      buffering: false,
      currentTime: 0,
      duration: 0,
      volume: 0.8,
      muted: false,
      repeat: "off",
      shuffle: false,
      playError: null,
      accent: DEFAULT_ACCENT,
      style: "glass",
      lyricsFont: "sans",
      lyricsProvider: "auto",
      toasts: [],
      overlays: { queue: false, import: false, settings: false, newPlaylist: false },
      playlistPicker: { trackId: null },
      historySource: "local",
      account: null,
      accountToken: null,
      accountBusy: false,
      accountHistory: { status: "idle", sections: [] },
      accountPlaylists: { status: "idle", items: [] },
      refreshingPlaylistId: null,
    };
    this.audio = new Audio();
    this.audio.preload = "auto";
    this.bindAudio();
  }

  /* ------------------------------ plumbing ------------------------------ */

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = (): AppState => this.state;

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private setState(patch: Partial<AppState> | ((state: AppState) => Partial<AppState>)): void {
    const next = typeof patch === "function" ? patch(this.state) : patch;
    this.state = { ...this.state, ...next };
    this.emit();
  }

  /* ------------------------------ init ------------------------------ */

  init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.doInit();
    return this.initPromise;
  }

  private async doInit(): Promise<void> {
    const persisted = loadPersisted();

    // 1) Built-in catalog is always available.
    for (const [id, track] of CATALOG_BY_ID) this.registry.set(id, track);

    // 2) Restore user data.
    const userTracks: Record<string, Track> = { ...(persisted?.tracks || {}) };
    for (const [id, track] of Object.entries(userTracks)) {
      if (!this.registry.has(id) && track && track.id) this.registry.set(id, { ...track, localUrl: undefined, localCoverUrl: undefined });
    }

    // 3) Restore local files.
    const localTracks = await loadLocalTracks();
    for (const track of localTracks) this.registry.set(track.id, track);

    const playlists = (persisted?.playlists?.length ? persisted.playlists : SEED_PLAYLISTS).map((playlist) => ({
      ...playlist,
      accent: playlist.accent || ARTIST_ACCENTS[0],
      trackIds: Array.isArray(playlist.trackIds) ? playlist.trackIds : [],
    }));

    // 4) Rebuild the queue.
    const queue = (persisted?.queueIds || []).map((id) => this.registry.get(id)).filter((track): track is Track => Boolean(track));
    let queueIndex = clamp(persisted?.queueIndex ?? 0, 0, Math.max(0, queue.length - 1));
    if (queue.length === 0) queueIndex = -1;

    let current: Track | null = queueIndex >= 0 ? queue[queueIndex] : null;
    if (!current && persisted?.lastTrackId) current = this.registry.get(persisted.lastTrackId) || null;

    const volume = clamp(persisted?.volume ?? 0.8, 0, 1);
    this.audio.volume = volume;
    this.audio.muted = false;

    // 5) A Google session lasts for this browser session only: the token lives in sessionStorage,
    // so without one the mirrored history preference falls back to Side B's own history.
    const storedToken = loadStoredToken();
    const rememberedAccount = storedToken ? persisted?.account || null : null;

    this.setState({
      initialized: true,
      likes: persisted?.likes || [],
      history: (persisted?.history || []).filter((entry) => Boolean(entry?.trackId)).slice(0, MAX_HISTORY),
      playlists,
      userTracks,
      localTracks,
      queue,
      queueIndex,
      current,
      duration: current?.duration || 0,
      volume,
      repeat: persisted?.repeat || "off",
      shuffle: Boolean(persisted?.shuffle),
      style: persisted?.style || "glass",
      lyricsFont: persisted?.lyricsFont || "sans",
      lyricsProvider: persisted?.lyricsProvider || "auto",
      accountToken: storedToken,
      account: rememberedAccount,
      historySource: storedToken && persisted?.historySource === "youtube" && rememberedAccount ? "youtube" : "local",
    });

    if (storedToken) void this.restoreAccount(storedToken, this.state.historySource === "youtube");
    if (this.state.shuffle && queue.length > 1) this.rebuildOrder(Math.max(0, queueIndex));
    if (current) {
      // Prepare the first track without autoplaying (browsers block audio before a gesture).
      const url = current.source === "local" ? current.localUrl : current.audioUrl;
      if (url) {
        this.audio.src = url;
        this.audio.load();
      }
      this.updateMediaSession(current);
      this.refreshAccent(current);
    }
    this.bindMediaSession();
    window.addEventListener("popstate", this.handlePopState);
    document.addEventListener("keydown", this.handleGlobalKey);
    this.persist();
  }

  private handlePopState = (): void => {
    this.setState({ route: parseRoute(window.location.pathname) });
  };

  private handleGlobalKey = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
    if (event.key === "Escape") {
      if (this.state.playlistPicker.trackId) {
        this.setState({ playlistPicker: { trackId: null } });
        return;
      }
      const openOverlay = (Object.keys(this.state.overlays) as OverlayName[]).find((name) => this.state.overlays[name]);
      if (openOverlay) {
        this.setOverlay(openOverlay, false);
        return;
      }
    }
    if (typing) return;
    const mod = event.metaKey || event.ctrlKey;
    if (event.code === "Space" && !mod) {
      // Don't hijack Space when a button/link/slider has focus — let the browser click it.
      const interactive = target && target.closest("button, a, input, [role='slider'], [role='tab']");
      if (interactive) return;
      event.preventDefault();
      this.togglePlay();
    } else if (event.key === "ArrowRight" && event.altKey) {
      this.next();
    } else if (event.key === "ArrowLeft" && event.altKey) {
      this.prev();
    } else if (event.key.toLowerCase() === "m" && !mod) {
      this.toggleMute();
    }
  };

  /* ------------------------------ audio events ------------------------------ */

  private bindAudio(): void {
    const audio = this.audio;
    audio.addEventListener("playing", () => {
      const patch: Partial<AppState> = { playing: true, buffering: false, playError: null };
      if (!this.historyCounted && this.state.current) {
        this.historyCounted = true;
        const entry: HistoryEntry = { trackId: this.state.current.id, at: Date.now() };
        patch.history = [entry, ...this.state.history.filter((item) => item.trackId !== entry.trackId)].slice(0, MAX_HISTORY);
      }
      this.setState(patch);
      this.persist();
      this.syncMediaState();
    });
    audio.addEventListener("play", () => {
      this.setState({ playing: true });
      this.syncMediaState();
    });
    audio.addEventListener("pause", () => {
      if (this.state.playing) this.setState({ playing: false });
      this.syncMediaState();
    });
    audio.addEventListener("waiting", () => {
      if (this.state.current && !this.state.playError) this.setState({ buffering: true });
    });
    audio.addEventListener("canplay", () => {
      if (this.state.buffering) this.setState({ buffering: false });
    });
    audio.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        if (Math.abs(audio.duration - this.state.duration) > 0.5) this.setState({ duration: audio.duration });
      }
    });
    audio.addEventListener("durationchange", () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0 && Math.abs(audio.duration - this.state.duration) > 0.5) {
        this.setState({ duration: audio.duration });
      }
    });
    audio.addEventListener("timeupdate", () => {
      // Avoid pointless renders when paused and not seeking.
      if (audio.paused && this.state.currentTime === audio.currentTime) return;
      this.setState({ currentTime: audio.currentTime || 0 });
    });
    audio.addEventListener("ended", () => this.handleEnded());
    audio.addEventListener("error", () => this.handleAudioError());
    audio.addEventListener("volumechange", () => {
      const muted = audio.muted;
      if (muted !== this.state.muted) this.setState({ muted });
    });
  }

  private bindMediaSession(): void {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const safe = (action: MediaSessionAction, handler: MediaSessionActionHandler) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        /* unsupported action */
      }
    };
    safe("play", () => this.togglePlay());
    safe("pause", () => this.togglePlay());
    safe("previoustrack", () => this.prev());
    safe("nexttrack", () => this.next());
    safe("seekto", (details) => {
      if (typeof details.seekTime === "number") this.seek(details.seekTime);
    });
    safe("seekbackward", () => this.seek(this.audio.currentTime - 10));
    safe("seekforward", () => this.seek(this.audio.currentTime + 10));
    safe("stop", () => {
      this.audio.pause();
    });
  }

  private updateMediaSession(track: Track): void {
    if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;
    try {
      const art = coverOf(track);
      const artwork = art
        ? ["96x96", "256x256", "512x512"].map((sizes) => ({
            src: new URL(art, window.location.href).href,
            sizes,
            type: art.endsWith(".svg") ? "image/svg+xml" : "image/jpeg",
          }))
        : [];
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album || "Side B",
        artwork,
      });
    } catch {
      /* MediaMetadata is best-effort */
    }
  }

  private syncMediaState(): void {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.playbackState = this.state.playing ? "playing" : "paused";
  }

  /* ------------------------------ registry ------------------------------ */

  track(id: string | null | undefined): Track | undefined {
    return id ? this.registry.get(id) : undefined;
  }

  tracks(ids: string[]): Track[] {
    return ids.map((id) => this.registry.get(id)).filter((track): track is Track => Boolean(track));
  }

  /** Everything Side B knows about: catalog, local files and saved online tracks. */
  allTracks(): Track[] {
    return Array.from(this.registry.values());
  }

  isBuiltIn(track: Track): boolean {
    return track.source === "local" || CATALOG_BY_ID.has(track.id);
  }

  /** Register a track (e.g. from online search) so queue, likes and playlists can reference it. */
  remember(track: Track): Track {
    const existing = this.registry.get(track.id);
    if (existing) return existing;
    const canonical = CATALOG_BY_ID.get(track.id) || track;
    this.registry.set(track.id, canonical);
    if (!this.isBuiltIn(canonical)) {
      const clean: Track = { ...canonical };
      delete clean.localUrl;
      delete clean.localCoverUrl;
      this.setState((state) => ({ userTracks: { ...state.userTracks, [clean.id]: clean } }));
    }
    return canonical;
  }

  /* ------------------------------ persistence ------------------------------ */

  private persist(): void {
    const state = this.state;
    const tracks: Record<string, Track> = {};
    for (const [id, track] of Object.entries(state.userTracks)) {
      if (!CATALOG_BY_ID.has(id)) tracks[id] = track;
    }
    const snapshot: PersistedState = {
      version: 1,
      likes: state.likes,
      history: state.history,
      playlists: state.playlists,
      tracks,
      volume: state.volume,
      repeat: state.repeat,
      shuffle: state.shuffle,
      style: state.style,
      lyricsFont: state.lyricsFont,
      lyricsProvider: state.lyricsProvider,
      lastTrackId: state.current?.id || null,
      queueIds: state.queue.map((track) => track.id),
      queueIndex: state.queueIndex,
      historySource: state.historySource,
      account: state.account,
    };
    savePersisted(snapshot);
  }

  /* ------------------------------ navigation ------------------------------ */

  navigate = (route: Route, options: { replace?: boolean } = {}): void => {
    const path = routeToPath(route);
    if (window.location.pathname !== path) {
      if (options.replace) window.history.replaceState(null, "", path);
      else window.history.pushState(null, "", path);
    }
    this.setState({ route });
  };

  openArtist = (name: string): void => this.navigate({ view: "artist", id: name });
  openPlaylist = (id: string): void => this.navigate({ view: "playlist", id });

  setOverlay = (name: OverlayName, open: boolean): void => {
    this.setState((state) => ({ overlays: { ...state.overlays, [name]: open } }));
  };

  openPlaylistPicker = (trackId: string): void => this.setState({ playlistPicker: { trackId } });
  closePlaylistPicker = (): void => this.setState({ playlistPicker: { trackId: null } });

  /* ------------------------------ toasts ------------------------------ */

  toast = (message: string, tone: Toast["tone"] = "info"): void => {
    const id = ++this.toastSeq;
    this.setState((state) => ({ toasts: [...state.toasts.slice(-2), { id, message, tone }] }));
    window.setTimeout(() => this.dismissToast(id), tone === "error" ? 5200 : 3200);
  };

  dismissToast = (id: number): void => {
    this.setState((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
  };

  /* ------------------------------ queue mechanics ------------------------------ */

  private rebuildOrder(startIndex: number): void {
    const { queue, shuffle } = this.state;
    if (!shuffle || queue.length <= 1) {
      this.order = null;
      return;
    }
    const rest = queue.map((_, index) => index).filter((index) => index !== startIndex);
    for (let i = rest.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    this.order = [startIndex, ...rest];
  }

  /** Next/previous index; -1 means "stop" (end of queue with repeat off when auto-advancing). */
  private stepIndex(direction: 1 | -1, auto: boolean): number {
    const { queue, queueIndex, repeat } = this.state;
    const length = queue.length;
    if (length === 0 || queueIndex < 0) return -1;
    if (length === 1) return auto && repeat !== "all" && repeat !== "one" ? -1 : 0;
    if (this.order && this.order.length === length) {
      const position = this.order.indexOf(queueIndex);
      let nextPos = position + direction;
      if (nextPos >= length) {
        if (auto && repeat !== "all") return -1;
        nextPos = 0;
      }
      if (nextPos < 0) {
        if (auto && repeat !== "all") return -1;
        nextPos = length - 1;
      }
      return this.order[nextPos];
    }
    let next = queueIndex + direction;
    if (next >= length) {
      if (auto && repeat !== "all") return -1;
      next = 0;
    }
    if (next < 0) {
      if (auto && repeat !== "all") return -1;
      next = length - 1;
    }
    return next;
  }

  /** Replace the queue and start playing `startIndex` (or just load it). */
  playQueue(tracks: Track[], startIndex = 0, options: { autoplay?: boolean } = {}): void {
    const resolved = tracks.map((track) => this.remember(track));
    if (resolved.length === 0) return;
    const index = clamp(startIndex, 0, resolved.length - 1);
    this.setState({ queue: resolved, queueIndex: index });
    this.rebuildOrder(index);
    this.load(resolved[index], options.autoplay !== false);
    this.persist();
  }

  /** Play a single track within an optional context list. */
  play(trackOrId: Track | string, context?: Track[], options: { autoplay?: boolean } = {}): void {
    const track = typeof trackOrId === "string" ? this.registry.get(trackOrId) : this.remember(trackOrId);
    if (!track) return;
    const { queue, queueIndex, current } = this.state;

    if (!context) {
      const existingIndex = queue.findIndex((item) => item.id === track.id);
      if (existingIndex >= 0) {
        this.jumpTo(existingIndex, options);
        return;
      }
      // Already the current track and not in a queue context: just toggle.
      if (current && current.id === track.id) {
        this.togglePlay();
        return;
      }
      this.playQueue([track], 0, options);
      return;
    }

    const list = context.map((item) => this.remember(item));
    const index = Math.max(0, list.findIndex((item) => item.id === track.id));
    const sameQueue =
      queue.length === list.length && queue.every((item, position) => item.id === list[position].id) && index === queueIndex;
    if (sameQueue && current && current.id === track.id) {
      this.togglePlay();
      return;
    }
    this.playQueue(list, index, options);
  }

  /** Play the track, or toggle playback when it is already the current one. */
  toggleTrack(track: Track, context?: Track[]): void {
    if (this.state.current?.id === track.id) this.togglePlay();
    else this.play(track, context);
  }

  jumpTo(index: number, options: { autoplay?: boolean } = {}): void {
    const { queue } = this.state;
    if (index < 0 || index >= queue.length) return;
    if (this.state.shuffle) this.rebuildOrder(index);
    this.setState({ queueIndex: index });
    this.load(queue[index], options.autoplay !== false);
    this.persist();
  }

  private load(track: Track, autoplay: boolean): void {
    const url = track.source === "local" ? track.localUrl : track.audioUrl;
    this.loadToken += 1;
    const token = this.loadToken;
    this.retryCount = 0;
    this.historyCounted = false;

    if (!url) {
      this.setState({ current: track, playing: false, buffering: false, playError: `"${track.title}" has no playable file.`, currentTime: 0, duration: track.duration || 0 });
      return;
    }

    this.audio.pause();
    this.audio.src = url;
    this.audio.load();

    const patch: Partial<AppState> = {
      current: track,
      currentTime: 0,
      duration: track.duration || 0,
      playError: null,
      buffering: autoplay,
      playing: false,
    };
    if (track.source === "local") {
      const existing = this.registry.get(track.id);
      if (existing && existing !== track) patch.queue = this.state.queue.map((item) => (item.id === track.id ? existing : item));
    }
    this.setState(patch);
    this.updateMediaSession(track);
    this.refreshAccent(track);
    if (autoplay) this.safePlay(token);
  }

  private safePlay(token: number): void {
    const promise = this.audio.play();
    if (!promise) return;
    promise
      .then(() => {
        if (token !== this.loadToken) return;
      })
      .catch((error: unknown) => {
        if (token !== this.loadToken) return;
        const name = (error as { name?: string })?.name;
        if (name === "AbortError") return;
        if (name === "NotAllowedError") {
          this.setState({ buffering: false, playing: false });
          this.toast("Your browser blocked autoplay — press play to start the music.", "info");
          return;
        }
        // Other failures usually arrive through the audio `error` event too; handle them there.
        if (!this.audio.error) this.handleAudioError();
      });
  }

  private handleAudioError(): void {
    const track = this.state.current;
    if (!track) return;
    const token = this.loadToken;

    // Online streams: the proxy can answer "busy" for a moment when YouTube throttles its
    // datacenter address (or the upstream link expired). Retry silently a few times, each as a
    // fresh request with a little more wait, before giving up on the track.
    const retryDelays = [400, 900, 1600, 2400];
    if (track.source === "youtube" && this.retryCount < retryDelays.length) {
      const delay = retryDelays[this.retryCount];
      this.retryCount += 1;
      this.setState({ buffering: true, playError: null });
      window.setTimeout(() => {
        if (token !== this.loadToken) return;
        this.audio.src = `${track.audioUrl}?retry=${Date.now()}`;
        this.audio.load();
        this.safePlay(token);
      }, delay);
      return;
    }
    this.failPlayback();
  }

  private failPlayback(): void {
    const track = this.state.current;
    if (!track) return;
    const token = this.loadToken;
    const message =
      track.source === "youtube"
        ? `"${track.title}" wouldn't stream from YouTube right now.`
        : `"${track.title}" couldn't be played.`;
    this.setState({ buffering: false, playing: false, playError: message });
    this.toast(message, "error");

    // Skip ahead after a short beat so one unavailable song never stalls the session.
    if (this.state.queue.length > 1) {
      window.setTimeout(() => {
        if (token !== this.loadToken || !this.state.playError) return;
        const nextIndex = this.stepIndex(1, false);
        if (nextIndex >= 0 && nextIndex !== this.state.queueIndex) this.jumpTo(nextIndex);
        else this.setState({ playError: null });
      }, 1700);
    }
  }

  private handleEnded(): void {
    const { repeat, current } = this.state;
    if (!current) return;
    if (repeat === "one") {
      this.audio.currentTime = 0;
      this.safePlay(this.loadToken);
      return;
    }
    const nextIndex = this.stepIndex(1, true);
    if (nextIndex >= 0) {
      this.jumpTo(nextIndex);
    } else {
      this.setState({ playing: false, buffering: false });
      this.syncMediaState();
    }
  }

  togglePlay = (): void => {
    const { current, queue, queueIndex, playing, playError } = this.state;
    if (!current) {
      // Nothing loaded yet: start with the first queue item or the starter picks.
      if (queue.length > 0) {
        this.jumpTo(Math.max(0, queueIndex));
        return;
      }
      const starters = this.tracks(STARTER_IDS);
      if (starters.length > 0) this.playQueue(starters, 0);
      return;
    }
    if (!this.audio.src || this.audio.error || playError) {
      this.load(current, true);
      return;
    }
    if (playing) {
      this.audio.pause();
    } else {
      if (this.state.duration > 0 && this.audio.currentTime >= this.state.duration - 0.25) this.seek(0);
      this.safePlay(this.loadToken);
    }
  };

  pause = (): void => this.audio.pause();

  next = (): void => {
    const nextIndex = this.stepIndex(1, false);
    if (nextIndex >= 0 && nextIndex !== this.state.queueIndex) this.jumpTo(nextIndex);
    else if (this.state.queue.length === 1) this.jumpTo(0);
  };

  prev = (): void => {
    if (this.state.queue.length <= 1 || this.audio.currentTime > 3) {
      this.seek(0);
      return;
    }
    const previousIndex = this.stepIndex(-1, false);
    if (previousIndex >= 0) this.jumpTo(previousIndex);
  };

  seek = (seconds: number): void => {
    const duration = this.state.duration || 0;
    const target = clamp(seconds, 0, duration > 0 ? duration : Number.MAX_SAFE_INTEGER);
    try {
      this.audio.currentTime = target;
      this.setState({ currentTime: target });
    } catch {
      /* seeking before metadata is ready is harmless to ignore */
    }
  };

  setVolume = (value: number): void => {
    const volume = clamp(value, 0, 1);
    this.audio.volume = volume;
    if (volume > 0 && this.audio.muted) this.audio.muted = false;
    this.setState({ volume, muted: volume === 0 ? this.state.muted : false });
    this.persist();
  };

  toggleMute = (): void => {
    this.audio.muted = !this.audio.muted;
    this.setState({ muted: this.audio.muted });
  };

  toggleShuffle = (): void => {
    const shuffle = !this.state.shuffle;
    this.setState({ shuffle });
    this.rebuildOrder(Math.max(0, this.state.queueIndex));
    this.persist();
  };

  cycleRepeat = (): void => {
    const order: RepeatMode[] = ["off", "all", "one"];
    const repeat = order[(order.indexOf(this.state.repeat) + 1) % order.length];
    this.setState({ repeat });
    this.persist();
  };

  setRepeat = (repeat: RepeatMode): void => {
    this.setState({ repeat });
    this.persist();
  };

  setStyle = (style: PlayerStyle): void => {
    this.setState({ style });
    this.persist();
  };

  setLyricsFont = (lyricsFont: LyricsFont): void => {
    this.setState({ lyricsFont });
    this.persist();
  };

  setLyricsProvider = (lyricsProvider: LyricsProvider): void => {
    if (lyricsProvider === this.state.lyricsProvider) return;
    // Results are cached per provider, but drop them anyway so a provider switch always refetches.
    this.lyricsCache.clear();
    this.lyricsInflight.clear();
    this.setState({ lyricsProvider });
    this.persist();
  };

  /* ------------------------------ queue editing ------------------------------ */

  playNext = (track: Track): void => {
    const item = this.remember(track);
    const { queue, queueIndex, current } = this.state;
    if (queue.length === 0) {
      this.playQueue([item], 0);
      return;
    }
    const without = queue.filter((entry) => entry.id !== item.id);
    const currentId = current?.id || queue[queueIndex]?.id;
    const currentPos = currentId ? without.findIndex((entry) => entry.id === currentId) : -1;
    const insertAt = currentPos >= 0 ? currentPos + 1 : 0;
    without.splice(insertAt, 0, item);
    const newIndex = Math.max(0, without.findIndex((entry) => entry.id === currentId));
    this.setState({ queue: without, queueIndex: newIndex });
    this.rebuildOrder(newIndex);
    this.persist();
    this.toast(`"${item.title}" plays next`, "success");
  };

  addToQueue = (track: Track): void => {
    const item = this.remember(track);
    const { queue, queueIndex, current } = this.state;
    if (queue.length === 0) {
      this.playQueue([item], 0, { autoplay: false });
      return;
    }
    if (queue.some((entry) => entry.id === item.id && entry !== current)) {
      this.toast(`"${item.title}" is already in the queue`);
      return;
    }
    const nextQueue = [...queue, item];
    this.setState({ queue: nextQueue, queueIndex: Math.max(0, queueIndex) });
    this.rebuildOrder(Math.max(0, queueIndex));
    this.persist();
    this.toast(`Added "${item.title}" to the queue`, "success");
  };

  removeFromQueue = (index: number): void => {
    const { queue, queueIndex } = this.state;
    if (index < 0 || index >= queue.length) return;
    if (queue.length === 1) {
      this.audio.pause();
      this.audio.removeAttribute("src");
      this.setState({ queue: [], queueIndex: -1, current: null, playing: false, buffering: false, currentTime: 0, duration: 0, playError: null });
      this.order = null;
      this.persist();
      return;
    }
    const nextQueue = queue.filter((_, position) => position !== index);
    if (index === queueIndex) {
      const nextIndex = Math.min(index, nextQueue.length - 1);
      this.setState({ queue: nextQueue, queueIndex: nextIndex });
      this.rebuildOrder(nextIndex);
      this.load(nextQueue[nextIndex], true);
      this.persist();
    } else {
      const nextIndex = index < queueIndex ? queueIndex - 1 : queueIndex;
      this.setState({ queue: nextQueue, queueIndex: nextIndex });
      this.rebuildOrder(nextIndex);
      this.persist();
    }
  };

  clearQueue = (): void => {
    const { current } = this.state;
    this.setState({ queue: current ? [current] : [], queueIndex: current ? 0 : -1 });
    this.rebuildOrder(0);
    this.persist();
    this.toast("Queue cleared — keeping the song that's playing");
  };

  moveInQueue = (from: number, to: number): void => {
    const { queue, queueIndex } = this.state;
    if (from === to || from < 0 || to < 0 || from >= queue.length || to >= queue.length) return;
    const currentId = queue[queueIndex]?.id;
    const next = [...queue];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    const nextIndex = currentId ? Math.max(0, next.findIndex((entry) => entry.id === currentId)) : Math.max(0, queueIndex);
    this.setState({ queue: next, queueIndex: nextIndex });
    this.rebuildOrder(nextIndex);
    this.persist();
  };

  /* ------------------------------ likes ------------------------------ */

  isLiked = (id: string | null | undefined): boolean => Boolean(id && this.state.likes.includes(id));

  toggleLike = (trackOrId: Track | string): void => {
    const track = typeof trackOrId === "string" ? this.registry.get(trackOrId) : trackOrId;
    if (!track) return;
    const id = track.id;
    const wasLiked = this.state.likes.includes(id);
    if (!wasLiked) this.remember(track);
    this.setState((state) => ({
      likes: wasLiked ? state.likes.filter((item) => item !== id) : [id, ...state.likes],
      userTracks: wasLiked ? state.userTracks : { ...state.userTracks, ...(this.isBuiltIn(track) ? {} : { [id]: track }) },
    }));
    this.persist();
    this.toast(wasLiked ? `Removed "${track.title}" from Liked songs` : `Added "${track.title}" to Liked songs`, wasLiked ? "info" : "success");
  };

  likedTracks = (): Track[] => this.tracks(this.state.likes);

  historyTracks = (): Track[] =>
    this.state.history.map((entry) => this.registry.get(entry.trackId)).filter((track): track is Track => Boolean(track));

  /* ------------------------------ playlists ------------------------------ */

  createPlaylist = (name: string, description = "", trackIds: string[] = []): Playlist => {
    const playlist: Playlist = {
      id: uid("pl"),
      name: name.trim() || "New playlist",
      description: description.trim(),
      trackIds: [...new Set(trackIds)],
      createdAt: Date.now(),
      accent: ARTIST_ACCENTS[Math.floor(Math.random() * ARTIST_ACCENTS.length)],
    };
    this.setState((state) => ({ playlists: [playlist, ...state.playlists] }));
    this.persist();
    return playlist;
  };

  deletePlaylist = (id: string): void => {
    const playlist = this.state.playlists.find((item) => item.id === id);
    this.setState((state) => ({ playlists: state.playlists.filter((item) => item.id !== id) }));
    this.persist();
    if (playlist) this.toast(`Deleted "${playlist.name}"`);
  };

  addToPlaylist = (playlistId: string, trackOrIds: Track | string | Array<Track | string>): void => {
    const playlist = this.state.playlists.find((item) => item.id === playlistId);
    if (!playlist) return;
    const items = Array.isArray(trackOrIds) ? trackOrIds : [trackOrIds];
    const added: string[] = [];
    for (const item of items) {
      const track = typeof item === "string" ? this.registry.get(item) : this.remember(item);
      if (track && !playlist.trackIds.includes(track.id) && !added.includes(track.id)) added.push(track.id);
    }
    if (added.length === 0) {
      this.toast(`Already in "${playlist.name}"`);
      return;
    }
    this.setState((state) => ({
      playlists: state.playlists.map((item) => (item.id === playlistId ? { ...item, trackIds: [...item.trackIds, ...added] } : item)),
    }));
    this.persist();
    this.toast(`Added to "${playlist.name}"`, "success");
  };

  removeFromPlaylist = (playlistId: string, trackId: string): void => {
    this.setState((state) => ({
      playlists: state.playlists.map((item) =>
        item.id === playlistId ? { ...item, trackIds: item.trackIds.filter((id) => id !== trackId) } : item,
      ),
    }));
    this.persist();
  };

  renamePlaylist = (playlistId: string, name: string, description?: string): void => {
    const trimmed = name.trim();
    if (!trimmed) return;
    this.setState((state) => ({
      playlists: state.playlists.map((item) =>
        item.id === playlistId ? { ...item, name: trimmed, description: description ?? item.description } : item,
      ),
    }));
    this.persist();
  };

  /* ------------------------------ Google account ------------------------------ */

  /** True when Home's history shelf mirrors the signed-in YouTube account. */
  isMirroringHistory = (): boolean =>
    this.state.historySource === "youtube" && Boolean(this.state.accountToken && this.state.account);

  /**
   * On init: confirm a restored session token still works. If Google rejects it (a transient failure keeps it), sign out and
   * go back to Side B's own history.
   */
  private restoreAccount = async (token: GoogleToken, wantHistory: boolean): Promise<void> => {
    try {
      const profile = await fetchProfile(token.accessToken);
      if (this.state.accountToken?.accessToken !== token.accessToken) return;
      this.setState({ account: profile });
      this.persist();
      if (wantHistory && this.isMirroringHistory()) void this.loadAccountHistory();
    } catch (error) {
      if (this.state.accountToken?.accessToken !== token.accessToken) return;
      // Only a rejected token ends the session; a transient server or network failure keeps it
      // for the next request to confirm.
      const rejected =
        error instanceof ApiError &&
        (error.code === "AUTH_EXPIRED" || error.code === "AUTH_REQUIRED" || error.code === "SCOPE_MISSING");
      if (!rejected) return;
      clearStoredToken();
      this.setState({
        accountToken: null,
        account: null,
        historySource: "local",
        accountHistory: { status: "idle", sections: [] },
        accountPlaylists: { status: "idle", items: [] },
      });
      this.persist();
    }
  };

  signIn = async (): Promise<void> => {
    if (this.state.accountBusy) return;
    this.setState({ accountBusy: true });
    let token: GoogleToken;
    try {
      token = await requestGoogleToken("select_account");
    } catch (error) {
      this.setState({ accountBusy: false });
      this.toast(errorMessage(error, "Sign-in didn't complete. Try again."), "error");
      return;
    }
    try {
      const profile = await fetchProfile(token.accessToken);
      this.setState({ accountToken: token, account: profile, accountBusy: false });
      this.persist();
      this.toast(`Signed in as ${profile.name || "your Google account"}`, "success");
      if (this.state.historySource === "youtube") void this.loadAccountHistory(true);
    } catch (error) {
      clearStoredToken();
      void revokeToken(token.accessToken);
      this.setState({ accountBusy: false });
      this.toast(
        error instanceof ApiError ? error.message : "Signed in, but your YouTube profile couldn't be read. Try again.",
        "error",
      );
    }
  };

  signOut = (): void => {
    const token = this.state.accountToken;
    clearStoredToken();
    if (token?.accessToken) void revokeToken(token.accessToken);
    this.historyRequest += 1;
    this.playlistsRequest += 1;
    this.refreshAttempts.clear();
    this.setState({
      accountToken: null,
      account: null,
      accountBusy: false,
      historySource: "local",
      accountHistory: { status: "idle", sections: [] },
      accountPlaylists: { status: "idle", items: [] },
      refreshingPlaylistId: null,
    });
    this.persist();
    this.toast("Signed out — Home shows Side B history again");
  };

  /** The signed-in token is no longer accepted: drop the session and fall back to Side B history. */
  private handleAuthLoss(): void {
    clearStoredToken();
    this.historyRequest += 1;
    this.playlistsRequest += 1;
    this.setState({
      accountToken: null,
      account: null,
      accountBusy: false,
      historySource: "local",
      accountHistory: { status: "idle", sections: [] },
      accountPlaylists: { status: "idle", items: [] },
      refreshingPlaylistId: null,
    });
    this.persist();
    this.toast("Your Google sign-in has ended. Sign in again to see your YouTube account.", "error");
  }

  setHistorySource = (source: HistorySource): void => {
    if (source === this.state.historySource) return;
    if (source === "youtube" && !(this.state.accountToken && this.state.account)) {
      this.toast("Sign in with Google to mirror your YouTube history.", "error");
      return;
    }
    this.setState({ historySource: source });
    this.persist();
    if (source === "youtube") {
      const { status, loadedAt } = this.state.accountHistory;
      if (status === "idle" || status === "error" || (status === "ready" && (!loadedAt || Date.now() - loadedAt > 5 * 60_000))) {
        void this.loadAccountHistory(true);
      }
    }
  };

  /** Load the YouTube watch history feed (shelves such as Today, Yesterday, …). */
  loadAccountHistory = async (force = false): Promise<void> => {
    const token = this.state.accountToken;
    if (!token) return;
    const current = this.state.accountHistory;
    if (current.status === "loading") return;
    if (!force && current.status === "ready") return;
    const request = ++this.historyRequest;
    this.setState({ accountHistory: { ...current, status: "loading", message: undefined } });
    try {
      const sections = await fetchHistory(token.accessToken);
      if (request !== this.historyRequest || this.state.accountToken?.accessToken !== token.accessToken) return;
      this.setState({ accountHistory: { status: "ready", sections, loadedAt: Date.now() } });
    } catch (error) {
      if (request !== this.historyRequest) return;
      if (error instanceof ApiError && (error.code === "AUTH_EXPIRED" || error.code === "AUTH_REQUIRED" || error.code === "SCOPE_MISSING")) {
        this.handleAuthLoss();
        return;
      }
      this.setState({
        accountHistory: {
          ...this.state.accountHistory,
          status: "error",
          message: errorMessage(error, "Couldn't load your YouTube history."),
        },
      });
    }
  };

  /** Home calls this on mount; loads the mirror feed once per session (or after a reset). */
  ensureAccountHistory = (): void => {
    if (!this.isMirroringHistory()) return;
    const { status } = this.state.accountHistory;
    if (status === "idle") void this.loadAccountHistory();
  };

  loadAccountPlaylists = async (force = false): Promise<void> => {
    const token = this.state.accountToken;
    if (!token) {
      this.setState({ accountPlaylists: { status: "idle", items: [] } });
      return;
    }
    const current = this.state.accountPlaylists;
    if (current.status === "loading") return;
    if (!force && current.status === "ready") return;
    const request = ++this.playlistsRequest;
    this.setState({ accountPlaylists: { ...current, status: "loading", message: undefined } });
    try {
      const items = await fetchPlaylists(token.accessToken);
      if (request !== this.playlistsRequest || this.state.accountToken?.accessToken !== token.accessToken) return;
      this.setState({ accountPlaylists: { status: "ready", items } });
    } catch (error) {
      if (request !== this.playlistsRequest) return;
      if (error instanceof ApiError && (error.code === "AUTH_EXPIRED" || error.code === "AUTH_REQUIRED" || error.code === "SCOPE_MISSING")) {
        this.handleAuthLoss();
        return;
      }
      this.setState({
        accountPlaylists: {
          ...this.state.accountPlaylists,
          status: "error",
          message: errorMessage(error, "Couldn't load your YouTube playlists."),
        },
      });
    }
  };

  /**
   * Import a YouTube playlist (by id, public or in the listener's library) into Side B.
   * Snapshot: the songs are copied now and can be edited freely.
   * Linked: Side B keeps the YouTube playlist id and re-reads it whenever the playlist is opened.
   */
  importYouTubePlaylist = async (playlistId: string, mode: PlaylistImportMode): Promise<ImportPlaylistResult> => {
    const token = this.state.accountToken?.accessToken || "";
    let data;
    try {
      data = await fetchPlaylist(playlistId, token);
    } catch (error) {
      if (error instanceof ApiError && (error.code === "AUTH_EXPIRED" || error.code === "AUTH_REQUIRED" || error.code === "SCOPE_MISSING")) this.handleAuthLoss();
      return { ok: false, message: errorMessage(error, "Couldn't import that playlist. Try again.") };
    }
    const ids: string[] = [];
    for (const track of data.tracks) {
      const saved = this.remember(track);
      if (!ids.includes(saved.id)) ids.push(saved.id);
    }
    if (ids.length === 0) {
      return {
        ok: false,
        message:
          data.skipped > 0
            ? "That playlist has no songs — Side B imports music only, so videos, Shorts and podcasts are left out."
            : "That playlist has no songs yet.",
      };
    }
    const playlist: Playlist = {
      id: uid("pl"),
      name: (data.title || "YouTube playlist").trim().slice(0, 80),
      description: mode === "linked" ? "Linked to YouTube Music — refreshes when opened." : "Imported from YouTube Music.",
      trackIds: ids,
      createdAt: Date.now(),
      accent: ARTIST_ACCENTS[Math.floor(Math.random() * ARTIST_ACCENTS.length)],
      source: "youtube",
      youtubePlaylistId: data.playlistId,
      linked: mode === "linked",
      refreshedAt: Date.now(),
    };
    this.setState((state) => ({ playlists: [playlist, ...state.playlists] }));
    this.persist();
    return { ok: true, playlist };
  };

  /** Re-read a linked playlist's songs from YouTube. `silent` skips the toast and is throttled. */
  refreshLinkedPlaylist = async (playlistId: string, options: { silent?: boolean } = {}): Promise<boolean> => {
    const playlist = this.state.playlists.find((item) => item.id === playlistId);
    if (!playlist || playlist.source !== "youtube" || !playlist.youtubePlaylistId) return false;
    if (this.state.refreshingPlaylistId) return false;
    const now = Date.now();
    const lastAttempt = this.refreshAttempts.get(playlistId) || 0;
    if (options.silent && now - lastAttempt < 60_000) return false;
    this.refreshAttempts.set(playlistId, now);
    const youtubeId = playlist.youtubePlaylistId;
    this.setState({ refreshingPlaylistId: playlistId });
    try {
      const data = await fetchPlaylist(youtubeId, this.state.accountToken?.accessToken || "");
      const ids: string[] = [];
      for (const track of data.tracks) {
        const saved = this.remember(track);
        if (!ids.includes(saved.id)) ids.push(saved.id);
      }
      if (ids.length === 0 && playlist.trackIds.length > 0) {
        // A refresh that finds no songs keeps the playlist's current songs instead of emptying it.
        if (!options.silent) this.toast(`No songs left in "${playlist.name}" on YouTube — keeping its current songs.`, "error");
        return false;
      }
      const exists = this.state.playlists.some((item) => item.id === playlistId);
      if (exists) {
        this.setState((state) => ({
          playlists: state.playlists.map((item) =>
            item.id === playlistId ? { ...item, trackIds: ids, refreshedAt: Date.now() } : item,
          ),
        }));
        this.persist();
        if (!options.silent) this.toast(`Refreshed "${playlist.name}"`, "success");
      }
      return true;
    } catch (error) {
      if (error instanceof ApiError && (error.code === "AUTH_EXPIRED" || error.code === "AUTH_REQUIRED" || error.code === "SCOPE_MISSING")) this.handleAuthLoss();
      else if (!options.silent) this.toast(errorMessage(error, "Couldn't refresh this playlist. Try again."), "error");
      return false;
    } finally {
      if (this.state.refreshingPlaylistId === playlistId) this.setState({ refreshingPlaylistId: null });
    }
  };

  /* ------------------------------ local files ------------------------------ */

  importFiles = async (files: File[]): Promise<{ imported: number; failed: number }> => {
    const outcome = await importLocalFiles(files);
    if (outcome.tracks.length > 0) {
      for (const track of outcome.tracks) this.registry.set(track.id, track);
      this.setState((state) => ({ localTracks: [...state.localTracks, ...outcome.tracks] }));
      this.toast(
        outcome.tracks.length === 1 ? `Imported "${outcome.tracks[0].title}"` : `Imported ${outcome.tracks.length} files`,
        "success",
      );
    }
    for (const failure of outcome.failed.slice(0, 3)) {
      this.toast(`${failure.name}: ${failure.reason}`, "error");
    }
    return { imported: outcome.tracks.length, failed: outcome.failed.length };
  };

  removeLocalTrack = (id: string): void => {
    const track = this.registry.get(id);
    if (!track || track.source !== "local") return;
    const { queue, queueIndex, current, playing } = this.state;
    const wasCurrent = current?.id === id;
    let nextQueue = queue.filter((item) => item.id !== id);
    let nextIndex = queueIndex;

    if (wasCurrent) {
      this.audio.pause();
      if (nextQueue.length > 0) {
        nextIndex = clamp(Math.min(queueIndex, nextQueue.length - 1), 0, nextQueue.length - 1);
        this.setState({ queue: nextQueue, queueIndex: nextIndex });
        this.rebuildOrder(nextIndex);
        this.load(nextQueue[nextIndex], playing);
      } else {
        nextIndex = -1;
        this.audio.removeAttribute("src");
        this.order = null;
        this.setState({
          queue: [],
          queueIndex: -1,
          current: null,
          playing: false,
          buffering: false,
          currentTime: 0,
          duration: 0,
          playError: null,
        });
      }
    } else {
      const removedBefore = queue.findIndex((item) => item.id === id) < queueIndex;
      nextIndex = removedBefore ? Math.max(0, queueIndex - 1) : queueIndex;
      this.setState({ queue: nextQueue, queueIndex: nextQueue.length ? nextIndex : -1 });
      this.rebuildOrder(Math.max(0, nextIndex));
    }

    this.registry.delete(id);
    for (const key of [...this.lyricsCache.keys()]) {
      if (key.startsWith(`${id}::`)) this.lyricsCache.delete(key);
    }
    this.setState((state) => ({
      localTracks: state.localTracks.filter((item) => item.id !== id),
      likes: state.likes.filter((item) => item !== id),
      playlists: state.playlists.map((playlist) => ({ ...playlist, trackIds: playlist.trackIds.filter((item) => item !== id) })),
    }));
    void removeLocalRecord(id);
    this.persist();
    this.toast(`Removed "${track.title}" from your library`);
  };

  /* ------------------------------ accent colour ------------------------------ */

  private refreshAccent(track: Track): void {
    const art = coverOf(track);
    // Local files without embedded art get a stable colour derived from the title.
    const fallbackTuple = ARTIST_ACCENTS[(track.title.length + track.artist.length) % ARTIST_ACCENTS.length].match(/\w\w/g) || ["f2", "a8", "5c"];
    const fallbackRgb = fallbackTuple.map((hex) => parseInt(hex, 16)).join(", ");
    const fallback: AccentPair = { a: fallbackRgb, b: "255, 106, 122", css: `rgb(${fallbackRgb})`, css2: "rgb(255, 106, 122)" };
    const immediate = peekAccent(art) || (art ? null : fallback);
    if (immediate) {
      this.setState({ accent: immediate });
      return;
    }
    extractAccent(art, DEFAULT_ACCENT).then((pair) => {
      if (this.state.current?.id !== track.id) return;
      this.setState({ accent: pair });
    });
  }

  /* ------------------------------ lyrics ------------------------------ */

  /** Cached lyrics for a track; `fetcher` performs the lookup (injected to keep this module UI-agnostic). */
  private lyricsKey(trackId: string): string {
    return `${trackId}::${this.state.lyricsProvider}`;
  }

  getLyrics(track: Track, fetcher: (track: Track, signal?: AbortSignal) => Promise<LyricsResult>): Promise<LyricsResult> {
    const key = this.lyricsKey(track.id);
    const cached = this.lyricsCache.get(key);
    if (cached) return Promise.resolve(cached);
    const inflight = this.lyricsInflight.get(key);
    if (inflight) return inflight;
    const job = fetcher(track)
      .then((result) => {
        this.lyricsCache.set(key, result);
        this.lyricsInflight.delete(key);
        return result;
      })
      .catch((error: unknown) => {
        this.lyricsInflight.delete(key);
        throw error;
      });
    this.lyricsInflight.set(key, job);
    return job;
  }

  peekLyrics(trackId: string | null | undefined): LyricsResult | undefined {
    return trackId ? this.lyricsCache.get(this.lyricsKey(trackId)) : undefined;
  }

  activeLyricLine(trackId: string | null | undefined): LyricLine | undefined {
    const result = this.peekLyrics(trackId);
    if (!result || result.lines.length === 0) return undefined;
    const ms = this.state.currentTime * 1000;
    let low = 0;
    let high = result.lines.length - 1;
    if (ms < result.lines[0].time) return undefined;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (result.lines[mid].time <= ms) low = mid;
      else high = mid - 1;
    }
    return result.lines[low];
  }
}

export const store = new PlayerStore();

export function useStore<T>(selector: (state: AppState) => T): T {
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()), () => selector(store.getState()));
}
