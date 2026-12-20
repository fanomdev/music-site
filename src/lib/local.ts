import type { Track } from "../types";
import { uid } from "./format";

/**
 * Local-file support: imported audio is kept in IndexedDB (blobs survive reloads),
 * metadata is read with jsmediatags, duration is probed through an offscreen audio element.
 */

const DB_NAME = "sideb-local";
const DB_VERSION = 1;
const STORE = "tracks";

export const AUDIO_EXTENSIONS = /\.(mp3|m4a|mp4|aac|wav|wave|ogg|oga|opus|flac|webm)$/i;

interface LocalRecord {
  id: string;
  track: Track;
  file: Blob;
  coverBlob?: Blob;
  lrcText?: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("This browser has no IndexedDB, so local files can't be stored."));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open local storage."));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error("Local storage write failed."));
    tx.onabort = () => reject(tx.error || new Error("Local storage write was aborted."));
  });
}

async function putRecord(record: LocalRecord): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(record);
    await txDone(tx);
  } finally {
    db.close();
  }
}

async function deleteRecord(id: string): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(id);
    await txDone(tx);
  } finally {
    db.close();
  }
}

async function readAllRecords(): Promise<LocalRecord[]> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).getAll();
    const records = await new Promise<LocalRecord[]>((resolve, reject) => {
      request.onsuccess = () => resolve((request.result as LocalRecord[]) || []);
      request.onerror = () => reject(request.error || new Error("Could not read local files."));
    });
    return records.sort((a, b) => (a.track.addedAt || 0) - (b.track.addedAt || 0));
  } finally {
    db.close();
  }
}

/* ---------------------------- metadata ---------------------------- */

interface TagResult {
  title?: string;
  artist?: string;
  album?: string;
  picture?: { data: number[] | Uint8Array; format?: string };
  lyrics?: string;
}

function readTags(file: Blob): Promise<TagResult | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: TagResult | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    // jsmediatags can stall on damaged files; never let tags block an import.
    const timer = setTimeout(() => finish(null), 3500);
    import("jsmediatags")
      .then((mod) => {
        type Reader = { read(file: Blob, callbacks: { onSuccess: (result: { tags?: TagResult }) => void; onError?: () => void }): void };
        const ns = mod as unknown as { default?: Reader };
        const jsmediatags: Reader = ns.default || (mod as unknown as Reader);
        jsmediatags.read(file, {
          onSuccess: (result: { tags?: TagResult }) => {
            clearTimeout(timer);
            finish(result.tags || null);
          },
          onError: () => {
            clearTimeout(timer);
            finish(null);
          },
        });
      })
      .catch(() => {
        clearTimeout(timer);
        finish(null);
      });
  });
}

function probeDuration(url: string): Promise<number> {
  return new Promise((resolve) => {
    const audio = document.createElement("audio");
    audio.preload = "metadata";
    let settled = false;
    const finish = (value: number) => {
      if (settled) return;
      settled = true;
      audio.removeAttribute("src");
      audio.load();
      resolve(Number.isFinite(value) ? Math.round(value) : 0);
    };
    audio.onloadedmetadata = () => finish(audio.duration);
    audio.onerror = () => finish(0);
    setTimeout(() => finish(0), 4000);
    audio.src = url;
  });
}

function baseName(name: string): string {
  return name.replace(/\.[a-z0-9]+$/i, "").toLowerCase();
}

function prettifyName(name: string): { title: string; artist: string } {
  const base = name.replace(/\.[a-z0-9]+$/i, "").replace(/_/g, " ").trim();
  const parts = base.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) return { artist: parts[0].trim(), title: parts.slice(1).join(" - ").trim() };
  return { title: base || "Untitled", artist: "Unknown artist" };
}

/* ---------------------------- public API ---------------------------- */

export interface ImportOutcome {
  tracks: Track[];
  failed: Array<{ name: string; reason: string }>;
}

/**
 * Import audio files. Matching `.lrc` files (by file name, or with the same base name)
 * become sidecar lyrics and are never imported as audio.
 */
export async function importLocalFiles(inputFiles: File[]): Promise<ImportOutcome> {
  const files = Array.from(inputFiles);
  const lyricFiles = files.filter((file) => /\.lrc$/i.test(file.name) || /lrc/i.test(file.type));
  const audioFiles = files.filter((file) => !lyricFiles.includes(file) && (AUDIO_EXTENSIONS.test(file.name) || file.type.startsWith("audio/")));
  const lrcByBase = new Map<string, string>();
  for (const file of lyricFiles) {
    try {
      lrcByBase.set(baseName(file.name), await file.text());
    } catch {
      /* skip unreadable sidecar */
    }
  }

  const tracks: Track[] = [];
  const failed: Array<{ name: string; reason: string }> = [];

  for (const file of audioFiles) {
    const url = URL.createObjectURL(file);
    try {
      const [tags, duration] = await Promise.all([readTags(file), probeDuration(url)]);
      if (!tags && !file.type.startsWith("audio/") && duration === 0) {
        failed.push({ name: file.name, reason: "Not an audio file this browser can play." });
        URL.revokeObjectURL(url);
        continue;
      }
      const guessed = prettifyName(file.name);
      const id = uid("local");
      const title = tags?.title?.trim() || guessed.title;
      const artist = tags?.artist?.trim() || guessed.artist;
      const album = tags?.album?.trim() || "Local files";

      let coverBlob: Blob | undefined;
      if (tags?.picture?.data) {
        const bytes = new Uint8Array(tags.picture.data as ArrayLike<number>);
        coverBlob = new Blob([bytes], { type: tags.picture.format || "image/jpeg" });
      }

      const lrcText = lrcByBase.get(baseName(file.name));
      const track: Track = {
        id,
        fileId: id,
        title,
        artist,
        album,
        duration,
        cover: "",
        source: "local",
        audioUrl: "",
        localUrl: url,
        localCoverUrl: coverBlob ? URL.createObjectURL(coverBlob) : undefined,
        lrcText,
        addedAt: Date.now(),
      };

      const stored: Track = { ...track };
      delete stored.localUrl;
      delete stored.localCoverUrl;
      await putRecord({ id, track: stored, file, coverBlob, lrcText });
      tracks.push(track);
    } catch (error) {
      URL.revokeObjectURL(url);
      failed.push({ name: file.name, reason: error instanceof Error ? error.message : "Import failed." });
    }
  }

  if (audioFiles.length === 0 && lyricFiles.length > 0) {
    failed.push({ name: lyricFiles[0].name, reason: "Lyric files (.lrc) need to be imported together with their audio file." });
  }

  return { tracks, failed };
}

/** Restore imported files from IndexedDB (called once on startup). */
export async function loadLocalTracks(): Promise<Track[]> {
  try {
    const records = await readAllRecords();
    const tracks: Track[] = [];
    for (const record of records) {
      const track: Track = {
        ...record.track,
        localUrl: URL.createObjectURL(record.file),
        localCoverUrl: record.coverBlob ? URL.createObjectURL(record.coverBlob) : undefined,
        lrcText: record.lrcText ?? record.track.lrcText,
      };
      tracks.push(track);
    }
    return tracks;
  } catch (error) {
    console.warn("[Side B] local library unavailable:", error);
    return [];
  }
}

export async function removeLocalRecord(id: string): Promise<void> {
  try {
    await deleteRecord(id);
  } catch {
    /* ignore */
  }
}
