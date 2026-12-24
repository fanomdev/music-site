export type TrackSource = "youtube" | "local";

export interface Track {
  /** Stable unique id, e.g. `yt:<videoId>`, `local:<fileId>`. */
  id: string;
  title: string;
  artist: string;
  album: string;
  /** Duration in seconds (0 when unknown). */
  duration: number;
  cover: string;
  source: TrackSource;
  /** Same-origin stream URL for online tracks (empty for local files). */
  audioUrl: string;
  videoId?: string;
  isrc?: string;
  /** For local files: the IndexedDB key that holds the File. */
  fileId?: string;
  /** For local files: resolved object URL for the audio blob. */
  localUrl?: string;
  /** For local files: resolved object URL for embedded cover art. */
  localCoverUrl?: string;
  /** Raw LRC text supplied alongside a local file. */
  lrcText?: string;
  /** Same-origin .lrc sidecar URL, when a track ships with one. */
  lrcUrl?: string;
  addedAt?: number;
}

export interface LyricWord {
  text: string;
  /** milliseconds */
  time: number;
  endTime?: number;
}

export interface LyricLine {
  /** milliseconds */
  time: number;
  endTime?: number;
  text: string;
  words?: LyricWord[];
  /** True for blank instrumental lines (e.g. "♪"). */
  instrumental?: boolean;
}

export type LyricsSync = "word" | "line" | "plain" | "none";

export interface LyricsResult {
  provider: string;
  providerLabel: string;
  sync: LyricsSync;
  lines: LyricLine[];
  plain: string;
  instrumental: boolean;
  sourceUrl?: string;
  match?: number;
  /** Length in seconds of the recording the lyric timestamps were written for, when the source reports it. */
  duration?: number;
  /** True when lyrics were read locally (.lrc sidecar or embedded tag). */
  local?: boolean;
}

/** Where a playlist came from: made in Side B, or imported from a YouTube / YouTube Music playlist. */
export type PlaylistSource = "sideb" | "youtube";

export interface Playlist {
  id: string;
  name: string;
  description: string;
  trackIds: string[];
  createdAt: number;
  accent: string;
  source?: PlaylistSource;
  /** The YouTube playlist id this was imported from (bare id, no `VL` prefix). */
  youtubePlaylistId?: string;
  /** Imported as a live link: Side B re-reads the YouTube playlist when it is opened. */
  linked?: boolean;
  /** Last time a linked playlist was read from YouTube (epoch ms). */
  refreshedAt?: number;
}

/** Which watch history Home's "Recently played" shelf shows. */
export type HistorySource = "local" | "youtube";

export interface AccountProfile {
  name: string;
  handle?: string;
  photo?: string;
}

export interface AccountPlaylist {
  playlistId: string;
  title: string;
  count: number;
  subtitle?: string;
  thumbnail?: string;
}

export interface HistorySection {
  label: string;
  tracks: Track[];
}

export type PlayerStyle = "glass" | "poster" | "minimal" | "editor";
/** Font family used for lyrics: default UI sans, editorial serif, or mono. */
export type LyricsFont = "sans" | "display" | "mono";
/** Remote lyric source the listener prefers; "auto" ranks all six sources. */
export type LyricsProvider = "auto" | "lrc.red" | "lrclib" | "lyricsplus" | "betterlyrics" | "unison" | "simpmusic";

export const LYRICS_PROVIDERS: Array<{ value: LyricsProvider; label: string; hint: string }> = [
  { value: "auto", label: "Auto", hint: "Best match across all six sources" },
  { value: "lrc.red", label: "lrc.red", hint: "TTML word timing, matched by ISRC" },
  { value: "lrclib", label: "LRCLIB", hint: "Large community library, line or word timed" },
  { value: "lyricsplus", label: "LyricsPlus", hint: "Apple-style TTML word timing" },
  { value: "betterlyrics", label: "Better Lyrics", hint: "TTML word timing from Better Lyrics" },
  { value: "unison", label: "Unison", hint: "Community-edited lyrics, synced or plain" },
  { value: "simpmusic", label: "SimpMusic", hint: "Word-timed lyrics from SimpMusic" },
];

export const LYRICS_PROVIDER_LABEL = Object.fromEntries(
  LYRICS_PROVIDERS.map((item) => [item.value, item.label]),
) as Record<LyricsProvider, string>;

export function isLyricsProvider(value: unknown): value is LyricsProvider {
  return typeof value === "string" && LYRICS_PROVIDERS.some((item) => item.value === value);
}
export type RepeatMode = "off" | "all" | "one";

export interface HistoryEntry {
  trackId: string;
  at: number;
}

export type ViewName =
  | "home"
  | "search"
  | "library"
  | "liked"
  | "now"
  | "coverflow"
  | "playlist"
  | "artist";

export interface Route {
  view: ViewName;
  id?: string;
}

export interface Toast {
  id: number;
  message: string;
  tone: "info" | "error" | "success";
}

export interface PersistedState {
  version: 1;
  likes: string[];
  history: HistoryEntry[];
  playlists: Playlist[];
  /** User-saved / seen track objects so playlists and likes survive reloads. */
  tracks: Record<string, Track>;
  volume: number;
  repeat: RepeatMode;
  shuffle: boolean;
  style: PlayerStyle;
  lyricsFont: LyricsFont;
  lyricsProvider: LyricsProvider;
  lastTrackId: string | null;
  queueIds: string[];
  queueIndex: number;
  /** "youtube" mirrors the signed-in account's YouTube history on Home while a session is active. */
  historySource: HistorySource;
  /** Last known Google profile for this session (cleared when the session ends). */
  account: AccountProfile | null;
}

