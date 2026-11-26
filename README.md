# Music Site — AI-powered music generation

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
