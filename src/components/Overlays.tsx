import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  FileAudio,
  FolderPlus,
  Info,
  Keyboard,
  ListMusic,
  Music4,
  Plus,
  Server,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { LYRICS_PROVIDERS, type LyricsFont } from "../types";
import { store, useStore } from "../state/store";
import { cx, formatTime, pluralize } from "../lib/format";
import { Cover } from "./Cover";

const LYRIC_FONTS: Array<{ value: LyricsFont; label: string; hint: string }> = [
  { value: "sans", label: "Default", hint: "Manrope — matches the app" },
  { value: "display", label: "Serif", hint: "Instrument Serif — editorial" },
  { value: "mono", label: "Mono", hint: "Sora — even, technical" },
];

/* ------------------------------ shell ------------------------------ */

interface OverlayProps {
  open: boolean;
  onClose: () => void;
  title: string;
  eyebrow?: string;
  children: ReactNode;
  size?: "md" | "lg" | "drawer";
  className?: string;
}

function Overlay({ open, onClose, title, eyebrow, children, size = "md", className }: OverlayProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    // Move focus into the dialog for keyboard users.
    window.setTimeout(() => {
      const target = panelRef.current?.querySelector<HTMLElement>("[data-autofocus], input, button:not(.overlay-close)");
      target?.focus({ preventScroll: true });
    }, 30);
    return () => previous?.focus?.({ preventScroll: true });
  }, [open]);

  if (!open) return null;
  return (
    <div className="overlay-root" role="presentation">
      <div className="overlay-scrim" onPointerDown={onClose} aria-hidden="true" />
      <div ref={panelRef} className={cx("overlay-panel", `overlay-${size}`, className)} role="dialog" aria-modal="true" aria-label={title}>
        <header className="overlay-head">
          <div>
            {eyebrow && <span className="eyebrow">{eyebrow}</span>}
            <h2 className="overlay-title">{title}</h2>
          </div>
          <button type="button" className="icon-btn overlay-close" onClick={onClose} aria-label="Close dialog">
            <X size={18} />
          </button>
        </header>
        <div className="overlay-body">{children}</div>
      </div>
    </div>
  );
}

/* ------------------------------ queue drawer ------------------------------ */

function QueuePanel() {
  const open = useStore((state) => state.overlays.queue);
  const queue = useStore((state) => state.queue);
  const queueIndex = useStore((state) => state.queueIndex);
  const currentId = useStore((state) => state.current?.id);
  const playing = useStore((state) => state.playing);

  const remaining = Math.max(0, queue.length - queueIndex - 1);
  const remainingSeconds = queue.slice(queueIndex + 1).reduce((sum, track) => sum + (track.duration || 0), 0);

  return (
    <Overlay open={open} onClose={() => store.setOverlay("queue", false)} title="Queue" eyebrow="Up next" size="drawer" className="queue-panel">
      {queue.length === 0 ? (
        <div className="empty-state compact">
          <ListMusic size={28} />
          <h3>The queue is empty.</h3>
          <p>Play something from Home, Search or your Library — or use “Add to queue” on any track.</p>
        </div>
      ) : (
        <>
          <div className="queue-summary">
            <span>
              {remaining > 0 ? `${pluralize(remaining, "song")} after this` : "Nothing after this song"}
              {remainingSeconds > 0 && <> · {formatTime(remainingSeconds, remainingSeconds >= 3600)}</>}
            </span>
            {queue.length > 1 && (
              <button type="button" className="glass-chip glass-chip-sm" onClick={() => store.clearQueue()}>
                <Trash2 size={13} /> Clear
              </button>
            )}
          </div>

          <div className="queue-list" role="list" aria-label="Playback queue">
            {queue.map((track, index) => {
              const isCurrent = track.id === currentId || index === queueIndex;
              return (
                <div key={`${track.id}-${index}`} className={cx("queue-item", isCurrent && "is-current", index < queueIndex && "is-past")} role="listitem">
                  <button
                    type="button"
                    className="queue-item-main"
                    onClick={() => store.jumpTo(index)}
                    aria-label={`Play ${track.title} by ${track.artist}`}
                    aria-current={isCurrent ? "true" : undefined}
                  >
                    <span className="queue-item-lead">{isCurrent ? <span className={cx("eq", playing && "is-animating", !playing && "is-paused")}><i /><i /><i /></span> : <span className="queue-item-index">{index + 1}</span>}</span>
                    <Cover track={track} className="queue-item-cover" />
                    <span className="queue-item-text">
                      <span className="queue-item-title">{track.title}</span>
                      <span className="queue-item-sub">{track.artist}</span>
                    </span>
                    <span className="queue-item-time">{track.duration > 0 ? formatTime(track.duration) : ""}</span>
                  </button>
                  <div className="queue-item-actions">
                    <button type="button" className="icon-btn icon-btn-xs" onClick={() => store.moveInQueue(index, index - 1)} disabled={index === 0} aria-label={`Move ${track.title} up`}>
                      <ArrowUp size={14} />
                    </button>
                    <button type="button" className="icon-btn icon-btn-xs" onClick={() => store.moveInQueue(index, index + 1)} disabled={index === queue.length - 1} aria-label={`Move ${track.title} down`}>
                      <ArrowDown size={14} />
                    </button>
                    <button type="button" className="icon-btn icon-btn-xs" onClick={() => store.removeFromQueue(index)} aria-label={`Remove ${track.title} from queue`}>
                      <X size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </Overlay>
  );
}

/* ------------------------------ import dialog ------------------------------ */

function ImportDialog() {
  const open = useStore((state) => state.overlays.import);
  const localCount = useStore((state) => state.localTracks.length);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<{ imported: number; failed: number } | null>(null);

  useEffect(() => {
    if (open) {
      setResult(null);
      setBusy(false);
      setDragging(false);
    }
  }, [open]);

  const handleFiles = async (files: File[]) => {
    if (files.length === 0 || busy) return;
    setBusy(true);
    setResult(null);
    try {
      const outcome = await store.importFiles(files);
      setResult(outcome);
      if (outcome.failed === 0) window.setTimeout(() => store.setOverlay("import", false), 900);
    } finally {
      setBusy(false);
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    void handleFiles(Array.from(event.dataTransfer.files || []));
  };

  return (
    <Overlay open={open} onClose={() => store.setOverlay("import", false)} title="Import local files" eyebrow="Your files, your browser">
      <div
        className={cx("dropzone", dragging && "is-dragging", busy && "is-busy")}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <span className="dropzone-icon" aria-hidden="true">
          {busy ? <span className="spinner" /> : <Upload size={26} />}
        </span>
        <strong>{busy ? "Reading tags and artwork…" : dragging ? "Drop to import" : "Drop audio files here"}</strong>
        <p>or choose them from your device. You can pick several files at once, plus matching .lrc lyric files.</p>
        <button type="button" className="btn-primary" disabled={busy} onClick={() => inputRef.current?.click()}>
          <FolderPlus size={17} /> {busy ? "Importing…" : "Choose files"}
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          accept=".mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.flac,.webm,audio/*,.lrc"
          onChange={(event) => {
            const files = Array.from(event.target.files || []);
            event.target.value = "";
            void handleFiles(files);
          }}
        />
      </div>

      {result && (
        <div className={cx("import-result", result.failed > 0 && "has-errors")} role="status">
          {result.imported > 0 && (
            <span>
              <CheckCircle2 size={15} /> Imported {pluralize(result.imported, "file")}.
            </span>
          )}
          {result.failed > 0 && (
            <span>
              <AlertCircle size={15} /> {pluralize(result.failed, "file")} couldn't be imported.
            </span>
          )}
        </div>
      )}

      <ul className="import-notes">
        <li>
          <FileAudio size={15} /> <span>MP3, M4A/AAC, WAV, FLAC, OGG, Opus and WebM play natively in Chrome, Edge, Firefox and Safari (codec support varies by browser).</span>
        </li>
        <li>
          <Music4 size={15} /> <span>Name a lyric file the same as its song (for example <code>Velvet Orbit.lrc</code> next to <code>Velvet Orbit.mp3</code>) to get synced lyrics. Embedded title, artist, album, cover art and USLT lyrics are read automatically.</span>
        </li>
        <li>
          <Info size={15} /> <span>Files stay in this browser's IndexedDB — nothing is uploaded. Side B is currently holding {pluralize(localCount, "local file")}.</span>
        </li>
      </ul>
    </Overlay>
  );
}

/* ------------------------------ new playlist ------------------------------ */

function NewPlaylistDialog() {
  const open = useStore((state) => state.overlays.newPlaylist);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");

  useEffect(() => {
    if (open) {
      setName("");
      setDescription("");
    }
  }, [open]);

  const submit = () => {
    if (!name.trim()) return;
    const playlist = store.createPlaylist(name, description);
    store.setOverlay("newPlaylist", false);
    store.toast(`Created "${playlist.name}"`, "success");
    store.openPlaylist(playlist.id);
  };

  return (
    <Overlay open={open} onClose={() => store.setOverlay("newPlaylist", false)} title="New playlist" eyebrow="Library">
      <form
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className="field">
          <span>Name</span>
          <input
            data-autofocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Late night drive"
            maxLength={60}
            required
          />
        </label>
        <label className="field">
          <span>
            Description <em>optional</em>
          </span>
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What's this one for?"
            rows={2}
            maxLength={160}
          />
        </label>
        <div className="form-actions">
          <button type="button" className="glass-chip glass-chip-lg" onClick={() => store.setOverlay("newPlaylist", false)}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={!name.trim()}>
            <Plus size={17} /> Create playlist
          </button>
        </div>
      </form>
    </Overlay>
  );
}

/* ------------------------------ playlist picker ------------------------------ */

function PlaylistPickerDialog() {
  const trackId = useStore((state) => state.playlistPicker.trackId);
  const playlists = useStore((state) => state.playlists);
  const track = trackId ? store.track(trackId) : undefined;

  return (
    <Overlay open={Boolean(trackId)} onClose={() => store.closePlaylistPicker()} title="Add to playlist" eyebrow={track ? track.title : undefined}>
      {track && (
        <p className="picker-track">
          <Cover track={track} className="picker-cover" />
          <span>
            <b>{track.title}</b>
            <em>{track.artist}</em>
          </span>
        </p>
      )}
      <div className="picker-list" role="list">
        {playlists.map((playlist) => {
          const has = track ? playlist.trackIds.includes(track.id) : false;
          return (
            <button
              key={playlist.id}
              type="button"
              role="listitem"
              className={cx("picker-item", has && "is-added")}
              onClick={() => {
                if (!track) return;
                if (has) {
                  store.toast(`Already in "${playlist.name}"`);
                } else {
                  store.addToPlaylist(playlist.id, track);
                }
                store.closePlaylistPicker();
              }}
            >
              <span className="picker-dot" style={{ background: playlist.accent }} aria-hidden="true" />
              <span className="picker-text">
                <b>{playlist.name}</b>
                <em>{pluralize(playlist.trackIds.length, "song")}</em>
              </span>
              {has ? <Check size={16} className="picker-check" /> : <Plus size={16} />}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className="picker-new"
        onClick={() => {
          store.closePlaylistPicker();
          store.setOverlay("newPlaylist", true);
        }}
      >
        <Plus size={16} /> Create a new playlist
      </button>
    </Overlay>
  );
}

/* ------------------------------ settings ------------------------------ */

const SHORTCUTS: Array<[string, string]> = [
  ["Space", "Play / pause"],
  ["Alt + ← / →", "Previous / next track"],
  ["M", "Mute / unmute"],
  ["Esc", "Close panel or dialog"],
];

function SettingsPanel() {
  const open = useStore((state) => state.overlays.settings);
  const [health, setHealth] = useState<{ mode: string; version: string; uptime: number } | null>(null);
  const [offline, setOffline] = useState(false);
  const localCount = useStore((state) => state.localTracks.length);
  const lyricsFont = useStore((state) => state.lyricsFont);
  const lyricsProvider = useStore((state) => state.lyricsProvider);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setOffline(false);
    fetch("/api/health")
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("unhealthy"))))
      .then((data: { mode: string; version: string; uptime: number }) => {
        if (alive) setHealth(data);
      })
      .catch(() => {
        if (alive) setOffline(true);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  return (
    <Overlay open={open} onClose={() => store.setOverlay("settings", false)} title="Settings" eyebrow="Side B" size="lg">
      <div className="about-card">
        <img src="/logo-mark.svg" alt="" className="about-logo" />
        <div>
          <b>Side B</b>
          <p>Music in liquid glass. A local-first player for your own files and YouTube Music streams, with synced lyrics from six open sources.</p>
        </div>
        <span className={cx("pill", health && "pill-ok", offline && "pill-bad")}>
          <Server size={12} />
          {health ? `Server ${health.version} · ${health.mode}` : offline ? "Server unreachable" : "Checking…"}
        </span>
      </div>

      <section className="about-section">
        <h3>Lyrics font</h3>
        <p>Choose the typeface for lyrics in the player and the side pane.</p>
        <div className="font-options" role="radiogroup" aria-label="Lyrics font">
          {LYRIC_FONTS.map((font) => {
            const active = lyricsFont === font.value;
            return (
              <button
                key={font.value}
                type="button"
                role="radio"
                aria-checked={active}
                className={cx("font-option", active && "is-active")}
                onClick={() => store.setLyricsFont(font.value)}
              >
                <span className={cx("font-sample", `font-sample-${font.value}`)} aria-hidden="true">
                  Aa
                </span>
                <span className="font-option-text">
                  <b>{font.label}</b>
                  <em>{font.hint}</em>
                </span>
                <span className="font-option-check" aria-hidden="true">
                  {active && <Check size={14} />}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="about-section">
        <h3>Lyrics provider</h3>
        <p>
          Pick which source Side B asks first. <b>Auto</b> ranks all six; a chosen provider is used whenever it has a matching song, and Side B falls back to the
          best match otherwise. Local .lrc / embedded lyrics still win.
        </p>
        <div className="font-options" role="radiogroup" aria-label="Lyrics provider">
          {LYRICS_PROVIDERS.map((provider) => {
            const active = lyricsProvider === provider.value;
            return (
              <button
                key={provider.value}
                type="button"
                role="radio"
                aria-checked={active}
                className={cx("font-option", active && "is-active")}
                onClick={() => store.setLyricsProvider(provider.value)}
              >
                <span className="font-option-text">
                  <b>{provider.label}</b>
                  <em>{provider.hint}</em>
                </span>
                <span className="font-option-check" aria-hidden="true">
                  {active && <Check size={14} />}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="about-section">
        <h3>Playing music</h3>
        <p>
          <b>Local files</b> play straight from this browser's storage. <b>YouTube Music</b> tracks are searched and resolved server-side through the InnerTube
          API using its visionOS / iOS clients (no account needed) and streamed through this local server. Some tracks are region-locked or unavailable — Side B tells
          you and moves on. Any track can be saved to your device with <b>Download</b> from its ⋯ menu or the Now playing header. Online catalogs such as
          Monochrome and Apple Music previews are not scraped; Side B relies on its own resolver. Thanks to the Monochrome and SimpMusic projects for
          documenting the InnerTube and lyrics endpoints.
        </p>
      </section>

      <section className="about-section">
        <h3>Lyrics</h3>
        <p>
          One normalized lyric model, ranked by timing detail (word &gt; line &gt; plain), metadata match and source priority. Local .lrc / embedded lyrics always
          win. Remote sources, in order: <b>lrc.red</b> (TTML via ISRC), <b>LRCLIB</b>, <b>LyricsPlus</b>, <b>Better Lyrics</b>, <b>Unison</b> and <b>SimpMusic</b>.
          Choose a preferred source under <b>Lyrics provider</b> above.
        </p>
      </section>

      <section className="about-section">
        <h3>Keyboard shortcuts</h3>
        <ul className="shortcut-list">
          {SHORTCUTS.map(([keys, action]) => (
            <li key={keys}>
              <kbd>{keys}</kbd>
              <span>{action}</span>
            </li>
          ))}
        </ul>
        <p className="about-fine">
          <Keyboard size={13} /> Shortcuts pause while you type in a field.
        </p>
      </section>

      <section className="about-section">
        <h3>Your data</h3>
        <p>
          Likes, playlists, queue and preferences live in this browser's localStorage; imported audio lives in IndexedDB ({pluralize(localCount, "file")} stored).
          Nothing leaves your machine except the searches and lookups needed to stream or find lyrics.
        </p>
      </section>
    </Overlay>
  );
}

/* ------------------------------ toasts ------------------------------ */

export function Toasts() {
  const toasts = useStore((state) => state.toasts);
  return (
    <div className="toast-stack" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => (
        <div key={toast.id} className={cx("toast", `toast-${toast.tone}`)} role="status">
          <span className="toast-icon" aria-hidden="true">
            {toast.tone === "success" ? <CheckCircle2 size={16} /> : toast.tone === "error" ? <AlertCircle size={16} /> : <Info size={16} />}
          </span>
          <span className="toast-text">{toast.message}</span>
          <button type="button" className="toast-close" onClick={() => store.dismissToast(toast.id)} aria-label="Dismiss notification">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------ registry ------------------------------ */

export function Overlays() {
  return (
    <>
      <QueuePanel />
      <ImportDialog />
      <NewPlaylistDialog />
      <PlaylistPickerDialog />
      <SettingsPanel />
    </>
  );
}
