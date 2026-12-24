import dns from "node:dns";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import {
  AccountError,
  MUSIC_TYPE_BATCH,
  PlaybackError,
  getAccountHistory,
  getAccountPlaylists,
  getAccountProfile,
  getMusicTypes,
  getPlaylistTracks,
  getTrack,
  openStream,
  searchSongs,
  setSessionCookie,
} from "../shared/innertube.mjs";
import { resolveLyrics } from "../shared/lyrics.mjs";

// googlevideo URLs are bound to the IP that requested them. Preferring IPv6 keeps InnerTube calls
// and audio fetches on the same address on dual-stack machines (v4 fallback still applies on
// v4-only hosts). Cloudflare Workers has no equivalent knob; the runtime handles egress itself.
try {
  dns.setDefaultResultOrder("ipv6first");
} catch {
  // Older runtimes ignore the hint; fetch falls back to its default ordering.
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const IS_PROD = process.env.NODE_ENV === "production";
const PORT = Number(process.env.PORT || (IS_PROD ? 4173 : 5173));
const HOST = process.env.HOST || "127.0.0.1";

// Optional signed-in YouTube cookie (YT_COOKIE env var) for hosts whose IP YouTube challenges.
setSessionCookie(process.env.YT_COOKIE || process.env.COOKIE || "");

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "64kb" }));

const server = http.createServer(app);

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    name: "Side B",
    version: "2.0.0",
    mode: IS_PROD ? "production" : "development",
    uptime: Math.round(process.uptime()),
    time: new Date().toISOString(),
  });
});

const coverCache = new Map();

app.get("/api/cover/:videoId", async (req, res) => {
  const videoId = String(req.params.videoId || "");
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    res.status(400).end();
    return;
  }
  const cached = coverCache.get(videoId);
  if (cached && Date.now() - cached.at < 6 * 60 * 60 * 1000) {
    res.setHeader("Content-Type", cached.type);
    res.setHeader("Cache-Control", "public, max-age=21600");
    res.end(cached.body);
    return;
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
      res.status(404).end();
      return;
    }
    const body = Buffer.from(await upstream.arrayBuffer());
    const type = upstream.headers.get("content-type") || "image/jpeg";
    coverCache.set(videoId, { body, type, at: Date.now() });
    if (coverCache.size > 200) coverCache.delete(coverCache.keys().next().value);
    res.setHeader("Content-Type", type);
    res.setHeader("Cache-Control", "public, max-age=21600");
    res.end(body);
  } catch {
    res.status(502).end();
  }
});

app.get("/api/search", async (req, res) => {
  const query = String(req.query.q || "").trim();
  const limit = Math.min(30, Math.max(1, Number(req.query.limit) || 20));
  if (!query) {
    res.json({ query, results: [] });
    return;
  }
  try {
    const results = await searchSongs(query, limit);
    res.json({ query, results });
  } catch (error) {
    console.error("[search]", error.message);
    res.status(502).json({
      error: "SEARCH_UNAVAILABLE",
      message: "YouTube Music search is not reachable right now. Your local library still works.",
      detail: error.message,
    });
  }
});

app.get("/api/track/:videoId", async (req, res) => {
  const { videoId } = req.params;
  try {
    const track = await getTrack(videoId);
    if (!track) {
      res.status(404).json({ error: "NOT_FOUND", message: "Track not found." });
      return;
    }
    res.json({ track });
  } catch (error) {
    res.status(error instanceof PlaybackError ? 400 : 502).json({
      error: error.code || "TRACK_UNAVAILABLE",
      message: error.message || "Could not load track information.",
    });
  }
});

// Forward a single byte range as the browser sent it (including open-ended "bytes=N-").
// Multi-range and suffix requests are rare for audio; drop them and let upstream send the whole file.
function normalizeUpstreamRange(range) {
  if (typeof range !== "string") return undefined;
  const match = /^bytes=(\d+)-(\d*)$/.exec(range.trim());
  if (!match) return undefined;
  return `bytes=${match[1]}-${match[2]}`;
}

app.get("/api/stream/:videoId", async (req, res) => {
  const videoId = String(req.params.videoId || "");
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    res.status(400).json({ error: "INVALID_VIDEO", message: "That video id is not valid." });
    return;
  }
  const range = normalizeUpstreamRange(req.headers.range);
  const itag = req.query.itag ? Number(req.query.itag) : undefined;

  try {
    const { resolved, upstream } = await openStream(videoId, { itag, range });

    if (!upstream.ok && upstream.status !== 206) {
      await upstream.body?.cancel().catch(() => {});
      const code = upstream.status === 403 || upstream.status === 410 ? "STREAM_EXPIRED" : "STREAM_UNAVAILABLE";
      res.status(502).json({
        error: code,
        message:
          code === "STREAM_EXPIRED"
            ? "YouTube rejected the audio link. Try again or pick the next track."
            : "YouTube did not return audio for this track.",
        detail: `Upstream HTTP ${upstream.status}`,
      });
      return;
    }

    res.status(upstream.status);
    res.setHeader("Content-Type", resolved.mimeType || upstream.headers.get("content-type") || "audio/mp4");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-SideB-Itag", String(resolved.itag));
    res.setHeader("X-SideB-Bitrate", String(resolved.bitrate || ""));
    if (resolved.title) res.setHeader("X-SideB-Title", encodeURIComponent(resolved.title));
    const length = upstream.headers.get("content-length");
    const contentRange = upstream.headers.get("content-range");
    if (length) res.setHeader("Content-Length", length);
    if (contentRange) res.setHeader("Content-Range", contentRange);

    if (!upstream.body || req.method === "HEAD") {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstream.body);
    nodeStream.on("error", (error) => {
      if (!res.headersSent) res.status(502).json({ error: "STREAM_INTERRUPTED", message: error.message });
      else res.destroy(error);
    });
    req.on("close", () => nodeStream.destroy());
    nodeStream.pipe(res);
  } catch (error) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const throttled = error instanceof PlaybackError && error.code === "LOGIN_REQUIRED";
    const status = error instanceof PlaybackError ? (throttled ? 503 : 502) : 502;
    const message = throttled
      ? "YouTube is busy for this track right now. Pick another version or try the next song."
      : error instanceof PlaybackError
        ? error.message
        : "The stream could not be resolved right now.";
    console.error("[stream]", videoId, error.code || "", error.message);
    res.status(status).json({
      error: throttled ? "STREAM_BUSY" : error.code || "STREAM_UNAVAILABLE",
      message,
      detail: throttled ? "YouTube temporarily refused the stream." : error.message,
    });
  }
});

app.get("/api/lyrics", async (req, res) => {
  const meta = {
    title: String(req.query.title || "").trim(),
    artist: String(req.query.artist || "").trim(),
    album: String(req.query.album || "").trim(),
    duration: Number(req.query.duration) || 0,
    isrc: String(req.query.isrc || "").trim(),
    videoId: /^[A-Za-z0-9_-]{11}$/.test(String(req.query.videoId || "")) ? String(req.query.videoId) : "",
    provider: String(req.query.provider || "").trim(),
  };
  if (!meta.title) {
    res.status(400).json({ error: "MISSING_TITLE", message: "A track title is required to look up lyrics." });
    return;
  }
  try {
    const result = await resolveLyrics(meta);
    res.setHeader("Cache-Control", "no-store");
    res.json(result);
  } catch (error) {
    console.error("[lyrics]", error.message);
    res.status(502).json({ error: "LYRICS_UNAVAILABLE", message: "Lyrics lookup failed.", detail: error.message });
  }
});

/* ------------------------------------------------------------------ */
/* Signed-in account (Google OAuth token from the browser)             */
/* ------------------------------------------------------------------ */

// The browser sends its access token as `Authorization: Bearer …`. It is relayed to YouTube Music
// for this request only — never stored, cached or logged.
function sendAccountError(res, error) {
  if (error instanceof AccountError) {
    const status =
      error.code === "AUTH_REQUIRED" || error.code === "AUTH_EXPIRED"
        ? 401
        : error.code === "SCOPE_MISSING"
          ? 403
          : error.code === "PLAYLIST_UNAVAILABLE"
            ? 404
            : error.code === "INVALID_PLAYLIST"
              ? 400
              : 502;
    res.status(status).json({ error: error.code, message: error.message });
    return;
  }
  res.status(502).json({ error: "ACCOUNT_UNAVAILABLE", message: "YouTube Music did not answer right now." });
}

function requireAuth(req, res) {
  const auth = String(req.headers.authorization || "");
  if (!auth.trim()) {
    res.status(401).json({ error: "AUTH_REQUIRED", message: "Sign in with Google to continue." });
    return "";
  }
  return auth;
}

app.get("/api/account/profile", async (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json({ profile: await getAccountProfile(auth) });
  } catch (error) {
    sendAccountError(res, error);
  }
});

app.get("/api/account/playlists", async (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json({ playlists: await getAccountPlaylists(auth) });
  } catch (error) {
    sendAccountError(res, error);
  }
});

app.get("/api/account/history", async (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json({ sections: await getAccountHistory(auth) });
  } catch (error) {
    sendAccountError(res, error);
  }
});

app.get("/api/playlist", async (req, res) => {
  const list = String(req.query.list || "").trim();
  if (!/^[A-Za-z0-9_-]{2,100}$/.test(list)) {
    res.status(400).json({ error: "INVALID_PLAYLIST", message: "That playlist link is not valid." });
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json({ playlist: await getPlaylistTracks(list, String(req.headers.authorization || "")) });
  } catch (error) {
    sendAccountError(res, error);
  }
});

// Anonymous: the music label (song / music video / other) of up to MUSIC_TYPE_BATCH videos, used
// to keep imported YouTube playlists to songs. The browser sends one small batch per call.
app.get("/api/video-types", async (req, res) => {
  const ids = String(req.query.ids || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (ids.length === 0 || ids.length > MUSIC_TYPE_BATCH || ids.some((id) => !/^[A-Za-z0-9_-]{11}$/.test(id))) {
    res.status(400).json({ error: "INVALID_REQUEST", message: "Ask for up to 40 video ids at a time." });
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json({ types: await getMusicTypes(ids) });
  } catch (error) {
    sendAccountError(res, error);
  }
});

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "NOT_FOUND", message: "Unknown API route." });
});

/* ------------------------------------------------------------------ */
/* Frontend (Vite middleware in dev, built files in production)        */
/* ------------------------------------------------------------------ */

if (IS_PROD) {
  const dist = path.join(ROOT, "dist");
  if (!fs.existsSync(path.join(dist, "index.html"))) {
    console.error("dist/ is missing. Run `npm run build` first.");
    process.exit(1);
  }
  app.use(express.static(dist, { index: false, maxAge: "1h" }));
  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    res.sendFile(path.join(dist, "index.html"));
  });
} else {
  const { createServer: createViteServer } = await import("vite");
  const vite = await createViteServer({
    root: ROOT,
    appType: "spa",
    server: {
      middlewareMode: true,
      hmr: { server },
    },
  });
  app.use(vite.middlewares);
}

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`Port ${PORT} is already in use. Stop the other process or run with PORT=5174 npm run dev.`);
  } else {
    console.error(error);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`\n  Side B · ${IS_PROD ? "production" : "development"}`);
  console.log(`  ➜  Local:   http://localhost:${PORT}/\n`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1200).unref();
  });
}
