import type { AccountPlaylist, AccountProfile, HistorySection, Track } from "../types";

/** Error raised by Side B's account/playlist routes, carrying the server's `code`. */
export class ApiError extends Error {
  code: string;
  status: number;

  constructor(code: string, message: string, status = 0) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

const NETWORK_MESSAGE = "Couldn't reach Side B. Check your connection and try again.";

async function getJson<T>(path: string, token = "", signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      headers: {
        Accept: "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal,
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("NETWORK", NETWORK_MESSAGE);
  }
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    const body = (data || {}) as { error?: unknown; message?: unknown };
    const rawCode = typeof body.error === "string" ? body.error : "";
    const code = response.status === 401 ? (rawCode === "AUTH_REQUIRED" ? "AUTH_REQUIRED" : "AUTH_EXPIRED") : rawCode || "ACCOUNT_UNAVAILABLE";
    const fallback =
      code === "AUTH_EXPIRED" || code === "AUTH_REQUIRED"
        ? "Your Google sign-in has expired. Sign in again to continue."
        : code === "SCOPE_MISSING"
          ? "Google didn't grant access to your YouTube account. Sign in again and allow access."
          : code === "PLAYLIST_UNAVAILABLE"
            ? "That playlist isn't available. It may be private or deleted."
            : code === "INVALID_PLAYLIST"
              ? "That playlist link is not valid."
              : "YouTube Music did not answer right now.";
    const message = typeof body.message === "string" && body.message.trim() ? body.message : fallback;
    throw new ApiError(code, message, response.status);
  }
  if (!data || typeof data !== "object") throw new ApiError("ACCOUNT_UNAVAILABLE", "YouTube Music did not answer right now.", response.status);
  return data as T;
}

function cleanProfile(raw: unknown): AccountProfile {
  const value = (raw || {}) as { name?: unknown; handle?: unknown; photo?: unknown };
  return {
    name: typeof value.name === "string" ? value.name.trim() : "",
    handle: typeof value.handle === "string" ? value.handle.trim() : "",
    photo: typeof value.photo === "string" ? value.photo.trim() : "",
  };
}

function cleanPlaylists(raw: unknown): AccountPlaylist[] {
  if (!Array.isArray(raw)) return [];
  const items: AccountPlaylist[] = [];
  for (const entry of raw) {
    const value = (entry || {}) as Partial<AccountPlaylist>;
    if (typeof value.playlistId !== "string" || !value.playlistId) continue;
    items.push({
      playlistId: value.playlistId,
      title: typeof value.title === "string" && value.title ? value.title : "Untitled playlist",
      count: typeof value.count === "number" && Number.isFinite(value.count) ? value.count : 0,
      subtitle: typeof value.subtitle === "string" ? value.subtitle : "",
      thumbnail: typeof value.thumbnail === "string" ? value.thumbnail : "",
    });
  }
  return items;
}

function cleanSections(raw: unknown): HistorySection[] {
  if (!Array.isArray(raw)) return [];
  const sections: HistorySection[] = [];
  for (const entry of raw) {
    const value = (entry || {}) as { label?: unknown; tracks?: unknown };
    const tracks = Array.isArray(value.tracks) ? (value.tracks.filter((track) => track && typeof track === "object") as Track[]) : [];
    if (tracks.length === 0) continue;
    sections.push({ label: typeof value.label === "string" && value.label ? value.label : "Earlier", tracks });
  }
  return sections;
}

export async function fetchProfile(token: string, signal?: AbortSignal): Promise<AccountProfile> {
  const data = await getJson<{ profile?: unknown }>("/api/account/profile", token, signal);
  return cleanProfile(data.profile);
}

export async function fetchPlaylists(token: string, signal?: AbortSignal): Promise<AccountPlaylist[]> {
  const data = await getJson<{ playlists?: unknown }>("/api/account/playlists", token, signal);
  return cleanPlaylists(data.playlists);
}

export async function fetchHistory(token: string, signal?: AbortSignal): Promise<HistorySection[]> {
  const data = await getJson<{ sections?: unknown }>("/api/account/history", token, signal);
  const sections = cleanSections(data.sections);
  // Songs only, like imported playlists: the account's YouTube watch history mixes music with
  // Shorts and other videos, and those are left out. Labels come from the music-type lookup.
  const ids = sections.flatMap((section) => section.tracks.map(videoIdOf));
  const types = await lookupVideoTypes(ids, signal);
  const kept: HistorySection[] = [];
  for (const section of sections) {
    const tracks = section.tracks.filter((track) => isMusic(types[videoIdOf(track)] || ""));
    if (tracks.length > 0) kept.push({ label: section.label, tracks });
  }
  return kept;
}

function videoIdOf(track: Track): string {
  return typeof track.videoId === "string" ? track.videoId : "";
}

/** A video YouTube gave no label for is kept rather than dropped on a guess. */
function isMusic(type: string): boolean {
  return !type || MUSIC_VIDEO_TYPES.has(type);
}

export interface PlaylistFetch {
  playlistId: string;
  title: string;
  /** Songs only: videos, Shorts and podcasts that sit in the YouTube playlist are left out. */
  tracks: Track[];
  /** How many entries were left out because they aren't songs. */
  skipped: number;
}

// YouTube Music's labels for music: songs (ATV), official music videos (OMV) and the listener's
// own uploads. Everything else (user uploads, Shorts, podcast episodes, official-source pieces)
// is filed as a video and kept out of playlists.
const MUSIC_VIDEO_TYPES = new Set(["MUSIC_VIDEO_TYPE_ATV", "MUSIC_VIDEO_TYPE_OMV", "MUSIC_VIDEO_TYPE_PRIVATELY_OWNED_TRACK"]);
// Small batches keep each lookup request light; matches the server's limit per call.
const VIDEO_TYPE_BATCH = 40;
const VIDEO_TYPE_TTL = 6 * 60 * 60 * 1000;
// videoId -> label ("" when YouTube had no label), so re-imports, refreshes and other playlists
// holding the same video don't ask again.
const videoTypeCache = new Map<string, { type: string; at: number }>();

function cleanVideoTypes(raw: unknown): Record<string, string> {
  const types: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return types;
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "string" && value.startsWith("MUSIC_VIDEO_TYPE_")) types[id] = value;
  }
  return types;
}

/** Music labels for the given videos: from the cache when possible, else a batch at a time. */
async function lookupVideoTypes(videoIds: string[], signal?: AbortSignal): Promise<Record<string, string>> {
  const now = Date.now();
  const types: Record<string, string> = {};
  const missing: string[] = [];
  for (const id of videoIds) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(id) || missing.includes(id)) continue;
    const hit = videoTypeCache.get(id);
    if (hit && now - hit.at < VIDEO_TYPE_TTL) {
      if (hit.type) types[id] = hit.type;
    } else {
      missing.push(id);
    }
  }
  for (let start = 0; start < missing.length; start += VIDEO_TYPE_BATCH) {
    const batch = missing.slice(start, start + VIDEO_TYPE_BATCH);
    const data = await getJson<{ types?: unknown }>(`/api/video-types?ids=${batch.join(",")}`, "", signal);
    const found = cleanVideoTypes(data.types);
    for (const id of batch) {
      videoTypeCache.set(id, { type: found[id] || "", at: now });
      if (found[id]) types[id] = found[id];
    }
  }
  return types;
}

export async function fetchPlaylist(listId: string, token = "", signal?: AbortSignal): Promise<PlaylistFetch> {
  const data = await getJson<{
    playlist?: { playlistId?: unknown; title?: unknown; tracks?: unknown; musicTypes?: unknown };
  }>(`/api/playlist?list=${encodeURIComponent(listId)}`, token, signal);
  const raw = data.playlist || {};
  const all = Array.isArray(raw.tracks) ? (raw.tracks.filter((track) => track && typeof track === "object") as Track[]) : [];
  // Public playlists arrive labelled; own playlists (read through the TV client) don't, so their
  // videos are looked up in batches.
  const types = cleanVideoTypes(raw.musicTypes);
  const unknown = all.map(videoIdOf).filter((id) => id && !types[id]);
  if (unknown.length > 0) Object.assign(types, await lookupVideoTypes(unknown, signal));
  const tracks = all.filter((track) => isMusic(types[videoIdOf(track)] || ""));
  return {
    playlistId: typeof raw.playlistId === "string" ? raw.playlistId : listId,
    title: typeof raw.title === "string" ? raw.title : "",
    tracks,
    skipped: all.length - tracks.length,
  };
}

/**
 * Accepts a full YouTube / YouTube Music playlist link (with `list=…`), a bare playlist id, or a
 * `VL…` browse id, and returns the bare playlist id. Empty string when nothing valid is found.
 */
export function parsePlaylistId(input: string): string {
  const raw = String(input || "").trim();
  if (!raw) return "";
  let candidate = raw;
  if (/^https?:\/\//i.test(raw) || /(^|\.)youtube\.com\//i.test(raw) || /^youtu\.be\//i.test(raw)) {
    try {
      const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      if (!/(^|\.)youtube\.com$/i.test(url.hostname) && !/(^|\.)youtu\.be$/i.test(url.hostname)) return "";
      candidate = url.searchParams.get("list") || "";
    } catch {
      return "";
    }
  }
  const id = candidate.replace(/^VL/, "");
  return /^[A-Za-z0-9_-]{2,100}$/.test(id) ? id : "";
}
