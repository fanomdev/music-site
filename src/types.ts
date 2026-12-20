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

export interface Playlist {
  id: string;
  name: string;
  description: string;
  trackIds: string[];
  createdAt: number;
  accent: string;
}

export type PlayerStyle = "glass" | "poster" | "minimal" | "editor";
/** Font family used for lyrics: default UI sans, editorial serif, or mono. */
export type LyricsFont = "sans" | "display" | "mono";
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
  lastTrackId: string | null;
  queueIds: string[];
  queueIndex: number;
}

