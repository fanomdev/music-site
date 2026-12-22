/**
 * InnerTube + stream resolution for Side B.
 *
 * Search:  WEB_REMIX (songs filter)
 * Streams: VISIONOS 1.04 player response, with IOS 20.10.4 as fallback
 *          (audio formats 139/140 mp4, 249/250/251 webm/opus)
 *
 * Nothing here needs an account or an API key. Audio URLs are short-lived, so they are resolved
 * on demand and proxied through the local server or the Cloudflare Worker (both keep Range
 * requests working). This module only uses Web APIs, so it runs in Node and in Workers alike.
 */

const YT_MUSIC_API = "https://music.youtube.com/youtubei/v1";
const YT_API = "https://www.youtube.com/youtubei/v1";
const WEB_REMIX_VERSION = "1.20241201.01.00";
const IOS_VERSION = "20.10.4";
const IOS_UA = `com.google.ios.youtube/${IOS_VERSION} (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)`;

// The IOS client still hands out audio URLs, but googlevideo now rejects most byte ranges on them.
// The VISIONOS client returns URLs that work for full, open-ended and partial range requests.
const VISIONOS_VERSION = "1.04";
const VISIONOS_UA =
  "com.google.visionos.youtube/1.04(RealityDevice17,1; U; CPU visionOS 26_6_0 like Mac OS X; US)";
const VISIONOS_CLIENT = {
  clientName: "VISIONOS",
  clientVersion: VISIONOS_VERSION,
  clientScreen: "WATCH",
  platform: "MOBILE",
  deviceMake: "Apple",
  deviceModel: "RealityDevice17,1",
  osName: "visionOS",
  osVersion: "26.6.0.23O770",
  hl: "en",
  gl: "US",
  utcOffsetMinutes: 0,
};
const CPN_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function randomToken(length) {
  let out = "";
  for (let i = 0; i < length; i++) out += CPN_ALPHABET[Math.floor(Math.random() * CPN_ALPHABET.length)];
  return out;
}

let visitorCache = { value: "", expires: 0 };

// Optional signed-in session cookie (only set by the host when the operator provides one, e.g. the
// YT_COOKIE secret on the Worker). It is sent along with InnerTube requests so player calls pass
// YouTube's datacenter-IP bot check. Empty by default: anonymous requests.
let sessionCookie = "";
export function setSessionCookie(cookie) {
  sessionCookie = typeof cookie === "string" ? cookie.trim() : "";
}

async function getVisitorData(force = false) {
  if (!force && visitorCache.value && Date.now() < visitorCache.expires) return visitorCache.value;
  const json = await postJson(
    `${YT_API}/visitor_id?prettyPrint=false`,
    {
      context: {
        client: VISIONOS_CLIENT,
        request: { internalExperimentFlags: [], useSsl: true },
        user: { lockedSafetyMode: false },
      },
    },
    { "User-Agent": VISIONOS_UA, "X-Goog-Api-Format-Version": "2", Origin: "https://www.youtube.com" },
    12000,
  );
  const visitorData = json?.responseContext?.visitorData || "";
  if (!visitorData) throw new Error("InnerTube returned no visitorData");
  visitorCache = { value: visitorData, expires: Date.now() + 30 * 60 * 1000 };
  return visitorData;
}
/** Drop the cached visitor token and fetch a fresh one (used when a stream URL gets rejected). */
export async function refreshVisitor() {
  visitorCache = { value: "", expires: 0 };
  try {
    await getVisitorData(true);
  } catch {
    // Keep going with whatever the next request can obtain.
  }
}

const SONGS_FILTER = "EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D";

const AUDIO_PREFERENCE = [251, 140, 250, 139, 249];

const AUDIO_MIME = {
  139: 'audio/mp4; codecs="mp4a.40.5"',
  140: 'audio/mp4; codecs="mp4a.40.2"',
  249: 'audio/webm; codecs="opus"',
  250: 'audio/webm; codecs="opus"',
  251: 'audio/webm; codecs="opus"',
};

class PlaybackError extends Error {
  constructor(code, message, detail = "") {
    super(message);
    this.name = "PlaybackError";
    this.code = code;
    this.detail = detail;
  }
}

const caches = {
  search: new Map(),
  player: new Map(),
};

function cacheGet(bucket, key) {
  const hit = caches[bucket].get(key);
  if (!hit) return null;
  if (Date.now() > hit.expires) {
    caches[bucket].delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(bucket, key, value, ttlMs) {
  caches[bucket].set(key, { value, expires: Date.now() + ttlMs });
  // Keep the process tiny; these caches only ever hold recent lookups.
  if (caches[bucket].size > 250) {
    const oldest = caches[bucket].keys().next().value;
    caches[bucket].delete(oldest);
  }
}

async function postJson(url, body, headers = {}, timeoutMs = 15000) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(sessionCookie ? { Cookie: sessionCookie } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`InnerTube HTTP ${response.status}`);
  }
  return response.json();
}

function parseDurationText(text) {
  if (!text) return 0;
  const parts = String(text).split(":").map(Number);
  if (parts.some((n) => Number.isNaN(n))) return 0;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

function compactThumbnail(videoId) {
  // Served through the local cover proxy so every image is same-origin: reliable loading,
  // canvas accent extraction and no third-party image requests from the browser.
  return `/api/cover/${encodeURIComponent(videoId)}`;
}

function collectResponsiveItems(root) {
  const items = [];
  (function walk(node) {
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    if (!node || typeof node !== "object") return;
    if (node.musicResponsiveListItemRenderer) items.push(node.musicResponsiveListItemRenderer);
    for (const value of Object.values(node)) walk(value);
  })(root);
  return items;
}

function parseResponsiveItem(item) {
  const columns = item.flexColumns || [];
  const titleRuns = columns[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
  const title = titleRuns.map((run) => run.text || "").join("").trim();
  const metaRuns = columns[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];

  const groups = [[]];
  for (const run of metaRuns) {
    if ((run.text || "").trim() === "•") groups.push([]);
    else groups[groups.length - 1].push(run.text || "");
  }
  const textGroups = groups.map((group) => group.join("").trim()).filter(Boolean);

  const videoId =
    item.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
      ?.playNavigationEndpoint?.watchEndpoint?.videoId ||
    titleRuns[0]?.navigationEndpoint?.watchEndpoint?.videoId ||
    "";
  if (!videoId || !title) return null;

  const last = textGroups[textGroups.length - 1] || "";
  const hasDuration = /^\d{1,2}(?::\d{2}){1,2}$/.test(last);
  const durationText = hasDuration ? last : "";
  const artist = textGroups[0] || "Unknown artist";
  const album = hasDuration && textGroups.length >= 3 ? textGroups[1] : "";

  return {
    id: `yt:${videoId}`,
    videoId,
    title,
    artist,
    album,
    duration: parseDurationText(durationText),
    durationText,
    cover: compactThumbnail(videoId),
    source: "youtube",
    audioUrl: `/api/stream/${videoId}`,
  };
}

/**
 * Search YouTube Music for songs. Uses the songs-only filter so every row has clean
 * title / artist / album / duration metadata. When InnerTube's search endpoint is refused
 * (datacenter egress gets Google's 403 "Sorry" page), falls back to the public YouTube Music
 * search page HTML, which carries the same result data in its embedded initial data.
 */
export async function searchSongs(query, limit = 20) {
  const q = String(query || "").trim().slice(0, 140);
  if (!q) return [];
  const key = `${q.toLowerCase()}|${limit}`;
  const cached = cacheGet("search", key);
  if (cached) return cached;

  const body = {
    query: q,
    params: decodeURIComponent(SONGS_FILTER),
    context: {
      client: {
        clientName: "WEB_REMIX",
        clientVersion: WEB_REMIX_VERSION,
        hl: "en",
        gl: "US",
      },
    },
  };

  let json = null;
  try {
    json = await postJson(
      `${YT_MUSIC_API}/search?prettyPrint=false`,
      body,
      { Origin: "https://music.youtube.com", Referer: "https://music.youtube.com/" },
      14000,
    );
  } catch {
    // InnerTube refused the search POST (e.g. a 403 "Sorry" page from a datacenter address);
    // the public search page HTML carries the same results.
    return searchSongsHtml(q, limit);
  }

  const seen = new Set();
  const results = [];
  for (const item of collectResponsiveItems(json)) {
    const parsed = parseResponsiveItem(item);
    if (!parsed || seen.has(parsed.videoId)) continue;
    seen.add(parsed.videoId);
    results.push(parsed);
    if (results.length >= limit) break;
  }

  cacheSet("search", key, results, 5 * 60 * 1000);
  return results;
}

const SEARCH_HTML_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** Decode the JS string literal escapes YouTube uses inside its inline scripts (\xNN, \uNNNN, \'). */
function decodeJsString(raw) {
  return raw.replace(/\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|.)/g, (_, esc) => {
    if (esc[0] === "x" || esc[0] === "u") return String.fromCharCode(parseInt(esc.slice(1), 16));
    if (esc === "n") return "\n";
    if (esc === "t") return "\t";
    if (esc === "r") return "\r";
    return esc;
  });
}

/** Pull the search page's embedded initial data object out of the HTML. */
function extractSearchInitialData(html) {
  const marker =
    /initialData\.push\(\{path: '([^']+)', params: JSON\.parse\('((?:\\.|[^'\\])*)'\), data: '((?:\\.|[^'\\])*)'\}\)/g;
  let match;
  while ((match = marker.exec(html))) {
    if (!match[1].includes("search")) continue;
    try {
      return JSON.parse(decodeJsString(match[3]));
    } catch {
      // Keep looking for another block.
    }
  }
  const legacy = /var ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/.exec(html);
  if (legacy) {
    try {
      return JSON.parse(legacy[1]);
    } catch {
      // Not parseable.
    }
  }
  return null;
}

/**
 * Parse one row of the public search page. Unlike the songs-filtered InnerTube search, the page
 * mixes songs, videos, artists, albums and playlists; only "Song" and "Video" rows are playable
 * tracks. Song rows are "Song • Artist"; video rows are "Video • Channel • views • duration".
 */
function parseHtmlSearchItem(item) {
  const columns = item.flexColumns || [];
  const titleRuns = columns[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
  const title = titleRuns.map((run) => run.text || "").join("").trim();
  const metaRuns = columns[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];

  const groups = [[]];
  for (const run of metaRuns) {
    if ((run.text || "").trim() === "•") groups.push([]);
    else groups[groups.length - 1].push(run.text || "");
  }
  const textGroups = groups.map((group) => group.join("").trim()).filter(Boolean);
  const kind = textGroups[0] || "";
  if (kind !== "Song" && kind !== "Video") return null;

  const videoId =
    item.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
      ?.playNavigationEndpoint?.watchEndpoint?.videoId ||
    titleRuns[0]?.navigationEndpoint?.watchEndpoint?.videoId ||
    "";
  if (!videoId || !title) return null;

  const last = textGroups[textGroups.length - 1] || "";
  const durationText = /^\d{1,2}(?::\d{2}){1,2}$/.test(last) ? last : "";
  const artist = textGroups[1] || "Unknown artist";

  return {
    kind,
    track: {
      id: `yt:${videoId}`,
      videoId,
      title,
      artist,
      album: "",
      duration: parseDurationText(durationText),
      durationText,
      cover: compactThumbnail(videoId),
      source: "youtube",
      audioUrl: `/api/stream/${videoId}`,
    },
  };
}

/**
 * Search the public YouTube Music search page (HTML). Used when InnerTube's search endpoint is
 * blocked from the current egress; takes the same cache slot as searchSongs.
 */
export async function searchSongsHtml(query, limit = 20) {
  const q = String(query || "").trim().slice(0, 140);
  if (!q) return [];
  const key = `${q.toLowerCase()}|${limit}`;
  const cached = cacheGet("search", key);
  if (cached) return cached;

  const response = await fetch(`https://music.youtube.com/search?q=${encodeURIComponent(q)}`, {
    headers: {
      "User-Agent": SEARCH_HTML_UA,
      "Accept-Language": "en-US,en;q=0.9",
      Accept: "text/html,application/xhtml+xml",
    },
    signal: AbortSignal.timeout(16000),
  });
  if (!response.ok) throw new Error(`YouTube Music search page HTTP ${response.status}`);
  const html = await response.text();
  const data = extractSearchInitialData(html);
  if (!data) throw new Error("YouTube Music search page carried no results");

  // Keep the page order (top result first) but list songs before videos.
  const songs = [];
  const videos = [];
  const seen = new Set();
  for (const item of collectResponsiveItems(data)) {
    const parsed = parseHtmlSearchItem(item);
    if (!parsed || seen.has(parsed.track.videoId)) continue;
    seen.add(parsed.track.videoId);
    (parsed.kind === "Song" ? songs : videos).push(parsed.track);
  }
  const results = [...songs, ...videos].slice(0, limit);
  if (results.length > 0) cacheSet("search", key, results, 5 * 60 * 1000);
  return results;
}

function withCpn(url, cpn) {
  if (!cpn || /[?&]cpn=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}cpn=${cpn}`;
}

function mapPlayerResponse(json, cpn = "", id = "") {
  const status = json.playabilityStatus || {};
  const details = json.videoDetails || {};
  const formats = [
    ...(json.streamingData?.adaptiveFormats || []),
    ...(json.streamingData?.formats || []),
  ];
  const audio = formats
    .filter((format) => {
      if (!String(format.mimeType || "").startsWith("audio/") || !format.url) return false;
      // Multilingual tracks list dubbed audio as non-default; keep the original mix only.
      return !(format.audioTrack && format.audioTrack.audioIsDefault === false);
    })
    .map((format) => ({
      itag: Number(format.itag),
      mimeType: format.mimeType || AUDIO_MIME[Number(format.itag)] || "audio/mp4",
      bitrate: Number(format.bitrate || 0),
      contentLength: Number(format.contentLength || 0),
      audioQuality: format.audioQuality || "",
      url: withCpn(format.url, cpn),
      expiresInSeconds: Number(format.url.match(/[?&]expire=(\d+)/)?.[1] || 0) - Math.floor(Date.now() / 1000) || 0,
    }))
    .sort((a, b) => b.bitrate - a.bitrate);

  const bestThumb = compactThumbnail(details.videoId || id);

  return {
    videoId: details.videoId || "",
    title: details.title || "",
    artist: details.author || "",
    lengthSeconds: Number(details.lengthSeconds || 0),
    cover: bestThumb,
    status: status.status || "UNKNOWN",
    statusReason: status.reason || "",
    audio,
  };
}

async function requestVisionOsPlayer(id) {
  const cpn = randomToken(16);
  const visitorData = await getVisitorData();
  const json = await postJson(
    `${YT_API}/player?prettyPrint=false&t=${randomToken(12)}&id=${id}`,
    {
      videoId: id,
      cpn,
      contentCheckOk: true,
      racyCheckOk: true,
      context: {
        client: { ...VISIONOS_CLIENT, visitorData },
        request: { internalExperimentFlags: [], useSsl: true },
        user: { lockedSafetyMode: false },
      },
    },
    { "User-Agent": VISIONOS_UA, "X-Goog-Api-Format-Version": "2", Origin: "https://www.youtube.com" },
    16000,
  );
  return mapPlayerResponse(json, cpn, id);
}

async function requestIosPlayer(id) {
  const json = await postJson(
    `${YT_API}/player?prettyPrint=false`,
    {
      videoId: id,
      context: {
        client: {
          clientName: "IOS",
          clientVersion: IOS_VERSION,
          deviceModel: "iPhone16,2",
          osName: "iPhone",
          osVersion: "18.3.2.22D82",
          hl: "en",
          gl: "US",
        },
      },
      contentCheckOk: true,
      racyCheckOk: true,
    },
    { "User-Agent": IOS_UA, Origin: "https://www.youtube.com" },
    16000,
  );
  return mapPlayerResponse(json, "", id);
}

/**
 * Fetch a player response, preferring the VISIONOS client and falling back to IOS.
 * Both return direct audio URLs without needing a PO token or signature deciphering.
 */
export async function getPlayer(videoId, { force = false } = {}) {
  const id = String(videoId || "").trim();
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) {
    throw new PlaybackError("INVALID_VIDEO", "That video id is not valid.");
  }
  if (!force) {
    const cached = cacheGet("player", id);
    if (cached) return cached;
  }

  let mapped = null;
  try {
    mapped = await requestVisionOsPlayer(id);
  } catch (error) {
    // A stale visitor token is the usual cause; refresh it once before giving up on VISIONOS.
    if (!force) {
      try {
        await getVisitorData(true);
        mapped = await requestVisionOsPlayer(id);
      } catch {
        mapped = null;
      }
    }
    if (!mapped) mapped = mapPlayerResponse({ playabilityStatus: { status: "ERROR", reason: error?.message || "" } });
  }

  if (mapped.status !== "OK" || mapped.audio.length === 0) {
    try {
      const fallback = await requestIosPlayer(id);
      if (fallback.status === "OK" && fallback.audio.length > 0) mapped = fallback;
      else if (!mapped.status || mapped.status === "ERROR") mapped = fallback;
    } catch {
      // Keep whatever the primary client reported.
    }
  }

  mapped.videoId = mapped.videoId || id;
  // Only cache real answers, so a transient failure is retried on the next request.
  if (mapped.status === "OK" && mapped.audio.length > 0) cacheSet("player", id, mapped, 30 * 60 * 1000);
  return mapped;
}

/**
 * Resolve the best browser-friendly audio stream for a video.
 * Preference: 251 (opus ~145k) → 140 (AAC 130k) → 250 → 139 → 249. The chosen format
 * falls down the list when a video only offers a subset.
 */
export async function resolveAudio(videoId, { itag, force = false } = {}) {
  let player = await getPlayer(videoId, { force });
  if (player.status !== "OK" || player.audio.length === 0) {
    // One refresh handles an expired cache without retrying a genuinely blocked video.
    if (!force) {
      player = await getPlayer(videoId, { force: true });
    }
  }
  if (player.status !== "OK" || player.audio.length === 0) {
    const code = player.status === "LOGIN_REQUIRED" ? "LOGIN_REQUIRED" : player.status === "ERROR" ? "UNAVAILABLE" : player.status;
    // YouTube's LOGIN_REQUIRED covers both genuine age/region gates and its datacenter bot check
    // ("Sign in to confirm you're not a bot"). Keep that wording out of user-facing messages.
    const message =
      player.status === "LOGIN_REQUIRED"
        ? "YouTube is busy for this track right now."
        : player.statusReason || "This track cannot be streamed right now.";
    throw new PlaybackError(code, message, player.status);
  }

  let chosen = null;
  if (itag) {
    chosen = player.audio.find((format) => format.itag === Number(itag)) || null;
  }
  if (!chosen) {
    for (const preferred of AUDIO_PREFERENCE) {
      chosen = player.audio.find((format) => format.itag === preferred);
      if (chosen) break;
    }
  }
  chosen = chosen || player.audio[0];

  return {
    url: chosen.url,
    itag: chosen.itag,
    mimeType: chosen.mimeType,
    bitrate: chosen.bitrate,
    contentLength: chosen.contentLength,
    audioQuality: chosen.audioQuality,
    title: player.title,
    artist: player.artist,
    lengthSeconds: player.lengthSeconds,
    cover: player.cover,
    expiresInSeconds: chosen.expiresInSeconds,
  };
}

/** Public metadata for a single video (used by direct links and playback errors). */
export async function getTrack(videoId) {
  const player = await getPlayer(videoId).catch(() => null);
  if (!player) return null;
  return {
    id: `yt:${videoId}`,
    videoId,
    title: player.title,
    artist: player.artist,
    album: "",
    duration: player.lengthSeconds,
    cover: player.cover,
    source: "youtube",
    audioUrl: `/api/stream/${videoId}`,
    playable: player.status === "OK",
    status: player.status,
  };
}

/** User-Agent that matches the InnerTube client a googlevideo URL was minted for. */
function userAgentForUrl(url) {
  let client = "";
  try {
    client = new URL(url).searchParams.get("c") || "";
  } catch {
    client = "";
  }
  if (client === "IOS") return IOS_UA;
  if (client === "VISIONOS") return VISIONOS_UA;
  return IOS_UA;
}

/**
 * Resolve an audio stream and open the upstream request for the audio proxy.
 *
 * Retries up to three times before giving up:
 *  - googlevideo answered 403/410: the URL expired early, or the visitor session only allows the
 *    first ~1 MiB of the file;
 *  - the player call failed or got a throttle/bot challenge (LOGIN_REQUIRED, UNAVAILABLE).
 * Both are cleared by dropping the visitor token, fetching a fresh one and forcing a new player response.
 */
export async function openStream(videoId, { itag, range } = {}) {
  let lastError = null;
  const attempts = 4;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt > 0) {
      await refreshVisitor();
      await new Promise((resolve) => setTimeout(resolve, 350 * attempt + Math.floor(Math.random() * 200)));
    }
    try {
      const resolved = await resolveAudio(videoId, { itag, force: attempt > 0 });
      const upstream = await fetchUpstreamAudio(resolved.url, range);
      if (upstream.status !== 403 && upstream.status !== 410) return { resolved, upstream };
      await upstream.body?.cancel().catch(() => {});
      if (attempt === attempts - 1) return { resolved, upstream };
    } catch (error) {
      if (!(error instanceof PlaybackError) || error.code === "INVALID_VIDEO") throw error;
      // A bot challenge from this egress will not clear in a second: fail fast so the caller can
      // switch to another egress (the Worker's Durable Object fallback) instead of burning retries.
      if (error.code === "LOGIN_REQUIRED") throw error;
      lastError = error;
      if (attempt === attempts - 1) throw error;
    }
  }
  throw lastError || new PlaybackError("STREAM_UNAVAILABLE", "The stream could not be resolved right now.");
}

/** Raw upstream request for the audio proxy. Supports byte ranges. */
export async function fetchUpstreamAudio(url, range) {
  const headers = { "User-Agent": userAgentForUrl(url) };
  if (range) headers.Range = range;
  // Time out only the wait for response headers. The body is streamed through to the client and
  // may legitimately take longer than this, so the signal must not abort an in-flight stream.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    return await fetch(url, { headers, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export { PlaybackError };
