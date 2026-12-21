import { isLyricsProvider, type PersistedState } from "../types";

const KEY = "sideb.state.v1";

/** Ids of the retired offline demo tracks / playlist that older builds shipped. */
const REMOVED_TRACK_PREFIX = "demo:";
const REMOVED_PLAYLISTS = new Set(["seed:after-hours"]);

function isKeptTrackId(id: unknown): id is string {
  return typeof id === "string" && !id.startsWith(REMOVED_TRACK_PREFIX);
}

export function loadPersisted(): PersistedState | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    if (!parsed || parsed.version !== 1) return null;
    return {
      version: 1,
      likes: Array.isArray(parsed.likes) ? parsed.likes.filter(isKeptTrackId) : [],
      history: Array.isArray(parsed.history)
        ? parsed.history.filter((x) => x && isKeptTrackId(x.trackId))
        : [],
      playlists: Array.isArray(parsed.playlists)
        ? parsed.playlists
            .filter((playlist) => playlist && !REMOVED_PLAYLISTS.has(playlist.id))
            .map((playlist) => ({
              ...playlist,
              trackIds: Array.isArray(playlist.trackIds) ? playlist.trackIds.filter(isKeptTrackId) : [],
            }))
        : [],
      tracks:
        parsed.tracks && typeof parsed.tracks === "object"
          ? Object.fromEntries(Object.entries(parsed.tracks).filter(([id]) => isKeptTrackId(id)))
          : {},
      volume: typeof parsed.volume === "number" ? parsed.volume : 0.8,
      repeat: parsed.repeat === "all" || parsed.repeat === "one" ? parsed.repeat : "off",
      shuffle: Boolean(parsed.shuffle),
      style:
        parsed.style === "poster" || parsed.style === "minimal" || parsed.style === "editor" || parsed.style === "glass"
          ? parsed.style
          : "glass",
      lyricsFont:
        parsed.lyricsFont === "display" || parsed.lyricsFont === "mono" || parsed.lyricsFont === "sans"
          ? parsed.lyricsFont
          : "sans",
      lyricsProvider: isLyricsProvider(parsed.lyricsProvider) ? parsed.lyricsProvider : "auto",
      lastTrackId: isKeptTrackId(parsed.lastTrackId) ? parsed.lastTrackId : null,
      queueIds: Array.isArray(parsed.queueIds) ? parsed.queueIds.filter(isKeptTrackId) : [],
      queueIndex: Number.isInteger(parsed.queueIndex) ? Number(parsed.queueIndex) : 0,
    };
  } catch {
    return null;
  }
}

export function savePersisted(state: PersistedState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* Storage may be full or disabled (private mode) — playback still works. */
  }
}
