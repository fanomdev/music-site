/**
 * Side B API — Cloudflare Worker.
 *
 * Same routes as the Express server in server/index.mjs, backed by the shared InnerTube and
 * lyrics modules. The static frontend is hosted on Vercel and reaches this Worker through a
 * same-origin rewrite (/api/*), so the browser only ever talks to one origin.
 *
 * Routes:
 *   GET  /api/health
 *   GET  /api/search?q=&limit=
 *   GET  /api/track/:videoId
 *   GET  /api/stream/:videoId?itag=      (Range requests passed through to googlevideo)
 *   GET  /api/cover/:videoId             (cached at the edge for 6 hours)
 *   GET  /api/lyrics?title=&artist=&album=&duration=&isrc=&videoId=&provider=
 */

import { PlaybackError, getTrack, openStream, searchSongs, setSessionCookie } from "../shared/innertube.mjs";
import { resolveLyrics } from "../shared/lyrics.mjs";

const VERSION = "2.0.0";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range, Content-Type, Accept",
  "Access-Control-Expose-Headers":
    "Content-Length, Content-Range, Accept-Ranges, X-SideB-Itag, X-SideB-Bitrate, X-SideB-Title",
  "Access-Control-Max-Age": "86400",
};

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
      ...headers,
    },
  });
}

function empty(status = 404, headers = {}) {
  return new Response(null, { status, headers: { ...CORS_HEADERS, ...headers } });
}

/* ------------------------------------------------------------------ */
/* Handlers                                                            */
/* ------------------------------------------------------------------ */

function handleHealth() {
  return json({
    ok: true,
    name: "Side B",
    version: VERSION,
    mode: "cloudflare",
    runtime: "cloudflare-workers",
    uptime: 0,
    time: new Date().toISOString(),
  });
}

async function handleCover(videoId, ctx) {
  if (!VIDEO_ID_RE.test(videoId)) return empty(400);

  const cache = caches.default;
  const cacheKey = new Request(`https://sideb-cover.internal/${videoId}`, { method: "GET" });
  const cached = await cache.match(cacheKey).catch(() => undefined);
  if (cached) {
    return new Response(cached.body, {
      status: 200,
      headers: {
        "Content-Type": cached.headers.get("content-type") || "image/jpeg",
        "Cache-Control": "public, max-age=21600",
        ...CORS_HEADERS,
      },
    });
  }

  try {
    let upstream = await fetch(`https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!upstream.ok) {
      upstream = await fetch(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, {
        signal: AbortSignal.timeout(8000),
      });
    }
    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      return empty(404);
    }
    const type = upstream.headers.get("content-type") || "image/jpeg";
    const body = await upstream.arrayBuffer();
    const response = new Response(body, {
      status: 200,
      headers: {
        "Content-Type": type,
        "Cache-Control": "public, max-age=21600",
        ...CORS_HEADERS,
      },
    });
    ctx.waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
    return response;
  } catch {
    return empty(502);
  }
}

async function handleSearch(url) {
  const query = String(url.searchParams.get("q") || "").trim();
  const limit = Math.min(30, Math.max(1, Number(url.searchParams.get("limit")) || 20));
  if (!query) return json({ query, results: [] });
  try {
    const results = await searchSongs(query, limit);
    return json({ query, results }, 200, { "Cache-Control": "public, max-age=60" });
  } catch (error) {
    return json(
      {
        error: "SEARCH_UNAVAILABLE",
        message: "YouTube Music search is not reachable right now. Your local library still works.",
        detail: error?.message || String(error),
      },
      502,
    );
  }
}

async function handleTrack(videoId) {
  try {
    const track = await getTrack(videoId);
    if (!track) return json({ error: "NOT_FOUND", message: "Track not found." }, 404);
    return json({ track });
  } catch (error) {
    return json(
      {
        error: error?.code || "TRACK_UNAVAILABLE",
        message: error?.message || "Could not load track information.",
      },
      error instanceof PlaybackError ? 400 : 502,
    );
  }
}

// Forward a single byte range as the browser sent it (including open-ended "bytes=N-").
// Multi-range and suffix requests are rare for audio; drop them and let upstream send the whole file.
function normalizeUpstreamRange(range) {
  if (typeof range !== "string") return undefined;
  const match = /^bytes=(\d+)-(\d*)$/.exec(range.trim());
  if (!match) return undefined;
  return `bytes=${match[1]}-${match[2]}`;
}

async function handleStream(videoId, url, request) {
  if (!VIDEO_ID_RE.test(videoId)) {
    return json({ error: "INVALID_VIDEO", message: "That video id is not valid." }, 400);
  }
  const range = normalizeUpstreamRange(request.headers.get("range") || undefined);
  const itag = url.searchParams.get("itag") ? Number(url.searchParams.get("itag")) : undefined;

  try {
    const { resolved, upstream } = await openStream(videoId, { itag, range });

    if (!upstream.ok && upstream.status !== 206) {
      await upstream.body?.cancel().catch(() => {});
      const code = upstream.status === 403 || upstream.status === 410 ? "STREAM_EXPIRED" : "STREAM_UNAVAILABLE";
      return json(
        {
          error: code,
          message:
            code === "STREAM_EXPIRED"
              ? "YouTube rejected the audio link. Try again or pick the next track."
              : "YouTube did not return audio for this track.",
          detail: `Upstream HTTP ${upstream.status}`,
        },
        502,
      );
    }

    const headers = {
      "Content-Type": resolved.mimeType || upstream.headers.get("content-type") || "audio/mp4",
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
      "X-SideB-Itag": String(resolved.itag),
      "X-SideB-Bitrate": String(resolved.bitrate || ""),
      ...CORS_HEADERS,
    };
    if (resolved.title) headers["X-SideB-Title"] = encodeURIComponent(resolved.title);
    const length = upstream.headers.get("content-length");
    const contentRange = upstream.headers.get("content-range");
    if (length) headers["Content-Length"] = length;
    if (contentRange) headers["Content-Range"] = contentRange;

    if (!upstream.body || request.method === "HEAD") {
      await upstream.body?.cancel().catch(() => {});
      return new Response(null, { status: upstream.status, headers });
    }

    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (error) {
    const throttled = error instanceof PlaybackError && error.code === "LOGIN_REQUIRED";
    const status = error instanceof PlaybackError ? (throttled ? 503 : 502) : 502;
    const message = throttled
      ? "YouTube is busy for this track right now. Pick another version or try the next song."
      : error instanceof PlaybackError
        ? error.message
        : "The stream could not be resolved right now.";
    return json(
      {
        error: throttled ? "STREAM_BUSY" : error?.code || "STREAM_UNAVAILABLE",
        message,
        detail: throttled ? "YouTube temporarily refused the stream." : error?.message || String(error),
      },
      status,
    );
  }
}

async function handleLyrics(url) {
  const videoId = String(url.searchParams.get("videoId") || "");
  const meta = {
    title: String(url.searchParams.get("title") || "").trim(),
    artist: String(url.searchParams.get("artist") || "").trim(),
    album: String(url.searchParams.get("album") || "").trim(),
    duration: Number(url.searchParams.get("duration")) || 0,
    isrc: String(url.searchParams.get("isrc") || "").trim(),
    videoId: VIDEO_ID_RE.test(videoId) ? videoId : "",
    provider: String(url.searchParams.get("provider") || "").trim(),
  };
  if (!meta.title) {
    return json({ error: "MISSING_TITLE", message: "A track title is required to look up lyrics." }, 400);
  }
  try {
    const result = await resolveLyrics(meta);
    return json(result);
  } catch (error) {
    return json(
      { error: "LYRICS_UNAVAILABLE", message: "Lyrics lookup failed.", detail: error?.message || String(error) },
      502,
    );
  }
}


/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */

export default {
  async fetch(request, env, ctx) {
    // Optional: a signed-in YouTube cookie (set with `wrangler secret put YT_COOKIE`) lets InnerTube
    // player calls pass YouTube's datacenter-IP bot check. Without it, resolution is anonymous.
    setSessionCookie(env?.YT_COOKIE || env?.COOKIE || "");
    const method = request.method.toUpperCase();
    if (method === "OPTIONS") return empty(204);

    const url = new URL(request.url);
    const segments = url.pathname.split("/").filter(Boolean);

    try {
      if (segments[0] !== "api") {
        return json({ error: "NOT_FOUND", message: "Side B API. See /api/health." }, 404);
      }

      if (method !== "GET" && method !== "HEAD") {
        return json({ error: "METHOD_NOT_ALLOWED", message: "Only GET and HEAD are supported." }, 405, {
          Allow: "GET, HEAD, OPTIONS",
        });
      }

      const [, route, param] = segments;

      if (route === "health" && !param) return handleHealth();
      if (route === "cover" && param && !segments[3]) return await handleCover(decodeURIComponent(param), ctx);
      if (route === "search" && !param) return await handleSearch(url);
      if (route === "track" && param && !segments[3]) return await handleTrack(decodeURIComponent(param));
      if (route === "stream" && param && !segments[3]) return await handleStream(decodeURIComponent(param), url, request);
      if (route === "lyrics" && !param) return await handleLyrics(url);

      return json({ error: "NOT_FOUND", message: "Unknown API route." }, 404);
    } catch (error) {
      return json(
        { error: "INTERNAL", message: "Unexpected API error.", detail: error?.message || String(error) },
        500,
      );
    }
  },
};
