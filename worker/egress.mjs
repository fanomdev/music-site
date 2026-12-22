/**
 * Egress Durable Object for the Cloudflare Worker.
 *
 * YouTube answers its player endpoint with "Sign in to confirm you're not a bot" (LOGIN_REQUIRED)
 * for many datacenter address ranges, including the Worker's own egress in some locations. The
 * googlevideo URLs it hands out are also bound to the address that resolved them (a fetch from a
 * different address gets 403). A Durable Object created with a `locationHint` runs in that region
 * and makes its outbound requests from there, so it both resolves the track and proxies the audio
 * bytes back through the Worker's `/api/stream/:videoId` route.
 *
 * The Worker tries its own egress first and calls one of these objects (see EGRESS_HINTS in
 * worker/index.mjs) when YouTube refuses it.
 *
 * Routes on the object (called by the Worker, not public):
 *   /stream?id=&range=&itag=   resolve + proxy audio bytes
 *   /track?id=                 track metadata
 *   /search?q=&limit=          HTML search (InnerTube's search POST is refused from datacenter IPs)
 */

import { DurableObject } from "cloudflare:workers";
import { PlaybackError, getTrack, openStream, searchSongsHtml, setSessionCookie } from "../shared/innertube.mjs";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function streamErrorResponse(error) {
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

export class Egress extends DurableObject {
  async fetch(request) {
    setSessionCookie(this.env?.YT_COOKIE || this.env?.COOKIE || "");
    const url = new URL(request.url);

    if (url.pathname === "/search") {
      const query = String(url.searchParams.get("q") || "").trim();
      const limit = Math.min(30, Math.max(1, Number(url.searchParams.get("limit")) || 20));
      // InnerTube's search endpoint is refused from datacenter egress (403), while the public
      // YouTube Music search page still renders; parse results from its embedded initial data.
      try {
        const results = await searchSongsHtml(query, limit);
        if (results.length > 0) return json({ results });
        return json({ error: "SEARCH_UNAVAILABLE", detail: "Search page returned no songs." }, 502);
      } catch (error) {
        return json({ error: "SEARCH_UNAVAILABLE", detail: error?.message || String(error) }, 502);
      }
    }

    if (url.pathname === "/track") {
      const track = await getTrack(String(url.searchParams.get("id") || "").trim()).catch(() => null);
      return track ? json({ track }) : json({ error: "NOT_FOUND", message: "Track not found." }, 404);
    }

    if (url.pathname !== "/stream") return json({ error: "NOT_FOUND" }, 404);

    const videoId = String(url.searchParams.get("id") || "").trim();
    const range = url.searchParams.get("range") || undefined;
    const itagParam = url.searchParams.get("itag");
    const itag = itagParam ? Number(itagParam) : undefined;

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
      return streamErrorResponse(error);
    }
  }
}
