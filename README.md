<p align="center">
  <img src="docs/banner.webp" alt="Side B 8.5.x banner — still in beta" width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Project-Audio-FF3D71?style=for-the-badge" alt="Category">
  <img src="https://img.shields.io/badge/Stack-ComfyUI-7C5CFF?style=for-the-badge" alt="Stack">
  <img src="https://img.shields.io/badge/Author-fanom-A855F7?style=for-the-badge" alt="Author">
</p>

<h1 align="center">Side B / Music Site</h1>
<p align="center"><strong>A liquid-glass music player for your own files and YouTube Music, plus a Freefield music app.</strong></p>

<p align="center">
  <a href="#side-b-player"><b>Player</b></a> ·
  <a href="#deploy"><b>Deploy</b></a> ·
  <a href="#use-cases"><b>Use cases</b></a> ·
  <a href="https://github.com/fanomdev/music-site"><b>Repository</b></a> ·
  <a href="https://github.com/fanomdev"><b>More by FANOM</b></a>
</p>

---

<p align="center">
  <img src="docs/logo.svg" alt="Side B / Music Site logo" width="72">
</p>

<h2 align="center" id="use-cases">Use cases</h2>

- **Generate a song** — Describe a style and the MiniMax Music 3 ComfyUI workflow composes a full track.
- **Add lyrics** — Optional lyrics are bound straight into the generation node for sung or spoken passages.
- **Control length and seed** — A 10–240 second slider and a seed input make results reproducible or freshly random.
- **Run it locally** — Requires Freefield plus ComfyUI with the open-weights models named in workflow.api.json.

---

## About

Side B is the same YouTube Music a million tabs already give you, re-cut as an object that moves. The interface is liquid glass — translucent, refractive, always in motion — built as a web app with GPU-driven effects, then wrapped as an Android app via Bubblewrap's Trusted Web Activity for a store-installable PWA. One codebase, two front doors, zero compromise on the feel of the glass.

An [AI](https://github.com/fanomdev)-powered music app built on the
[Freefield](https://github.com/fanomdev) stack — an open-source,
open-weights pipeline for generative media.

- `app.json` — registers the app: name, description and UI hints.
- `workflow.api.json` — the ComfyUI workflow behind it: prompt → open-weights
  models → composed audio, every model open weights, no permission slip.

Freefield is deliberately simple: every app is one folder, every model is
open weights, and everything runs locally. This folder is the music app,
extracted from the wider Freefield monorepo.

## Freefield Run

Requires [Freefield](https://github.com/fanomdev) + ComfyUI with the models
referenced in `workflow.api.json`. Drop this folder into Freefield's `apps/`
directory and it shows up as an available app.

---

<h2 id="side-b-player">Side B player</h2>

The same folder is also a complete, self-hostable music player:

- **Local library** — import your own audio files; they stay in your browser (IndexedDB), nothing is uploaded.
- **Online search and playback** — search YouTube Music and stream tracks through the API proxy. No account or API key is needed.
- **Synced lyrics** — word-by-word or line-by-line lyrics from six open sources (lrc.red, LRCLIB, LyricsPlus, Better Lyrics, Unison, SimpMusic), with a selectable lyrics provider and lyrics font (Settings). Re-timed automatically for slowed / sped-up uploads.
- **Downloadable songs** — save any online or local track to your device as an audio file (Download in the track's ⋯ menu or the Now playing header).
- **Liquid glass UI** — flow / player / lyrics / cover-flow styles, a glass dock and mini player, installable as a PWA (`public/sw.js`, `public/manifest.webmanifest`).

### Run locally

Requires Node.js 20 or newer.

```bash
npm install
npm run dev          # http://localhost:5173 — Express API + Vite dev server
```

Production build served by the local Node server:

```bash
npm run build        # tsc --noEmit && vite build → dist/
npm start            # http://localhost:4173 (set PORT to change)
```

### Layout

| Path | What it is |
| --- | --- |
| `src/` | React + TypeScript frontend (views, state store, liquid-glass styles) |
| `server/` | Local Express API + dev middleware (`/api/*`, static `dist/` in production) |
| `shared/` | InnerTube (YouTube Music) and lyrics resolvers — Web APIs only, shared by Node and Workers |
| `worker/` | Cloudflare Worker exposing the same `/api/*` routes for production, plus `egress.mjs` (Durable Object streaming fallback) |
| `public/` | PWA manifest, service worker, icons and logos |
| `dist/` | Production build output (generated, not committed) |
| `docs/`, `app.json`, `workflow.api.json` | Freefield app metadata and artwork |

<h2 id="deploy">Deploy</h2>

The hosted setup is split in two: static frontend on **Vercel**, API on **Cloudflare Workers**.

### 1. Backend — Cloudflare Worker

```bash
npx wrangler login               # or set CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID
npm run worker:deploy            # deploys worker/index.mjs as "sideb-api"
```

`wrangler.toml` sets `name = "sideb-api"`, `workers_dev = true` and one Durable Object binding
(`EGRESS` → class `Egress`, SQLite-backed, migration tag `v1-egress`). It is published at
`https://sideb-api.<your-workers-subdomain>.workers.dev`. No secrets are required. Routes:

| Route | Purpose |
| --- | --- |
| `GET /api/health` | Status and version |
| `GET /api/search?q=&limit=` | YouTube Music song search (InnerTube search with the public search page HTML as fallback) |
| `GET /api/track/:videoId` | Track metadata |
| `GET /api/stream/:videoId?itag=` | Audio proxy; forwards `Range` requests (206) to googlevideo |
| `GET /api/cover/:videoId` | Cover art, cached at the edge for 6 hours |
| `GET /api/lyrics?title=&artist=&album=&duration=&isrc=&videoId=&provider=` | Lyrics from the six providers (`provider` optionally prefers one: `lrc.red`, `lrclib`, `lyricsplus`, `betterlyrics`, `unison`, `simpmusic`) |

Local Worker development (no Cloudflare account needed):

```bash
npm run worker:dev               # http://127.0.0.1:8787
```

Every response carries `Access-Control-Allow-Origin: *` so the Worker also works when called
cross-origin directly.

### 2. Frontend — Vercel

`vercel.json` builds the Vite app (`npm run build` → `dist/`) and rewrites `/api/*` to the
deployed Worker, so the browser only ever talks to one origin. It also provides the SPA
fallback to `/index.html` and immutable caching for hashed assets.

Current production Worker URL (used in `vercel.json`):

```
https://sideb-api.fanomdev.workers.dev
```

If you deploy the Worker under a different name or workers.dev subdomain, update the
destination in `vercel.json` (or the Vercel project's Rewrite rules) to match.

Deploy with the Vercel CLI or by importing the repository into Vercel:

```bash
vercel --prod                    # first run links/creates the project
```

No environment variables are required. Vercel project settings, if entered manually:
framework **Vite**, build command `npm run build`, output directory `dist`.

### How streaming works

Audio URLs are resolved on demand through YouTube's InnerTube player endpoint (VISIONOS
client, falling back to IOS) and proxied with byte ranges preserved, so seeking works. When
googlevideo rejects a link (403/410 — expired URL or a visitor session limited to the first
~1 MiB), the API fetches a fresh visitor token and re-resolves, retrying up to twice. A
`LOGIN_REQUIRED` refusal fails fast instead of retrying. Nothing is stored server-side; the
API is a stateless proxy. Not affiliated with or endorsed by YouTube.

On the Worker, `/api/stream/:videoId` and `/api/track/:videoId` first try the Worker's own
egress. If YouTube refuses it, the Worker hands the request to a Durable Object pinned to a
region whose egress currently resolves cleanly (`weur`, `afr`, `me` — see `worker/egress.mjs`).
The object resolves the track and proxies the audio bytes back, because googlevideo URLs are
bound to the address that resolved them. A refused Worker egress is skipped for a few minutes
and the last working region is preferred; if every region is refused the API answers
`503 STREAM_BUSY`.

Search uses the same egress logic. InnerTube's search POST is refused from datacenter
addresses more aggressively than the player (Google's 403 "Sorry" page), so `searchSongsHtml`
in `shared/innertube.mjs` fetches the public `music.youtube.com/search` page instead and reads
the results from its embedded initial data — keeping the "Song" and "Video" rows and listing
songs first. The Worker tries that HTML search on its own egress first and falls back to the
pinned-region Durable Object (`/search` on the object), which uses the HTML path directly.
Locally, `searchSongs` uses InnerTube and drops to the HTML path automatically if it fails.
HTML results carry no album or duration; the player fills the duration in from the audio once
the track loads.

### Notes

- The local Node server (`npm run dev` / `npm start`) and the Worker share the same code in
  `shared/`; change it once and both pick it up.
- In `server/index.mjs` only, DNS prefers IPv6 on dual-stack machines so InnerTube calls and
  audio fetches leave from the same address (googlevideo URLs are IP-bound). Workers handles
  egress itself through the Worker address or the pinned Durable Object.
- **YouTube bot check on datacenter IPs** — YouTube periodically answers player calls from
  datacenter address ranges with `LOGIN_REQUIRED: Sign in to confirm you’re not a bot` and
  search calls with a 403 "Sorry" page, and the refusal can last hours and vary by address.
  The pinned-region Durable Object is the fallback for the Worker; tracks that resolve stay
  cached per isolate for about 30 minutes and search results for 5 minutes.
- **Optional signed-in cookie** — if playback from the Worker is blocked for you, set a
  YouTube cookie as a Worker secret (never committed):

  ```bash
  npx wrangler secret put YT_COOKIE     # paste the Cookie header value of a signed-in youtube.com session
  ```

  The Worker forwards `YT_COOKIE` to InnerTube player/visitor calls (`setSessionCookie` in
  `shared/innertube.mjs`). Locally, the same value can be exported as `YT_COOKIE` before
  `npm run dev`. Without it the API stays anonymous.
- Secrets are never required or committed. `.gitignore` excludes `.env*`, `.vercel/`,
  `.wrangler/` and `.dev.vars`.
