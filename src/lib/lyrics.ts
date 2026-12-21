import type { LyricLine, LyricWord, LyricsProvider, LyricsResult, LyricsSync, Track } from "../types";

/* ------------------------------------------------------------------ */
/* Local LRC / enhanced-LRC parsing                                    */
/* ------------------------------------------------------------------ */

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TAG = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
const META_TAG = /^\[(ti|ar|al|by|offset|re|ve|length|au):(.*)\]\s*$/i;

function fractionToMs(fraction: string | undefined): number {
  if (!fraction) return 0;
  if (fraction.length === 1) return Number(fraction) * 100;
  if (fraction.length === 2) return Number(fraction) * 10;
  return Number(fraction.slice(0, 3));
}

function clockToMs(minutes: string, seconds: string, fraction: string | undefined): number {
  return Number(minutes) * 60_000 + Number(seconds) * 1000 + fractionToMs(fraction);
}

export function emptyLyrics(providerLabel = "No lyrics"): LyricsResult {
  return { provider: "none", providerLabel, sync: "none", lines: [], plain: "", instrumental: false };
}

/**
 * Parse plain LRC, LRC with multiple timestamps per line, and enhanced (word-timed) LRC.
 * `[mm:ss.xx]` carries line timing, `<mm:ss.xx>` inside a line carries word timing.
 */
export function parseLrc(raw: string, providerLabel = "LRC"): LyricsResult {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  let offsetMs = 0;
  let hasTimedLines = false;
  const plainLines: string[] = [];
  const lineEntries: Array<{ time: number; text: string; words?: LyricWord[] }> = [];

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;

    const meta = META_TAG.exec(line);
    if (meta) {
      if (meta[1].toLowerCase() === "offset") {
        const value = Number(meta[2].trim());
        if (Number.isFinite(value)) offsetMs = value;
      }
      continue;
    }

    // Collect leading line timestamps: [00:12.00][01:20.00]text
    const times: number[] = [];
    let rest = line;
    for (;;) {
      TIME_TAG.lastIndex = 0;
      const match = TIME_TAG.exec(rest);
      if (!match || match.index !== 0) break;
      times.push(clockToMs(match[1], match[2], match[3]));
      rest = rest.slice(match[0].length);
    }

    if (times.length === 0) {
      // Untimed text line — keep for the plain fallback.
      plainLines.push(line);
      continue;
    }

    hasTimedLines = true;
    rest = rest.trim();

    // Word timing inside the line: <00:12.34>word
    const words: LyricWord[] = [];
    const cleaned = rest.replace(WORD_TAG, (match, mm: string, ss: string, f: string | undefined) => {
      words.push({ text: "", time: clockToMs(mm, ss, f) });
      void match;
      return "\u0000";
    });

    const hasWordTags = words.length > 0;
    const segments: string[] = [];
    let wordIndex = 0;
    if (hasWordTags) {
      const pieces = cleaned.split("\u0000");
      // Leading text before the first word tag belongs to segments too.
      for (const piece of pieces) {
        if (piece.length > 0 && wordIndex < words.length) {
          words[wordIndex].text += piece;
          wordIndex += 1;
        }
      }
      for (const word of words) {
        const trimmed = word.text.replace(/\s+/g, " ").trimEnd();
        if (trimmed.length > 0) segments.push(trimmed);
      }
    }

    const lineText = hasWordTags
      ? segments.join("").replace(/\s+/g, " ").trim()
      : rest.replace(/\s+/g, " ").trim();

    for (const time of times) {
      if (lineText.length === 0) {
        lineEntries.push({ time: Math.max(0, time - offsetMs), text: "♪" });
      } else if (hasWordTags) {
        // Clone words for each timestamp, shifting them relative to the first tag.
        const base = words[0].time;
        lineEntries.push({
          time: Math.max(0, time - offsetMs),
          text: lineText,
          words: words
            .filter((word) => word.text.trim().length > 0)
            .map((word) => ({
              text: word.text.replace(/\s+/g, " ").trimEnd(),
              time: Math.max(0, time + (word.time - base) - offsetMs),
            })),
        });
      } else {
        lineEntries.push({ time: Math.max(0, time - offsetMs), text: lineText });
      }
    }
  }

  if (!hasTimedLines) {
    if (plainLines.length === 0) return emptyLyrics(providerLabel);
    return {
      provider: "local",
      providerLabel,
      sync: "plain",
      lines: plainLines.map((lineText) => ({ time: 0, text: lineText })),
      plain: plainLines.join("\n"),
      instrumental: false,
      local: true,
    };
  }

  lineEntries.sort((a, b) => a.time - b.time);

  const lines: LyricLine[] = lineEntries.map((entry, index) => {
    const next = lineEntries[index + 1];
    const endTime = next ? next.time : entry.time + 9000;
    let words: LyricWord[] | undefined;
    if (entry.words && entry.words.length > 0) {
      words = entry.words.map((word, wi) => {
        const nextWord = entry.words![wi + 1];
        return { ...word, endTime: nextWord ? nextWord.time : endTime };
      });
    }
    return {
      time: entry.time,
      endTime,
      text: entry.text,
      words,
      instrumental: entry.text === "♪",
    };
  });

  const sync: LyricsSync = lines.some((line) => line.words && line.words.length > 0) ? "word" : "line";
  return {
    provider: "local",
    providerLabel,
    sync,
    lines,
    plain: lines.filter((line) => !line.instrumental).map((line) => line.text).join("\n"),
    instrumental: lines.every((line) => line.instrumental),
    local: true,
  };
}

/* ------------------------------------------------------------------ */
/* Remote lookup through the local server                              */
/* ------------------------------------------------------------------ */

interface ServerLyricsBody {
  provider: string;
  providerLabel: string;
  sync: LyricsSync;
  lines?: LyricLine[];
  plain?: string;
  instrumental?: boolean;
  sourceUrl?: string;
  match?: number;
  duration?: number;
}

interface ServerResponse {
  lyrics: ServerLyricsBody | null;
  error?: string;
}

function normaliseRemote(body: ServerLyricsBody): LyricsResult {
  const lines = (body.lines || [])
    .filter((line) => line && typeof line.time === "number")
    .map((line) => ({
      time: Math.max(0, line.time),
      endTime: line.endTime,
      text: (line.text || "").trim(),
      words: line.words && line.words.length > 0 ? line.words : undefined,
      instrumental: line.instrumental,
    }))
    .filter((line) => line.text.length > 0)
    .sort((a, b) => a.time - b.time);

  if (lines.length === 0 && body.plain) {
    const plainLines = body.plain.split("\n").map((line) => line.trim()).filter(Boolean);
    return {
      provider: body.provider,
      providerLabel: body.providerLabel,
      sync: "plain",
      lines: plainLines.map((text) => ({ time: 0, text })),
      plain: body.plain,
      instrumental: Boolean(body.instrumental),
      sourceUrl: body.sourceUrl,
      match: body.match,
      duration: typeof body.duration === "number" && body.duration > 0 ? body.duration : undefined,
    };
  }

  return {
    provider: body.provider,
    providerLabel: body.providerLabel,
    sync: body.sync || (lines.some((line) => line.words) ? "word" : "line"),
    lines,
    plain: body.plain || lines.filter((line) => !line.instrumental).map((line) => line.text).join("\n"),
    instrumental: Boolean(body.instrumental),
    sourceUrl: body.sourceUrl,
    match: body.match,
    duration: typeof body.duration === "number" && body.duration > 0 ? body.duration : undefined,
  };
}

export async function fetchLyrics(track: Track, provider: LyricsProvider = "auto", signal?: AbortSignal): Promise<LyricsResult> {
  // 1) Local sources win: embedded / sidecar text, then same-origin .lrc files.
  if (track.lrcText) return parseLrc(track.lrcText, "Sidecar .lrc / embedded");
  if (track.lrcUrl) {
    const response = await fetch(track.lrcUrl, { signal });
    if (!response.ok) throw new Error("The bundled lyric file could not be loaded.");
    return parseLrc(await response.text(), "Bundled .lrc");
  }
  if (track.source === "local") return emptyLyrics("No lyrics found for this file");

  // 2) Remote chain (lrc.red → LRCLIB → LyricsPlus → Better Lyrics → Unison → SimpMusic).
  const params = new URLSearchParams({
    title: track.title,
    artist: track.artist,
    album: track.album || "",
    duration: String(track.duration || 0),
  });
  if (track.videoId) params.set("videoId", track.videoId);
  if (track.isrc) params.set("isrc", track.isrc);
  if (provider && provider !== "auto") params.set("provider", provider);

  const response = await fetch(`/api/lyrics?${params.toString()}`, { signal });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new Error(payload?.message || "Lyrics lookup failed.");
  }
  const payload = (await response.json()) as ServerResponse;
  if (!payload.lyrics) return { ...emptyLyrics("No lyrics found"), provider: "none" };
  return normaliseRemote(payload.lyrics);
}

/** Index of the active line for `positionMs`, or -1 before the first line. */
export function activeLineIndex(lines: LyricLine[], positionMs: number): number {
  if (lines.length === 0) return -1;
  if (positionMs < lines[0].time) return -1;
  let low = 0;
  let high = lines.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (lines[mid].time <= positionMs) low = mid;
    else high = mid - 1;
  }
  return low;
}
