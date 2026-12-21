/**
 * Side B lyrics resolver.
 *
 * One normalized model across every provider:
 *   { provider, sync: "word" | "line" | "plain", lines: [...], plain, ... }
 *
 * Remote priority (as configured for Side B):
 *   1. lrc.red          GET {base}/s/{isrc}.ttml
 *   2. LRCLIB           GET /api/search?track_name=&artist_name=
 *   3. LyricsPlus       GET https://lyricsplus.binimum.org/v2/lyrics/get
 *   4. Better Lyrics    GET https://lyrics-api.boidu.dev/getLyrics
 *   5. Unison           GET https://unison.betterlyrics.org/lyrics
 *   6. SimpMusic        GET https://api-lyrics.simpmusic.org/v1/{videoId}
 *
 * Embedded tags and sidecar .lrc files are handled in the browser before this API is called.
 *
 * Selection = sync granularity (word > line > plain) + metadata match confidence + priority.
 */

const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SOURCE_TIMEOUT_MS = 7500;
const LYRICS_CACHE_MS = 45 * 60 * 1000;
const cache = new Map();

const PRIORITY = {
  "lrc.red": 1,
  lrclib: 2,
  lyricsplus: 3,
  betterlyrics: 4,
  unison: 5,
  simpmusic: 6,
  local: 0,
};

const PROVIDER_LABEL = {
  "lrc.red": "lrc.red",
  lrclib: "LRCLIB",
  lyricsplus: "LyricsPlus",
  betterlyrics: "Better Lyrics",
  unison: "Unison",
  simpmusic: "SimpMusic",
  local: "Local file",
};

const PROVIDER_IDS = new Set(Object.keys(PROVIDER_LABEL).filter((id) => id !== "local"));

/** Normalise a requested provider id; anything unknown (including "auto") means "rank all sources". */
function normaliseProvider(value) {
  const id = String(value || "").trim().toLowerCase();
  return id !== "auto" && PROVIDER_IDS.has(id) ? id : "";
}

const SYNC_BASE = { word: 500, line: 300, plain: 50 };

/* ------------------------------------------------------------------ */
/* Small text helpers                                                  */
/* ------------------------------------------------------------------ */

function decodeXml(value = "") {
  return String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/g, "'");
}

function stripTags(value = "") {
  return decodeXml(String(value).replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, ""));
}

function collapse(value = "") {
  return String(value).replace(/\s+/g, " ").trim();
}

function normaliseKey(value = "") {
  return String(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(feat|ft|featuring|with)\b\.?/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titleKey(value = "") {
  return normaliseKey(
    String(value)
      .replace(/\((?:[^)]*(?:official|video|audio|lyric|remaster|version|edit|live|feat|ft\.|mono|stereo)[^)]*)\)/gi, " ")
      .replace(/\[(?:[^\]]*(?:official|video|audio|lyric|remaster|version|edit|live|feat|ft\.|mono|stereo)[^\]]*)\]/gi, " "),
  );
}

function artistKey(value = "") {
  return normaliseKey(value).replace(/\btopic\b/g, " ").replace(/\s+/g, " ").trim();
}

function artistParts(value = "") {
  return artistKey(value)
    .split(/\s*(?:,| and | x | vs\.? |\/)\s*/)
    .map((part) => part.trim())
    .filter((part) => part.length > 1);
}

function bigrams(value) {
  const text = ` ${value} `;
  const out = new Map();
  for (let i = 0; i < text.length - 1; i += 1) {
    const pair = text.slice(i, i + 2);
    out.set(pair, (out.get(pair) || 0) + 1);
  }
  return out;
}

/** Sørensen–Dice similarity over character bigrams. */
function dice(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const ga = bigrams(a);
  const gb = bigrams(b);
  let overlap = 0;
  let total = 0;
  for (const count of ga.values()) total += count;
  for (const [pair, count] of gb) {
    total += count;
    overlap += Math.min(count, ga.get(pair) || 0);
  }
  return total ? (2 * overlap) / total : 0;
}

function textMatch(query, candidate) {
  const a = titleKey(query);
  const b = titleKey(candidate);
  if (!a || !b) return 0;
  if (a === b) return 1;
  let score = dice(a, b);
  if (a.length >= 4 && b.includes(a)) score = Math.max(score, 0.94);
  if (b.length >= 4 && a.includes(b)) score = Math.max(score, 0.9);
  return score;
}

function artistMatch(query, candidate) {
  const qa = artistKey(query);
  const ca = artistKey(candidate);
  if (!qa || !ca) return 0;
  if (qa === ca) return 1;
  const qParts = artistParts(query);
  const cParts = artistParts(candidate);
  if (qParts.length && cParts.length) {
    let shared = 0;
    for (const part of qParts) if (cParts.includes(part)) shared += 1;
    const overlap = shared / Math.max(qParts.length, cParts.length);
    if (overlap > 0.45) return Math.min(1, 0.55 + overlap * 0.45);
  }
  if (qa.length >= 3 && (ca.includes(qa) || qa.includes(ca))) return 0.86;
  let score = dice(qa, ca);
  const qFirst = qParts[0];
  const cFirst = cParts[0];
  if (qFirst && cFirst && qFirst === cFirst) score = Math.max(score, 0.82);
  return score;
}

/** 0–100 metadata match confidence. Duration is optional on both sides. */
function matchConfidence(query, candidate) {
  const title = textMatch(query.title, candidate.title);
  const artist = artistMatch(query.artist, candidate.artist);
  const qDur = Number(query.duration) || 0;
  const cDur = Number(candidate.duration) || 0;

  if (qDur > 0 && cDur > 0) {
    const diff = Math.abs(qDur - cDur);
    const dur = diff <= 2 ? 1 : Math.max(0, 1 - (diff - 2) / 16);
    return Math.round((title * 0.5 + artist * 0.28 + dur * 0.22) * 100);
  }
  if (artist > 0) return Math.round((title * 0.62 + artist * 0.38) * 100);
  return Math.round(title * 100);
}

function overallScore(candidate, query) {
  const match = matchConfidence(query, candidate);
  const base = SYNC_BASE[candidate.sync] ?? 0;
  const priorityBonus = Math.max(0, 30 - (PRIORITY[candidate.provider] || 10) * 3);
  return base + match * 4 + priorityBonus;
}

/* ------------------------------------------------------------------ */
/* Normalisation                                                       */
/* ------------------------------------------------------------------ */

function finaliseLines(lines, durationSec) {
  const clean = lines
    .filter((line) => line && (line.text || (line.words && line.words.length)))
    .map((line) => ({
      time: typeof line.time === "number" && Number.isFinite(line.time) ? Math.max(0, Math.round(line.time)) : null,
      endTime: typeof line.endTime === "number" && Number.isFinite(line.endTime) ? Math.round(line.endTime) : null,
      text: collapse(line.text || (line.words || []).map((word) => word.text).join("")),
      words: Array.isArray(line.words)
        ? line.words
            .filter((word) => word && typeof word.text === "string")
            .map((word) => ({
              text: word.text,
              time: Math.round(word.time),
              endTime: word.endTime != null ? Math.round(word.endTime) : null,
            }))
        : undefined,
    }))
    .filter((line) => line.text.length > 0 || (line.words && line.words.length));

  const durationMs = Number(durationSec) > 0 ? Number(durationSec) * 1000 : 0;
  for (let i = 0; i < clean.length; i += 1) {
    const line = clean[i];
    const next = clean[i + 1];
    if (line.endTime == null && line.time != null && next?.time != null) line.endTime = next.time;
    if (line.endTime == null && line.time != null) line.endTime = durationMs > line.time ? durationMs : line.time + 6000;
    if (line.words?.length) {
      for (let w = 0; w < line.words.length; w += 1) {
        const word = line.words[w];
        if (word.endTime == null) word.endTime = line.words[w + 1]?.time ?? line.endTime ?? word.time;
      }
    }
  }

  const synced = clean.some((line) => line.time != null);
  const wordSynced = clean.some((line) => line.words?.some((word) => Number.isFinite(word.time)));
  return {
    lines: clean,
    plain: clean.filter((line) => !/^[♪♫]\s*$/.test(line.text)).map((line) => line.text).join("\n"),
    sync: wordSynced ? "word" : synced ? "line" : "plain",
  };
}

function makeCandidate({ provider, meta, lines, sync, language, instrumental = false, sourceUrl, durationTrusted = false }) {
  const normalised = finaliseLines(lines, meta.duration);
  const requestedSync = sync || normalised.sync;
  const effectiveSync = requestedSync === "word" && normalised.sync !== "word" ? "line" : requestedSync;
  const duration = Number(meta.duration) || 0;
  return {
    provider,
    providerLabel: PROVIDER_LABEL[provider] || provider,
    sync: effectiveSync,
    language: language || null,
    lines: normalised.lines,
    plain: normalised.plain,
    title: meta.title || "",
    artist: meta.artist || "",
    album: meta.album || "",
    duration,
    // True when the source reported the length its timestamps were authored for (e.g. LRCLIB's
    // track duration, a TTML <body dur>). False when `duration` is just the requested length,
    // which says nothing about how slowed / sped up the lyric timing is.
    durationTrusted: Boolean(durationTrusted) && duration > 0,
    isrc: meta.isrc || null,
    instrumental,
    sourceUrl: sourceUrl || null,
  };
}

/* ------------------------------------------------------------------ */
/* TTML                                                                */
/* ------------------------------------------------------------------ */

function parseTimeToMs(value) {
  if (value == null) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Math.round(parseFloat(raw) * 1000);
  const parts = raw.split(":").map((part) => parseFloat(part.replace(",", ".")));
  if (parts.some((part) => Number.isNaN(part))) return null;
  const seconds = parts.reduce((total, part) => total * 60 + part, 0);
  return Math.round(seconds * 1000);
}

function parseAttrs(raw = "") {
  const attrs = {};
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = re.exec(raw))) attrs[match[1]] = decodeXml(match[2] ?? match[3] ?? "");
  return attrs;
}

function attrByLocalName(attrs, name) {
  if (attrs[name] != null) return attrs[name];
  const key = Object.keys(attrs).find((k) => k.endsWith(`:${name}`) || k === name);
  return key ? attrs[key] : null;
}

/**
 * Parse W3C TTML as served by lrc.red / Better Lyrics / Unison.
 * Supports second-based and clock-based begin/end values plus nested timing spans.
 */
export function parseTtml(xml) {
  if (!xml || typeof xml !== "string" || !/<p\b/i.test(xml)) return null;

  const lang = xml.match(/<tt\b[^>]*\bxml:lang\s*=\s*["']([^"']+)["']/i)?.[1] || null;
  const bodyTag = xml.match(/<body\b([^>]*)>/i);
  const bodyDurationMs = bodyTag ? parseTimeToMs(attrByLocalName(parseAttrs(bodyTag[1]), "dur")) : null;
  const body = xml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] || xml;
  const lines = [];
  const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  let pMatch;

  while ((pMatch = pRe.exec(body))) {
    const attrs = parseAttrs(pMatch[1]);
    const begin = parseTimeToMs(attrByLocalName(attrs, "begin"));
    const end = parseTimeToMs(attrByLocalName(attrs, "end"));
    const inner = pMatch[2];
    const fullText = collapse(stripTags(inner));
    if (!fullText) continue;

    const words = [];
    const tokenRe = /<span\b([^>]*)>([\s\S]*?)<\/span>|<[^>]+>|[^<]+/gi;
    let token;
    let prefix = "";
    let lastSpanText = "";
    while ((token = tokenRe.exec(inner))) {
      if (token[1] !== undefined) {
        const sAttrs = parseAttrs(token[1]);
        const sBegin = parseTimeToMs(attrByLocalName(sAttrs, "begin"));
        const sEnd = parseTimeToMs(attrByLocalName(sAttrs, "end"));
        const text = stripTags(token[2]).replace(/\s+/g, " ");
        if (!text) continue;
        if (sBegin == null) {
          if (words.length) words[words.length - 1].text += text;
          else prefix += text;
          lastSpanText = "";
          continue;
        }
        words.push({ text, time: sBegin, endTime: sEnd });
        lastSpanText = text;
      } else if (!token[0].startsWith("<")) {
        const text = decodeXml(token[0]).replace(/\s+/g, " ");
        if (!text.trim() && !words.length) {
          prefix += text;
        } else if (words.length) {
          // Whitespace / punctuation between spans belongs with the span before it.
          words[words.length - 1].text += text;
          lastSpanText = "";
        } else {
          prefix += text;
        }
      }
    }

    const timedWords = words.length > 0;
    if (timedWords) {
      if (prefix) words[0].text = prefix + words[0].text;
      words[0].text = words[0].text.replace(/^\s+/, "");
      words[words.length - 1].text = words[words.length - 1].text.replace(/\s+$/, "");
    }

    lines.push({
      time: begin,
      endTime: end,
      text: fullText,
      words: timedWords ? words : undefined,
    });
  }

  if (!lines.length) return null;
  const ordered = lines.every((line) => line.time == null) ? lines : [...lines].sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  // TTML <body dur="..."> names the length of the recording the timing was authored for.
  const duration = bodyDurationMs > 0 ? bodyDurationMs / 1000 : null;
  return { lines: ordered, language: lang, duration };
}

/* ------------------------------------------------------------------ */
/* LRC (line-synced + enhanced word tags)                              */
/* ------------------------------------------------------------------ */

function parseLrc(body, durationSec) {
  if (!body || typeof body !== "string") return null;
  const rawLines = body.replace(/\r\n?/g, "\n").split("\n");
  let offset = 0;
  const timed = [];

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line) continue;
    const offsetMatch = line.match(/^\[offset:\s*([+-]?\d+)\s*\]$/i);
    if (offsetMatch) {
      offset = parseInt(offsetMatch[1], 10) || 0;
      continue;
    }
    if (/^\[(ti|ar|al|by|re|ve|length|au|tool|encoding):/i.test(line)) continue;

    const stamps = [];
    const stampRe = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
    let rest = line;
    let match;
    while ((match = stampRe.exec(rest))) {
      const min = parseInt(match[1], 10);
      const sec = parseInt(match[2], 10);
      const frac = match[3] ? parseInt(match[3].padEnd(3, "0").slice(0, 3), 10) : 0;
      stamps.push(min * 60000 + sec * 1000 + frac);
      rest = rest.slice(match[0].length);
    }
    if (!stamps.length) continue;

    const text = collapse(stripTags(rest.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, "")));
    if (!text) continue;

    // Enhanced LRC: [mm:ss.xx] <mm:ss.xx>word <mm:ss.xx>word
    const wordRe = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
    const wordMatches = [...rest.matchAll(wordRe)];
    let words;
    if (wordMatches.length) {
      words = [];
      let cursor = 0;
      let current = null;
      for (const wm of wordMatches) {
        const between = rest.slice(cursor, wm.index);
        if (current) current.text += between;
        const frac = wm[3] ? parseInt(wm[3].padEnd(3, "0").slice(0, 3), 10) : 0;
        current = {
          time: parseInt(wm[1], 10) * 60000 + parseInt(wm[2], 10) * 1000 + frac,
          text: "",
          endTime: null,
        };
        words.push(current);
        cursor = wm.index + wm[0].length;
      }
      if (current) current.text += rest.slice(cursor);
      words = words
        .map((word) => ({ ...word, text: stripTags(word.text).replace(/\s+/g, " ") }))
        .filter((word) => word.text.trim().length > 0);
      if (words.length) {
        words[0].text = words[0].text.replace(/^\s+/, "");
        words[words.length - 1].text = words[words.length - 1].text.replace(/\s+$/, "");
      } else {
        words = undefined;
      }
    }

    for (const baseStamp of stamps) {
      const shift = baseStamp - stamps[0];
      const lineWords = words?.map((word) => ({ ...word, time: word.time + shift + offset, endTime: null }));
      timed.push({
        time: baseStamp + offset,
        endTime: null,
        text,
        words: lineWords,
      });
    }
  }

  if (!timed.length) return null;
  timed.sort((a, b) => a.time - b.time);
  const normalised = finaliseLines(timed, durationSec);
  return { lines: normalised.lines, sync: normalised.sync, plain: normalised.plain };
}

function parsePlain(body) {
  if (!body || typeof body !== "string") return null;
  const lines = body
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => collapse(line))
    .filter(Boolean)
    .map((text) => ({ time: null, endTime: null, text }));
  if (!lines.length) return null;
  return { lines, sync: "plain", plain: lines.map((line) => line.text).join("\n") };
}

/* ------------------------------------------------------------------ */
/* HTML / JSON helpers                                                 */
/* ------------------------------------------------------------------ */

async function fetchText(url, options = {}, timeoutMs = SOURCE_TIMEOUT_MS) {
  const response = await fetch(url, {
    ...options,
    headers: { "User-Agent": UA, Accept: "*/*", ...(options.headers || {}) },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.text();
}

async function fetchJson(url, options = {}, timeoutMs = SOURCE_TIMEOUT_MS) {
  const text = await fetchText(url, { ...options, headers: { Accept: "application/json", ...(options.headers || {}) } }, timeoutMs);
  return JSON.parse(text);
}

function queryMeta(meta) {
  return {
    title: cleanText(meta.title),
    artist: cleanText(meta.artist),
    album: cleanText(meta.album),
    duration: Number(meta.duration) || 0,
    isrc: cleanText(meta.isrc).toUpperCase(),
    videoId: cleanText(meta.videoId),
    provider: normaliseProvider(meta.provider),
  };
}

function cleanText(value) {
  return collapse(decodeXml(String(value || "")));
}

function primaryArtist(artist) {
  const parts = artist.split(/\s*(?:,|&|\/|\||feat\.?|ft\.?|with)\s*/i).map((part) => part.trim()).filter(Boolean);
  return parts[0] || artist;
}

/* ------------------------------------------------------------------ */
/* Sources                                                             */
/* ------------------------------------------------------------------ */

async function sourceLrcRed(q) {
  if (!q.isrc) return { skipped: "No ISRC on this track" };
  const xml = await fetchText(`https://lrc.red/s/${encodeURIComponent(q.isrc)}.ttml`);
  if (!/<tt\b/i.test(xml)) return { error: "Response was not TTML" };
  const parsed = parseTtml(xml);
  if (!parsed) return { error: "TTML had no timed lines" };
  return {
    candidates: [
      makeCandidate({
        provider: "lrc.red",
        meta: { ...q, duration: parsed.duration || q.duration || 0 },
        lines: parsed.lines,
        language: parsed.language,
        sourceUrl: `https://lrc.red/s/${q.isrc}.ttml`,
        durationTrusted: Boolean(parsed.duration),
      }),
    ],
  };
}

async function sourceLrclib(q) {
  const title = titleKey(q.title) || q.title;
  const artist = q.artist;
  const search = async (trackName, artistName) => {
    const params = new URLSearchParams({ track_name: trackName });
    if (artistName) params.set("artist_name", artistName);
    const url = `https://lrclib.net/api/search?${params.toString()}`;
    return fetchJson(url, { headers: { "Lrclib-Client": "SideB/2.0 (local music player)" } });
  };

  let items = await search(title, artist);
  if ((!Array.isArray(items) || items.length === 0) && primaryArtist(artist) !== artist) {
    items = await search(title, primaryArtist(artist));
  }
  if ((!Array.isArray(items) || items.length === 0)) items = await search(title, "");
  if (!Array.isArray(items) || items.length === 0) return { error: "No results" };

  const candidates = [];
  for (const item of items.slice(0, 18)) {
    const duration = Number(item.duration) || 0;
    let parsed = null;
    let body = "";
    if (item.syncedLyrics) {
      body = item.syncedLyrics;
      parsed = parseLrc(body, duration);
    }
    if (!parsed && item.plainLyrics) {
      body = item.plainLyrics;
      parsed = parsePlain(body);
    }
    if (!parsed && item.instrumental) {
      parsed = { lines: [], plain: "", sync: "plain" };
    }
    if (!parsed) continue;
    candidates.push(
      makeCandidate({
        provider: "lrclib",
        meta: {
          title: item.trackName || item.name || q.title,
          artist: item.artistName || q.artist,
          album: item.albumName || q.album,
          duration,
        },
        lines: parsed.lines,
        sync: parsed.sync,
        instrumental: Boolean(item.instrumental),
        sourceUrl: `https://lrclib.net/api/get/${item.id}`,
        durationTrusted: duration > 0,
      }),
    );
  }
  if (!candidates.length) return { error: "No lyric bodies" };
  return { candidates };
}

function parseKpoe(json, q) {
  const arr = Array.isArray(json?.lyrics) ? json.lyrics : null;
  if (!arr) return null;
  const type = String(json.type || "").toLowerCase();
  const wordMode = type === "word" || type === "syllable";
  const lines = [];

  for (const obj of arr) {
    if (!obj || typeof obj !== "object") continue;
    const time = Number(obj.time);
    if (!Number.isFinite(time) || time < 0) continue;
    const duration = Number(obj.duration) || 0;

    if (wordMode && Array.isArray(obj.syllabus) && obj.syllabus.length) {
      const words = [];
      for (const syllable of obj.syllabus) {
        if (!syllable || typeof syllable.text !== "string" || !syllable.text) continue;
        if (syllable.isBackground) continue;
        const wTime = Number(syllable.time);
        if (!Number.isFinite(wTime)) continue;
        words.push({
          text: syllable.text,
          time: wTime,
          endTime: wTime + (Number(syllable.duration) || 0),
        });
      }
      const text = collapse(obj.text || words.map((word) => word.text).join(""));
      if (!text) continue;
      lines.push({ time, endTime: duration > 0 ? time + duration : null, text, words });
    } else {
      const text = collapse(obj.text);
      if (!text) continue;
      lines.push({ time, endTime: duration > 0 ? time + duration : null, text });
    }
  }

  if (!lines.length) return null;
  return { lines, sync: lines.some((line) => line.words?.length) ? "word" : "line" };
}

async function sourceLyricsPlus(q) {
  const params = new URLSearchParams({ title: titleKey(q.title) || q.title, artist: q.artist });
  if (q.duration) params.set("duration", String(Math.round(q.duration)));
  if (q.album) params.set("album", q.album);
  if (q.isrc) params.set("isrc", q.isrc);
  const url = `https://lyricsplus.binimum.org/v2/lyrics/get?${params.toString()}`;
  let json = await fetchJson(url);
  let parsed = parseKpoe(json, q);
  if (!parsed && primaryArtist(q.artist) !== q.artist) {
    params.set("artist", primaryArtist(q.artist));
    json = await fetchJson(`https://lyricsplus.binimum.org/v2/lyrics/get?${params.toString()}`);
    parsed = parseKpoe(json, q);
  }
  if (!parsed) return { error: "No timed lyrics" };
  const md = json.metadata || {};
  return {
    candidates: [
      makeCandidate({
        provider: "lyricsplus",
        meta: {
          title: md.title || q.title,
          artist: md.artist || q.artist,
          album: md.album || q.album,
          duration: Number(md.totalDuration) > 0 ? Number(md.totalDuration) / 1000 : q.duration,
        },
        lines: parsed.lines,
        sync: parsed.sync,
        language: json.language || null,
        sourceUrl: url,
        durationTrusted: Number(md.totalDuration) > 0,
      }),
    ],
  };
}

async function sourceBetterLyrics(q) {
  const attempt = async (artist) => {
    const params = new URLSearchParams({ s: titleKey(q.title) || q.title, a: artist });
    if (q.duration) params.set("d", String(Math.round(q.duration)));
    if (q.album) params.set("al", q.album);
    const url = `https://lyrics-api.boidu.dev/getLyrics?${params.toString()}`;
    const json = await fetchJson(url);
    return { json, url };
  };

  let { json, url } = await attempt(q.artist);
  const empty = !json || (!json.ttml && !json.qrc && !json.lrc && !json.lyrics && !json.plainLyrics && !json.syncedLyrics);
  if (empty && primaryArtist(q.artist) !== q.artist) ({ json, url } = await attempt(primaryArtist(q.artist)));
  if (!json) return { error: "Empty response" };

  let parsed = null;
  let sync;
  let sourceUrl = url;
  const ttml = json.ttml || (typeof json.lyrics === "string" && /<tt\b/i.test(json.lyrics) ? json.lyrics : "");
  if (ttml) {
    parsed = parseTtml(ttml);
    sync = "word";
  }
  if (!parsed && json.qrc) {
    parsed = parseLrc(json.qrc, q.duration);
    sync = "word";
  }
  if (!parsed && json.lrc) {
    parsed = parseLrc(json.lrc, q.duration);
    sync = parsed?.sync;
  }
  if (!parsed && (json.syncedLyrics || json.lrc)) {
    parsed = parseLrc(json.syncedLyrics || json.lrc, q.duration);
    sync = parsed?.sync;
  }
  if (!parsed && (json.plainLyrics || json.lyrics)) {
    parsed = parsePlain(json.plainLyrics || json.lyrics);
    sync = "plain";
  }
  if (!parsed) return { error: "No lyric body" };

  return {
    candidates: [
      makeCandidate({
        provider: "betterlyrics",
        meta: {
          ...q,
          title: json.title || q.title,
          artist: json.artist || q.artist,
          duration: parsed.duration || q.duration || 0,
        },
        lines: parsed.lines,
        sync: json.ttml ? "word" : sync || parsed.sync,
        language: json.language || parsed.language || null,
        sourceUrl,
        durationTrusted: Boolean(parsed.duration),
      }),
    ],
  };
}

async function sourceUnison(q) {
  const metadataParams = new URLSearchParams({ song: titleKey(q.title) || q.title, artist: q.artist });
  if (q.duration) metadataParams.set("duration", String(Math.round(q.duration)));
  if (q.album) metadataParams.set("album", q.album);
  const metadataUrl = `https://unison.betterlyrics.org/lyrics?${metadataParams.toString()}`;
  const videoUrl = q.videoId ? `https://unison.betterlyrics.org/lyrics?v=${encodeURIComponent(q.videoId)}` : null;

  const requests = [fetchJson(metadataUrl).catch(() => null)];
  if (videoUrl) requests.unshift(fetchJson(videoUrl).catch(() => null));
  const results = await Promise.all(requests);

  let json = results.find((item) => item?.success && item?.data?.lyrics);
  let sourceUrl = videoUrl && json === results[0] ? videoUrl : metadataUrl;
  if (!json && primaryArtist(q.artist) !== q.artist) {
    metadataParams.set("artist", primaryArtist(q.artist));
    sourceUrl = `https://unison.betterlyrics.org/lyrics?${metadataParams.toString()}`;
    const retry = await fetchJson(sourceUrl).catch(() => null);
    if (retry?.success && retry?.data?.lyrics) json = retry;
  }
  if (!json) return { error: "No result" };

  const data = json.data;
  const body = String(data.lyrics || "");
  let parsed = null;
  let sync = String(data.syncType || "").toLowerCase();
  if (/<tt\b/i.test(body)) {
    parsed = parseTtml(body);
    if (parsed && sync !== "word" && sync !== "line") sync = "word";
  } else if (body.includes("[") && /\[\d{1,3}:\d{2}/.test(body)) {
    parsed = parseLrc(body, q.duration);
    sync = parsed?.sync || sync;
  } else {
    parsed = parsePlain(body);
    sync = "plain";
  }
  if (!parsed) return { error: "Could not parse lyrics body" };

  return {
    candidates: [
      makeCandidate({
        provider: "unison",
        meta: {
          title: data.song || q.title,
          artist: data.artist || q.artist,
          album: data.album || q.album,
          duration: q.duration,
          isrc: data.isrc || q.isrc,
        },
        lines: parsed.lines,
        sync: sync === "word" || sync === "line" || sync === "plain" ? sync : parsed.sync,
        language: data.language || parsed.language || null,
        sourceUrl,
      }),
    ],
  };
}

async function sourceSimpMusic(q) {
  if (!q.videoId) return { skipped: "No video id" };
  const url = `https://api-lyrics.simpmusic.org/v1/${encodeURIComponent(q.videoId)}`;
  const json = await fetchJson(url, { headers: { "User-Agent": "SimpMusicLyrics/1.0" } });
  if (json?.type !== "success" || !Array.isArray(json.data) || !json.data.length) return { error: "No lyrics for this video" };

  const tracks = json.data
    .filter((item) => item.richSyncLyrics || item.syncedLyrics || item.plainLyric)
    .sort((a, b) => {
      if (!q.duration) return 0;
      return Math.abs((a.durationSeconds || 0) - q.duration) - Math.abs((b.durationSeconds || 0) - q.duration);
    });
  if (!tracks.length) return { error: "No lyric bodies" };

  const item = tracks[0];
  const dur = Number(item.durationSeconds) || q.duration;
  let parsed = null;
  let sync;
  if (item.richSyncLyrics) {
    parsed = parseLrc(item.richSyncLyrics, dur);
    sync = "word";
  }
  if (!parsed && item.syncedLyrics) {
    parsed = parseLrc(item.syncedLyrics, dur);
    sync = parsed?.sync;
  }
  if (!parsed && item.plainLyric) {
    parsed = parsePlain(item.plainLyric);
    sync = "plain";
  }
  if (!parsed) return { error: "Could not parse SimpMusic body" };

  return {
    candidates: [
      makeCandidate({
        provider: "simpmusic",
        meta: {
          title: item.songTitle || q.title,
          artist: item.artistName || q.artist,
          album: item.albumName || q.album,
          duration: dur,
        },
        lines: parsed.lines,
        sync: sync || parsed.sync,
        sourceUrl: url,
        durationTrusted: Number(item.durationSeconds) > 0,
      }),
    ],
  };
}

/* ------------------------------------------------------------------ */
/* Resolver                                                            */
/* ------------------------------------------------------------------ */

const SOURCES = [
  ["lrc.red", sourceLrcRed],
  ["lrclib", sourceLrclib],
  ["lyricsplus", sourceLyricsPlus],
  ["betterlyrics", sourceBetterLyrics],
  ["unison", sourceUnison],
  ["simpmusic", sourceSimpMusic],
];

/**
 * Length in seconds of the recording the chosen lyric timestamps were authored for.
 *
 * Slowed / sped-up uploads are longer or shorter than the original recording, so the player
 * needs this length to re-time the lyrics. The winner often knows it (LRCLIB entry duration,
 * SimpMusic durationSeconds, TTML body dur), but some sources only echo back the requested
 * length. In that case borrow the length from the other providers' own metadata for the same
 * song: each provider gets one vote per duration, so a source with many duplicate entries
 * cannot drown out the rest, and the most-agreed length wins.
 */
function timingDurationFor(best, pool) {
  if (best.durationTrusted && best.duration > 0) return best.duration;

  // Each provider votes with the duration it lists for this song most often (a provider can
  // return several editions: original, radio edit, remix). Then the duration most providers
  // agree on wins; the total number of entries listing it breaks ties.
  const byProvider = new Map();
  for (const candidate of pool) {
    if (!candidate.durationTrusted || !(candidate.duration > 0)) continue;
    if (textMatch(best.title, candidate.title) < 0.8) continue;
    if (best.artist && candidate.artist && artistMatch(best.artist, candidate.artist) < 0.5) continue;
    const seconds = Math.round(candidate.duration);
    if (!byProvider.has(candidate.provider)) byProvider.set(candidate.provider, new Map());
    const counts = byProvider.get(candidate.provider);
    counts.set(seconds, (counts.get(seconds) || 0) + 1);
  }

  const providerVotes = new Map();
  const entryCounts = new Map();
  for (const counts of byProvider.values()) {
    let pick = 0;
    let pickCount = 0;
    for (const [seconds, count] of counts) {
      entryCounts.set(seconds, (entryCounts.get(seconds) || 0) + count);
      if (count > pickCount) {
        pick = seconds;
        pickCount = count;
      }
    }
    if (pick) providerVotes.set(pick, (providerVotes.get(pick) || 0) + 1);
  }

  let anchor = 0;
  let anchorVotes = 0;
  let anchorEntries = 0;
  for (const [seconds, votes] of providerVotes) {
    const entries = entryCounts.get(seconds) || 0;
    if (votes > anchorVotes || (votes === anchorVotes && entries > anchorEntries)) {
      anchor = seconds;
      anchorVotes = votes;
      anchorEntries = entries;
    }
  }
  return anchor || best.duration;
}

function cacheKey(q) {
  return [q.title, q.artist, q.album, q.duration, q.videoId, q.isrc, q.provider].map((v) => String(v || "").toLowerCase()).join("|");
}

/**
 * Resolve lyrics from every applicable remote provider in parallel, then pick the best.
 * Priority decides ties; sync granularity and metadata confidence decide the winner.
 */
export async function resolveLyrics(inputMeta = {}) {
  const q = queryMeta(inputMeta);
  if (!q.title) return { lyrics: null, attempts: [], error: "A title is required" };

  const key = cacheKey(q);
  const cached = cache.get(key);
  if (cached && Date.now() - cached.expires < LYRICS_CACHE_MS) return cached.value;

  const startedAt = Date.now();
  const settled = new Array(SOURCES.length);
  const jobs = SOURCES.map(async ([provider, fn], index) => {
    const started = Date.now();
    try {
      const result = await fn(q);
      settled[index] = { provider, ...result, ms: Date.now() - started };
    } catch (error) {
      const status = error?.status ? `HTTP ${error.status}` : error?.name === "TimeoutError" ? "Timed out" : error?.message || "Failed";
      settled[index] = { provider, error: status, ms: Date.now() - started };
    }
  });

  // One slow mirror must never hold the whole lookup hostage: take whatever has answered by the
  // deadline and let the stragglers finish in the background for the next request.
  let deadlineTimer;
  await Promise.race([
    Promise.all(jobs),
    new Promise((resolve) => {
      deadlineTimer = setTimeout(resolve, 4800);
    }),
  ]);
  clearTimeout(deadlineTimer);

  const results = SOURCES.map(
    ([provider], index) => settled[index] || { provider, error: "Still waiting on this source", ms: Date.now() - startedAt },
  );

  const attempts = [];
  const pool = [];
  for (const result of results) {
    if (result.skipped) {
      attempts.push({ provider: result.provider, label: PROVIDER_LABEL[result.provider], status: "skipped", reason: result.skipped });
      continue;
    }
    if (result.error) {
      attempts.push({ provider: result.provider, label: PROVIDER_LABEL[result.provider], status: "unavailable", reason: result.error, ms: result.ms });
      continue;
    }
    const candidates = result.candidates || [];
    let bestForSource = null;
    for (const candidate of candidates) {
      candidate.match = matchConfidence(q, candidate);
      candidate.score = overallScore(candidate, q);
      if (!bestForSource || candidate.score > bestForSource.score) bestForSource = candidate;
      pool.push(candidate);
    }
    if (bestForSource) {
      attempts.push({
        provider: result.provider,
        label: PROVIDER_LABEL[result.provider],
        status: "found",
        sync: bestForSource.sync,
        match: bestForSource.match,
        score: bestForSource.score,
        ms: result.ms,
      });
    } else {
      attempts.push({ provider: result.provider, label: PROVIDER_LABEL[result.provider], status: "unavailable", reason: "No usable result", ms: result.ms });
    }
  }

  const pickBest = (candidates) => {
    let chosen = null;
    for (const candidate of candidates) {
      if (
        !chosen ||
        candidate.score > chosen.score ||
        (candidate.score === chosen.score && (PRIORITY[candidate.provider] || 99) < (PRIORITY[chosen.provider] || 99))
      ) {
        chosen = candidate;
      }
    }
    return chosen;
  };

  // A provider chosen by the listener wins whenever it has a credible match for the song;
  // otherwise (no result, skipped source, or a poor match) fall back to the normal ranking.
  const preferred = q.provider ? pool.filter((candidate) => candidate.provider === q.provider && candidate.match >= 28) : [];
  let best = pickBest(preferred) || pickBest(pool);

  // Reject an obviously wrong match if every source only found different songs.
  if (best && best.match < 28) best = null;

  if (best) {
    const attempt = attempts.find((item) => item.provider === best.provider);
    if (attempt) attempt.selected = true;
  }

  const publicLyrics = best
    ? {
        provider: best.provider,
        providerLabel: best.providerLabel,
        sync: best.sync,
        language: best.language,
        lines: best.lines,
        plain: best.plain,
        title: best.title,
        artist: best.artist,
        album: best.album,
        duration: timingDurationFor(best, pool),
        isrc: best.isrc,
        instrumental: best.instrumental,
        sourceUrl: best.sourceUrl,
        match: best.match,
        score: best.score,
      }
    : null;

  const value = { lyrics: publicLyrics, attempts, query: q };
  cache.set(key, { value, expires: Date.now() });
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  return value;
}

export { parseLrc, parsePlain, matchConfidence };
