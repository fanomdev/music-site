<p align="center">
  <img src="docs/banner.svg" alt="Side B / Music Site banner" width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Project-Audio-FF3D71?style=for-the-badge" alt="Category">
  <img src="https://img.shields.io/badge/Stack-ComfyUI-7C5CFF?style=for-the-badge" alt="Stack">
  <img src="https://img.shields.io/badge/Author-fanom-A855F7?style=for-the-badge" alt="Author">
</p>

<h1 align="center">Side B / Music Site</h1>
<p align="center"><strong>A Freefield music app: a full song from a style description and optional lyrics.</strong></p>

<p align="center">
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

## Run

Requires [Freefield](https://github.com/fanomdev) + ComfyUI with the models
referenced in `workflow.api.json`. Drop this folder into Freefield's `apps/`
directory and it shows up as an available app.
