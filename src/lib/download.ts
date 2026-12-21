import type { Track } from "../types";
import { store } from "../state/store";

const EXT_BY_TYPE: Record<string, string> = {
  "audio/webm": ".webm",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/m4a": ".m4a",
  "audio/ogg": ".ogg",
  "application/ogg": ".ogg",
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/flac": ".flac",
  "audio/aac": ".aac",
};

function safeName(value: string): string {
  return value
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

function extensionFor(contentType: string, url: string): string {
  const type = contentType.split(";")[0].trim().toLowerCase();
  if (EXT_BY_TYPE[type]) return EXT_BY_TYPE[type];
  const fromUrl = url.split(/[?#]/)[0].match(/\.(webm|m4a|mp3|ogg|wav|flac|aac)$/i);
  return fromUrl ? fromUrl[0].toLowerCase() : ".webm";
}

export function downloadFilename(track: Track, extension: string): string {
  const artist = safeName(track.artist || "Unknown artist");
  const title = safeName(track.title || "Untitled");
  return `${artist} - ${title}${extension}`;
}

/** Fetch the audio, waiting out a brief "stream busy" answer from the proxy. */
async function fetchAudio(url: string): Promise<Response> {
  const delays = [0, 600, 1500, 2600];
  let last: Response | null = null;
  for (let attempt = 0; attempt < delays.length; attempt += 1) {
    if (delays[attempt] > 0) await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    // Ask for the whole file as an explicit byte range: without Range the googlevideo upstream
    // trickles or stalls, while a full-range request streams the complete file at normal speed.
    const headers = url.startsWith("blob:") ? undefined : { Range: "bytes=0-" };
    const response = await fetch(url, { cache: "no-store", headers });
    if (response.ok) return response;
    last = response;
    if (response.status !== 503 && response.status !== 502) break;
  }
  return last as Response;
}

/** Save a track's audio file to the device through the browser's normal download flow. */
export async function downloadTrack(track: Track): Promise<void> {
  const url = track.source === "local" ? track.localUrl : track.audioUrl;
  if (!url) {
    store.toast(`"${track.title}" has no audio file to download.`, "error");
    return;
  }
  store.toast(`Downloading "${track.title}"…`, "info");
  try {
    const response = await fetchAudio(url);
    if (!response.ok) {
      throw new Error(
        response.status === 503
          ? `YouTube is busy for "${track.title}" right now — try downloading again in a moment.`
          : `Couldn't download "${track.title}" right now.`,
      );
    }
    const blob = await response.blob();
    if (blob.size === 0) throw new Error(`"${track.title}" didn't return any audio.`);
    const extension = extensionFor(response.headers.get("content-type") || blob.type || "", url);
    const filename = downloadFilename(track, extension);
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    store.toast(`Saved ${filename}`, "success");
  } catch (error) {
    store.toast(error instanceof Error && error.message ? error.message : `Couldn't download "${track.title}" right now.`, "error");
  }
}
