/**
 * InnerTube + stream resolution for Side B.
 *
 * Search:  WEB_REMIX (songs filter)
 * Streams: VISIONOS 1.04 player response, with IOS 20.10.4 as fallback
 *          (audio formats 139/140 mp4, 249/250/251 webm/opus)
 * Account: TVHTML5 with the listener's OAuth token (profile, library playlists, watch history);
 *          public playlists stay anonymous on WEB_REMIX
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

/* ------------------------------------------------------------------ */
/* Signed-in account (OAuth access token supplied by the browser)      */
/* ------------------------------------------------------------------ */

// The browser obtains a Google OAuth access token with the `youtube` scope (Google Identity
// Services token flow, public client id, no client secret). InnerTube refuses the narrower
// `youtube.readonly` scope for account data with ACCESS_TOKEN_SCOPE_INSUFFICIENT, so the full
// scope is required even though Side B only makes read requests. The host forwards the token here
// as a Bearer token for the length of one request and it is never stored or logged server-side.
class AccountError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "AccountError";
    this.code = code;
  }
}

const ACCOUNT_TIMEOUT_MS = 15000;
const ACCOUNT_MAX_PAGES = 25;

function bearerToken(token) {
  return String(token || "").trim().replace(/^Bearer\s+/i, "");
}

function requireToken(token) {
  const clean = bearerToken(token);
  if (!clean) throw new AccountError("AUTH_REQUIRED", "Sign in with Google to continue.");
  return clean;
}

function webRemixContext() {
  const now = new Date();
  const stamp = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}${String(now.getUTCDate()).padStart(2, "0")}`;
  return {
    client: { clientName: "WEB_REMIX", clientVersion: `1.${stamp}.01.00`, hl: "en", gl: "US" },
    user: {},
  };
}

// YouTube Music's web, Android and iOS clients now answer 400 INVALID_ARGUMENT to OAuth tokens;
// only the TV client still accepts them, and only for the library, playlists and watch history.
const TV_CLIENT = { clientName: "TVHTML5", clientVersion: "7.20250101.00.00", hl: "en", gl: "US" };
const TV_USER_AGENT = "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version";
const SCOPE_REFUSED = /insufficient (authentication )?scopes|ACCESS_TOKEN_SCOPE_INSUFFICIENT|SCOPE_INSUFFICIENT/i;

/** Anonymous read of the public YouTube Music catalog. Never carries an OAuth token. */
async function musicPost(endpoint, body) {
  let response;
  try {
    response = await fetch(`${YT_MUSIC_API}/${endpoint}?prettyPrint=false`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://music.youtube.com",
        Referer: "https://music.youtube.com/",
      },
      body: JSON.stringify({ context: webRemixContext(), ...body }),
      signal: AbortSignal.timeout(ACCOUNT_TIMEOUT_MS),
    });
  } catch {
    throw new AccountError("ACCOUNT_UNAVAILABLE", "YouTube Music is not reachable right now.");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new AccountError("ACCOUNT_UNAVAILABLE", "YouTube Music did not answer right now.");
  }
  return response.json();
}

/**
 * Reads on behalf of the signed-in listener through the TV client, which is the only client that
 * accepts OAuth tokens.
 */
async function tvPost(endpoint, body, token, { playlist = false } = {}) {
  const clean = requireToken(token);
  let response;
  try {
    response = await fetch(`${YT_MUSIC_API}/${endpoint}?alt=json`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://music.youtube.com",
        Referer: "https://music.youtube.com/",
        "User-Agent": TV_USER_AGENT,
        "X-Goog-Request-Time": String(Math.floor(Date.now() / 1000)),
        Authorization: `Bearer ${clean}`,
      },
      body: JSON.stringify({ context: { client: TV_CLIENT, user: {} }, ...body }),
      signal: AbortSignal.timeout(ACCOUNT_TIMEOUT_MS),
    });
  } catch {
    throw new AccountError("ACCOUNT_UNAVAILABLE", "YouTube Music is not reachable right now.");
  }
  if (!response.ok) {
    const type = response.headers.get("content-type") || "";
    // Browsing a playlist id that doesn't exist comes back as 400 "invalid argument".
    if (playlist && response.status === 400 && type.includes("json")) {
      await response.body?.cancel().catch(() => {});
      throw new AccountError("PLAYLIST_UNAVAILABLE", "That playlist isn't available. It may be private or deleted.");
    }
    if (response.status === 404) {
      await response.body?.cancel().catch(() => {});
      throw new AccountError("PLAYLIST_UNAVAILABLE", "That playlist isn't available. It may be private or deleted.");
    }
    // A 403 JSON body means the token was refused: either it expired, or Google granted a
    // narrower scope than InnerTube requires (`youtube.readonly` is not enough). A 403 HTML page
    // is YouTube's datacenter "Sorry" page, which another egress can get around.
    if (response.status === 403 && type.includes("json")) {
      const raw = await response.text().catch(() => "");
      if (SCOPE_REFUSED.test(raw)) {
        throw new AccountError("SCOPE_MISSING", "Google didn't grant access to your YouTube account. Sign in again and allow access.");
      }
      throw new AccountError("AUTH_EXPIRED", "Your Google sign-in has expired. Sign in again to continue.");
    }
    await response.body?.cancel().catch(() => {});
    if (response.status === 401) {
      throw new AccountError("AUTH_EXPIRED", "Your Google sign-in has expired. Sign in again to continue.");
    }
    throw new AccountError("ACCOUNT_UNAVAILABLE", "YouTube Music did not answer right now.");
  }
  return response.json();
}

/*
 * Songs only
 *
 * YouTube Music labels every video with a musicVideoType. Songs (ATV), official music videos (OMV)
 * and the listener's own uploads belong to music; user uploads, Shorts, podcast episodes and
 * official-source pieces are videos. Public playlist rows carry the label inline; own playlists
 * read through the TV client do not, so those videos are looked up one at a time through the
 * anonymous "next" queue, which opens with the requested video. The browser asks for those
 * lookups in small batches (MUSIC_TYPE_BATCH) so one request never fans out to too many fetches.
 */
export const MUSIC_TYPE_BATCH = 40;
const MUSIC_TYPE_WORKERS = 6;
const MUSIC_TYPE_TTL = 6 * 60 * 60 * 1000;
const MUSIC_TYPE_CACHE_MAX = 4000;
const musicTypeCache = new Map();

function musicTypeOf(root) {
  return (
    collectByKey(root, "musicVideoType").find((value) => typeof value === "string" && value.startsWith("MUSIC_VIDEO_TYPE_")) || ""
  );
}

async function lookupMusicType(videoId) {
  const hit = musicTypeCache.get(videoId);
  if (hit && Date.now() - hit.at < MUSIC_TYPE_TTL) return hit.type;
  let json = null;
  for (let attempt = 0; attempt < 2 && !json; attempt += 1) {
    try {
      json = await musicPost("next", { videoId });
    } catch (error) {
      // One quick retry: a single refused lookup shouldn't fail the whole playlist.
      if (attempt === 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
  }
  const panel = collectByKey(json, "playlistPanelRenderer")[0];
  const entry = (panel?.contents || [])
    .map((item) => item?.playlistPanelVideoRenderer)
    .find((item) => item?.navigationEndpoint?.watchEndpoint?.videoId === videoId);
  // No matching queue entry means YouTube didn't say: report nothing rather than guess.
  const type = entry ? musicTypeOf(entry) : "";
  if (type) {
    if (musicTypeCache.size >= MUSIC_TYPE_CACHE_MAX) musicTypeCache.clear();
    musicTypeCache.set(videoId, { type, at: Date.now() });
  }
  return type;
}

/**
 * musicVideoType for each video of a small batch, keyed by video id. A video YouTube has no label
 * for is left out of the result. Network or upstream failures throw, so the caller can retry.
 */
export async function getMusicTypes(videoIds) {
  const ids = Array.from(new Set((Array.isArray(videoIds) ? videoIds : []).map((id) => String(id || "").trim()))).filter(
    (id) => /^[A-Za-z0-9_-]{11}$/.test(id),
  );
  const types = {};
  let cursor = 0;
  let failure = null;
  const worker = async () => {
    while (cursor < ids.length && !failure) {
      const id = ids[cursor];
      cursor += 1;
      try {
        const type = await lookupMusicType(id);
        if (type) types[id] = type;
      } catch (error) {
        failure = error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(MUSIC_TYPE_WORKERS, ids.length) }, worker));
  if (failure) throw failure;
  return types;
}

function collectByKey(root, key) {
  const found = [];
  (function walk(node) {
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    if (!node || typeof node !== "object") return;
    if (Object.prototype.hasOwnProperty.call(node, key)) found.push(node[key]);
    for (const value of Object.values(node)) walk(value);
  })(root);
  return found;
}

function runsText(value) {
  if (!value) return "";
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value.runs)) return value.runs.map((run) => run?.text || "").join("").trim();
  return String(value.simpleText || value.content || "").trim();
}

function largestThumbUrl(thumbnails) {
  if (!Array.isArray(thumbnails) || thumbnails.length === 0) return "";
  return thumbnails[thumbnails.length - 1]?.url || "";
}

function findContinuationToken(root) {
  for (const item of collectByKey(root, "continuationItemRenderer")) {
    const token = item?.continuationEndpoint?.continuationCommand?.token;
    if (typeof token === "string" && token) return token;
  }
  let legacy = "";
  (function walk(node) {
    if (legacy) return;
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    if (!node || typeof node !== "object") return;
    for (const [key, value] of Object.entries(node)) {
      if (key.startsWith("next") && key.endsWith("ContinuationData") && typeof value?.continuation === "string" && value.continuation) {
        legacy = value.continuation;
        return;
      }
    }
    for (const value of Object.values(node)) walk(value);
  })(root);
  return legacy;
}

/**
 * Parse one row of a public playlist (web client). Rows carry the title, artist, album and
 * duration in different column combinations depending on the list, so the fields are classified by
 * their links and text shape rather than by a fixed column index.
 */
function parsePlaylistRow(item) {
  if (!item || typeof item !== "object") return null;
  const columns = (item.flexColumns || []).map((column) => column?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || []);
  let titleIndex = columns.findIndex((runs) => runs.some((run) => run?.navigationEndpoint?.watchEndpoint?.videoId));
  if (titleIndex < 0) titleIndex = 0;
  const titleRuns = columns[titleIndex] || [];
  const title = titleRuns.map((run) => run?.text || "").join("").trim();
  const videoId =
    titleRuns.map((run) => run?.navigationEndpoint?.watchEndpoint?.videoId).find(Boolean) ||
    item.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ||
    item.playlistItemData?.videoId ||
    "";
  if (!title || !videoId) return null;

  const groups = [];
  for (let index = 0; index < columns.length; index += 1) {
    if (index === titleIndex) continue;
    let current = [];
    for (const run of columns[index]) {
      const text = run?.text || "";
      if (text.trim() === "•") {
        if (current.join("").trim()) groups.push(current.join("").trim());
        current = [];
      } else {
        current.push(text);
      }
    }
    if (current.join("").trim()) groups.push(current.join("").trim());
  }
  for (const column of item.fixedColumns || []) {
    const text = runsText(column?.musicResponsiveListItemFixedColumnRenderer?.text);
    if (text) groups.push(text);
  }
  const durationText = groups.find((group) => /^\d{1,2}(?::\d{2}){1,2}$/.test(group)) || "";
  const meta = groups.filter(
    (group) =>
      group !== durationText &&
      !/^(song|video|single|album|ep)$/i.test(group) &&
      !/\b(views?|plays?)$/i.test(group),
  );
  return {
    id: `yt:${videoId}`,
    videoId,
    title,
    artist: meta[0] || "Unknown artist",
    album: meta[1] || "",
    duration: parseDurationText(durationText),
    durationText,
    cover: compactThumbnail(videoId),
    source: "youtube",
    audioUrl: `/api/stream/${videoId}`,
  };
}

function normalizePlaylistId(value) {
  const raw = String(value || "").trim();
  const id = raw.startsWith("VL") ? raw.slice(2) : raw;
  return /^[A-Za-z0-9_-]{2,100}$/.test(id) ? id : "";
}

/*
 * TV-client tiles carry their thumbnail, duration badge and text lines in different renderers
 * from the web client: `header.tileHeaderRenderer` holds the thumbnails and overlays, and
 * `metadata.tileMetadataRenderer` holds the title and the lines (channel, views, age…).
 */
function readTvTile(tile) {
  const meta = tile?.metadata?.tileMetadataRenderer || {};
  const titleNode = meta.title || {};
  const texts = [];
  for (const line of meta.lines || []) {
    for (const item of line?.lineRenderer?.items || []) {
      const text = item?.lineItemRenderer?.text;
      if (!text) continue;
      // Icon items have no text; view counts and "N tracks" read better from the accessibility label.
      const value = String(text.accessibility?.accessibilityData?.label || "").trim() || runsText(text);
      if (value) texts.push(value);
    }
  }
  const header = tile?.header?.tileHeaderRenderer || {};
  let durationText = "";
  for (const overlay of header.thumbnailOverlays || []) {
    const text = runsText(overlay?.thumbnailOverlayTimeStatusRenderer?.text);
    if (/^\d{1,2}(?::\d{2}){1,2}$/.test(text)) {
      durationText = text;
      break;
    }
  }
  const command = tile?.onSelectCommand || {};
  // Long-form history entries and playlist rows use watchEndpoint; Shorts use reelWatchEndpoint.
  const videoId = command.watchEndpoint?.videoId || command.reelWatchEndpoint?.videoId || "";
  const browseId =
    titleNode.runs?.map((run) => run?.navigationEndpoint?.browseEndpoint?.browseId).find(Boolean) ||
    command.browseEndpoint?.browseId ||
    "";
  return {
    title: runsText(titleNode),
    texts,
    durationText,
    videoId,
    browseId,
    thumbnails: header.thumbnail?.thumbnails || [],
  };
}

function tvTrackFromTile(tile) {
  const info = readTvTile(tile);
  if (!info.title || !info.videoId) return null;
  const durationText = info.durationText;
  return {
    id: `yt:${info.videoId}`,
    videoId: info.videoId,
    title: info.title,
    artist: info.texts[0] || "Unknown artist",
    album: "",
    duration: parseDurationText(durationText),
    durationText,
    cover: compactThumbnail(info.videoId),
    source: "youtube",
    audioUrl: `/api/stream/${info.videoId}`,
  };
}

// Library browse ids: VLLM (liked music), VLSS (auto "Sounds") and VLRD… (radios) are not playlists.
const USER_PLAYLIST_BROWSE_ID = /^VL(?:PL|OLAK)/;

function tvPlaylistFromTile(tile) {
  const info = readTvTile(tile);
  if (!info.title || !USER_PLAYLIST_BROWSE_ID.test(info.browseId)) return null;
  const playlistId = normalizePlaylistId(info.browseId);
  if (!playlistId) return null;
  const countText = info.texts.find((text) => /^\d[\d,]*\s+(?:songs?|tracks?)$/i.test(text)) || "";
  const count = countText ? Number(countText.replace(/\D/g, "")) : 0;
  // Drop "Playlist", view counts and track counts so the subtitle is just the owner's name.
  const subtitle =
    info.texts.find((text) => !/^(playlist|album|single|ep)$/i.test(text) && !/\b(views?|songs?|tracks?)$/i.test(text)) || "";
  return {
    playlistId,
    title: info.title,
    count,
    subtitle,
    thumbnail: largestThumbUrl(info.thumbnails),
  };
}

/** The signed-in listener's name, handle and avatar from the account list. */
export async function getAccountProfile(token) {
  const json = await tvPost("account/accounts_list", {}, token);
  const items = collectByKey(json, "accountItem").filter((item) => item && !item.isDisabled);
  const account = items.find((item) => item.isSelected) || items[0] || null;
  if (!account) return { name: "", handle: "", photo: "" };
  return {
    name: runsText(account.accountName),
    handle: runsText(account.channelHandle),
    photo: largestThumbUrl(account.accountPhoto?.thumbnails),
  };
}

/** Playlists saved in the signed-in listener's YouTube Music library. */
export async function getAccountPlaylists(token, limit = 100) {
  const json = await tvPost("browse", { browseId: "FEmusic_liked_playlists" }, token);
  const results = [];
  const seen = new Set();
  const collect = (root) => {
    for (const tile of collectByKey(root, "tileRenderer")) {
      const parsed = tvPlaylistFromTile(tile);
      if (!parsed || seen.has(parsed.playlistId)) continue;
      seen.add(parsed.playlistId);
      results.push(parsed);
    }
  };
  const grid = collectByKey(json, "gridRenderer")[0] || json;
  collect(grid);
  const used = new Set();
  let next = findContinuationToken(grid) || findContinuationToken(json);
  for (let page = 0; next && !used.has(next) && page < ACCOUNT_MAX_PAGES && results.length < limit; page += 1) {
    used.add(next);
    const more = await tvPost("browse", { continuation: next }, token);
    const source = collectByKey(more, "gridContinuation")[0] || more;
    collect(source);
    next = findContinuationToken(source) || findContinuationToken(more);
  }
  return results.slice(0, limit);
}

/**
 * Public playlist read through the anonymous web client. Returns null when YouTube answers with
 * its empty stub (no header, no shelf, no rows), which is what a missing or private playlist gets.
 */
async function getPublicPlaylistTracks(id) {
  const first = await musicPost("browse", { browseId: `VL${id}` });
  const shelf = collectByKey(first, "musicPlaylistShelfRenderer")[0] || null;
  const header =
    collectByKey(first, "musicDetailHeaderRenderer")[0] ||
    collectByKey(first, "musicResponsiveHeaderRenderer")[0] ||
    collectByKey(first, "musicEditablePlaylistDetailHeaderRenderer")[0]?.header?.musicDetailHeaderRenderer ||
    null;
  const title = header ? runsText(header.title) : "";

  const tracks = [];
  const musicTypes = {};
  const seen = new Set();
  const addRows = (root) => {
    for (const item of collectResponsiveItems(root)) {
      const row = parsePlaylistRow(item);
      if (row && !seen.has(row.videoId)) {
        seen.add(row.videoId);
        tracks.push(row);
        const type = musicTypeOf(item);
        if (type) musicTypes[row.videoId] = type;
      }
    }
  };
  addRows(shelf || first);
  if (!header && !shelf && tracks.length === 0) return null;
  const used = new Set();
  let next = findContinuationToken(shelf || first);
  for (let page = 0; next && !used.has(next) && page < ACCOUNT_MAX_PAGES; page += 1) {
    used.add(next);
    const more = await musicPost("browse", { continuation: next });
    const source = collectByKey(more, "musicPlaylistShelfContinuation")[0] || more;
    addRows(source);
    next = findContinuationToken(source) || findContinuationToken(more);
  }
  return { playlistId: id, title, tracks, musicTypes };
}

/**
 * Playlist read through the TV client, which also reaches the listener's private playlists. TV
 * tiles carry no musicVideoType, so `musicTypes` stays empty and the browser looks the songs up.
 */
async function getTvPlaylistTracks(id, token) {
  const first = await tvPost("browse", { browseId: `VL${id}` }, token, { playlist: true });
  const twoColumn = collectByKey(first, "twoColumnRenderer")[0] || null;
  const title = runsText(twoColumn?.leftColumn?.entityMetadataRenderer?.title);
  const list = twoColumn?.rightColumn?.playlistVideoListRenderer || null;

  const tracks = [];
  const seen = new Set();
  const addTiles = (root) => {
    for (const tile of collectByKey(root, "tileRenderer")) {
      const row = tvTrackFromTile(tile);
      if (row && !seen.has(row.videoId)) {
        seen.add(row.videoId);
        tracks.push(row);
      }
    }
  };
  addTiles(list || first);
  const used = new Set();
  let next = findContinuationToken(list || first);
  for (let page = 0; next && !used.has(next) && page < ACCOUNT_MAX_PAGES; page += 1) {
    used.add(next);
    const more = await tvPost("browse", { continuation: next }, token);
    const source = collectByKey(more, "playlistVideoListContinuation")[0] || more;
    addTiles(source);
    next = findContinuationToken(source) || findContinuationToken(more);
  }
  return { playlistId: id, title, tracks, musicTypes: {} };
}

/**
 * Tracks of one playlist with each song's music label (`musicTypes`, keyed by video id) so the
 * caller can leave out videos. A public playlist is read anonymously in one go, which also labels
 * every row; a private, unlisted or deleted one answers anonymously with an empty stub, so with a
 * token the TV client reads the listener's own playlists instead. `VL` is YouTube Music's browse
 * id prefix for playlists.
 */
export async function getPlaylistTracks(playlistId, token = "") {
  const id = normalizePlaylistId(playlistId);
  if (!id) throw new AccountError("INVALID_PLAYLIST", "That playlist link is not valid.");
  const auth = bearerToken(token);
  try {
    const shared = await getPublicPlaylistTracks(id);
    if (shared) return shared;
  } catch (error) {
    if (!auth) throw error;
  }
  if (!auth) throw new AccountError("PLAYLIST_UNAVAILABLE", "That playlist isn't available. It may be private or deleted.");
  return getTvPlaylistTracks(id, token);
}

const ACCOUNT_HISTORY_PAGES = 3;

/**
 * The signed-in listener's watch history from their YouTube account (`FEhistory`, the same list
 * YouTube shows under History; it mixes Shorts and long-form videos, and info tiles such as
 * "Your watch history has been paused" are skipped because they carry no video). YouTube Music's
 * own music-only history is not readable with an OAuth token. Only reading is supported: YouTube
 * offers no public endpoint to write the watch history.
 */
export async function getAccountHistory(token, limit = 45) {
  const json = await tvPost("browse", { browseId: "FEhistory" }, token);
  const tracks = [];
  const seen = new Set();
  const collect = (root) => {
    for (const tile of collectByKey(root, "tileRenderer")) {
      const row = tvTrackFromTile(tile);
      if (row && !seen.has(row.videoId)) {
        seen.add(row.videoId);
        tracks.push(row);
      }
    }
  };
  const grid = collectByKey(json, "gridRenderer")[0] || json;
  collect(grid);
  const used = new Set();
  let next = findContinuationToken(grid) || findContinuationToken(json);
  for (let page = 0; next && !used.has(next) && page < ACCOUNT_HISTORY_PAGES && tracks.length < limit; page += 1) {
    used.add(next);
    const more = await tvPost("browse", { continuation: next }, token);
    const source = collectByKey(more, "gridContinuation")[0] || more;
    collect(source);
    next = findContinuationToken(source) || findContinuationToken(more);
  }
  return tracks.length > 0 ? [{ label: "Recently watched", tracks: tracks.slice(0, limit) }] : [];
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

export { PlaybackError, AccountError };
