import { useEffect, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from "react";
import { SegmentedControl } from "glisse";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  FileAudio,
  FolderPlus,
  History,
  Info,
  Keyboard,
  Link2,
  ListMusic,
  LogOut,
  Music4,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  Upload,
  UserRound,
  X,
  Youtube,
} from "lucide-react";
import { LYRICS_PROVIDERS, type HistorySource, type LyricsFont } from "../types";
import { store, useStore, type PlaylistImportMode } from "../state/store";
import { parsePlaylistId } from "../lib/account";
import { isSignInConfigured } from "../lib/auth";
import { cx, formatTime, pluralize } from "../lib/format";
import { Cover } from "./Cover";

const HISTORY_OPTIONS: Array<{ value: HistorySource; label: string; hint: string }> = [
  { value: "local", label: "Side B history", hint: "Separate from YouTube. Lives in this browser only." },
  { value: "youtube", label: "YouTube account history", hint: "Mirror the songs from your YouTube watch history on Home." },
];

const IMPORT_MODES: Array<{ value: PlaylistImportMode; label: string; hint: string }> = [
  { value: "snapshot", label: "Snapshot copy", hint: "Copies the songs now. Edit, reorder or remove them freely." },
  { value: "linked", label: "Linked", hint: "Re-reads the YouTube playlist each time you open it." },
];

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
  const account = useStore((state) => state.account);
  const accountToken = useStore((state) => state.accountToken);
  const accountPlaylists = useStore((state) => state.accountPlaylists);
  const signedIn = Boolean(account && accountToken);
  const inputRef = useRef<HTMLInputElement>(null);

  const [tab, setTab] = useState<"files" | "playlist">("files");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<{ imported: number; failed: number } | null>(null);

  const [link, setLink] = useState("");
  const [mode, setMode] = useState<PlaylistImportMode>("snapshot");
  const [importingId, setImportingId] = useState<string | null>(null);
  const [playlistError, setPlaylistError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTab("files");
    setResult(null);
    setBusy(false);
    setDragging(false);
    setLink("");
    setMode("snapshot");
    setImportingId(null);
    setPlaylistError(null);
    // Pull the signed-in listener's YouTube library playlists the first time the dialog opens.
    if (store.getState().account && store.getState().accountToken) void store.loadAccountPlaylists();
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

  const runImport = async (playlistId: string) => {
    if (importingId) return;
    setImportingId(playlistId);
    setPlaylistError(null);
    const outcome = await store.importYouTubePlaylist(playlistId, mode);
    setImportingId(null);
    if (!outcome.ok) {
      setPlaylistError(outcome.message);
      return;
    }
    store.toast(`${mode === "linked" ? "Linked" : "Imported"} "${outcome.playlist.name}"`, "success");
    store.setOverlay("import", false);
    store.openPlaylist(outcome.playlist.id);
  };

  const submitLink = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const id = parsePlaylistId(link);
    if (!id) {
      setPlaylistError("That doesn't look like a YouTube playlist link or ID.");
      return;
    }
    void runImport(id);
  };

  return (
    <Overlay open={open} onClose={() => store.setOverlay("import", false)} title="Import music" eyebrow="Your files and YouTube playlists">
      <div className="import-tabs">
        <SegmentedControl
          aria-label="Import source"
          size="md"
          value={tab}
          onValueChange={(value) => setTab(value as "files" | "playlist")}
          items={[
            { value: "files", label: "Local files" },
            { value: "playlist", label: "YouTube playlist" },
          ]}
        />
      </div>

      {tab === "files" ? (
        <>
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
        </>
      ) : (
        <>
          {playlistError && (
            <p className="account-note is-error import-error" role="alert">
              <AlertCircle size={15} /> <span>{playlistError}</span>
            </p>
          )}

          <form className="form-stack import-playlist" onSubmit={submitLink}>
            <label className="field">
              <span>Playlist link or ID</span>
              <input
                data-autofocus
                value={link}
                onChange={(event) => {
                  setLink(event.target.value);
                  setPlaylistError(null);
                }}
                placeholder="https://music.youtube.com/playlist?list=…"
                autoComplete="off"
                spellCheck={false}
              />
            </label>

            <div role="radiogroup" aria-label="Import mode">
              <span className="field-label">How should Side B save it?</span>
              <div className="font-options import-mode">
                {IMPORT_MODES.map((option) => {
                  const active = mode === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={cx("font-option", active && "is-active")}
                      onClick={() => setMode(option.value)}
                    >
                      <span className="font-sample import-mode-icon" aria-hidden="true">
                        {option.value === "linked" ? <Link2 size={18} /> : <ListMusic size={19} />}
                      </span>
                      <span className="font-option-text">
                        <b>{option.label}</b>
                        <em>{option.hint}</em>
                      </span>
                      <span className="font-option-check" aria-hidden="true">
                        {active && <Check size={14} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="form-actions">
              <button type="submit" className="btn-primary" disabled={Boolean(importingId) || !link.trim()}>
                {importingId ? <span className="spinner" aria-hidden="true" /> : <Youtube size={16} />} {importingId ? "Importing…" : "Import playlist"}
              </button>
            </div>
          </form>

          <div className="import-library">
            <span className="field-label">Or pick from your YouTube library</span>
            {signedIn ? (
              accountPlaylists.status === "loading" && accountPlaylists.items.length === 0 ? (
                <p className="account-note">
                  <span className="spinner" aria-hidden="true" /> <span>Loading your playlists…</span>
                </p>
              ) : accountPlaylists.status === "error" && accountPlaylists.items.length === 0 ? (
                <p className="account-note is-error">
                  <AlertCircle size={15} /> <span>{accountPlaylists.message || "Couldn't load your YouTube playlists."}</span>
                  <button type="button" className="glass-chip glass-chip-sm" onClick={() => void store.loadAccountPlaylists(true)}>
                    <RefreshCw size={13} /> Retry
                  </button>
                </p>
              ) : accountPlaylists.items.length === 0 ? (
                <p className="account-note">
                  <span>No playlists saved in your YouTube library yet.</span>
                </p>
              ) : (
                <div className="picker-list yt-playlist-list" role="list" aria-label="Your YouTube playlists">
                  {accountPlaylists.items.map((item) => {
                    const working = importingId === item.playlistId;
                    return (
                      <button
                        key={item.playlistId}
                        type="button"
                        role="listitem"
                        className={cx("picker-item yt-playlist-item", working && "is-working")}
                        disabled={Boolean(importingId)}
                        onClick={() => void runImport(item.playlistId)}
                        aria-label={`Import ${item.title}`}
                      >
                        <span className="yt-playlist-thumb" aria-hidden="true">
                          {item.thumbnail ? <img src={item.thumbnail} alt="" loading="lazy" draggable={false} /> : <ListMusic size={16} />}
                        </span>
                        <span className="picker-text">
                          <b>{item.title}</b>
                          <em>{item.subtitle || (item.count > 0 ? pluralize(item.count, "song") : "Playlist")}</em>
                        </span>
                        {working ? <span className="spinner" aria-hidden="true" /> : <Plus size={16} />}
                      </button>
                    );
                  })}
                </div>
              )
            ) : (
              <p className="account-note">
                <Info size={15} /> <span>Sign in with Google under Settings to pick from playlists saved in your YouTube library. Public links work without signing in.</span>
              </p>
            )}
          </div>

          <ul className="import-notes">
            <li>
              <ListMusic size={15} /> <span>A <b>snapshot copy</b> stays as it is when the YouTube playlist changes; a <b>linked</b> playlist updates to match YouTube every time you open it.</span>
            </li>
            <li>
              <Music4 size={15} /> <span>Songs only: the playlist's songs and official music videos come in, while other videos, Shorts and podcasts in it are left out.</span>
            </li>
            <li>
              <Info size={15} /> <span>Private playlists need you signed in as their owner. Imported playlists live in this browser's localStorage, and their songs stream like any other YouTube Music track.</span>
            </li>
          </ul>
        </>
      )}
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
  // Linked YouTube playlists always mirror YouTube, so songs can only be added to the others.
  const editable = playlists.filter((playlist) => !(playlist.source === "youtube" && playlist.linked));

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
      {editable.length === 0 && (
        <p className="account-note">
          <Info size={15} /> <span>No editable playlists yet. Linked YouTube playlists update from YouTube, so songs can't be added to them.</span>
        </p>
      )}
      <div className="picker-list" role="list">
        {editable.map((playlist) => {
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
  const account = useStore((state) => state.account);
  const accountToken = useStore((state) => state.accountToken);
  const accountBusy = useStore((state) => state.accountBusy);
  const historySource = useStore((state) => state.historySource);
  const accountHistory = useStore((state) => state.accountHistory);
  const signedIn = Boolean(account && accountToken);
  const signInAvailable = isSignInConfigured();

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
        <h3>Google account</h3>
        {signedIn && account ? (
          <>
            <div className="account-card">
              <span className="account-avatar" aria-hidden="true">
                {account.photo ? <img src={account.photo} alt="" referrerPolicy="no-referrer" /> : <UserRound size={20} />}
              </span>
              <span className="account-id">
                <b>{account.name || "Google account"}</b>
                <em>{account.handle || "Signed in with Google"}</em>
              </span>
              <button type="button" className="glass-chip glass-chip-sm" onClick={() => store.signOut()}>
                <LogOut size={14} /> Sign out
              </button>
            </div>
            <p>
              Side B reads your profile name and photo, the playlists in your YouTube Music library, and the songs in your YouTube watch history. Google's consent
              screen lists access to manage your YouTube account because YouTube only accepts that level of access for account data; Side B never
              changes anything on your account. The session token stays in this browser tab and is cleared when you sign out or close the tab.
            </p>
          </>
        ) : (
          <>
            <div className="account-card is-signed-out">
              <span className="account-avatar" aria-hidden="true">
                <UserRound size={20} />
              </span>
              <span className="account-id">
                <b>Not signed in</b>
                <em>Optional — Side B works without a Google account.</em>
              </span>
              <button type="button" className="btn-primary" disabled={accountBusy || !signInAvailable} onClick={() => void store.signIn()}>
                {accountBusy ? <span className="spinner" aria-hidden="true" /> : <UserRound size={16} />} {accountBusy ? "Waiting for Google…" : "Sign in with Google"}
              </button>
            </div>
            <p>
              {signInAvailable
                ? "Sign in to import playlists from your YouTube Music library and optionally mirror the songs from your YouTube watch history on Home. Google's consent screen lists access to manage your YouTube account because YouTube only accepts that level of access for account data; Side B only reads, and your session stays in this browser tab."
                : "Google sign-in isn't set up for this build. You can still add any public YouTube playlist by pasting its link under Import."}
            </p>
          </>
        )}
      </section>

      <section className="about-section">
        <h3>Listening history</h3>
        <p>
          Choose what Home's <b>Recently played</b> shelf shows. Side B keeps its own history either way, so switching back never loses what you played here.
        </p>
        <div className="font-options" role="radiogroup" aria-label="Listening history source">
          {HISTORY_OPTIONS.map((option) => {
            const active = historySource === option.value;
            const locked = option.value === "youtube" && !signedIn;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={locked}
                className={cx("font-option", active && "is-active", locked && "is-locked")}
                onClick={() => store.setHistorySource(option.value)}
              >
                <span className="font-sample import-mode-icon" aria-hidden="true">
                  {option.value === "youtube" ? <Youtube size={18} /> : <History size={19} />}
                </span>
                <span className="font-option-text">
                  <b>{option.label}</b>
                  <em>{locked ? "Sign in with Google to mirror your account." : option.hint}</em>
                </span>
                <span className="font-option-check" aria-hidden="true">
                  {active && <Check size={14} />}
                </span>
              </button>
            );
          })}
        </div>
        {signedIn && historySource === "youtube" && accountHistory.status === "error" && (
          <div className="account-note is-error">
            <AlertCircle size={15} /> <span>{accountHistory.message || "Couldn't load your YouTube history."}</span>
            <button type="button" className="glass-chip glass-chip-sm" onClick={() => void store.loadAccountHistory(true)}>
              <RefreshCw size={13} /> Retry
            </button>
          </div>
        )}
        <p className="about-fine">
          <Info size={13} /> The mirror shows only the songs from your account's YouTube watch history; videos, Shorts and podcasts in it are left
          out, and so are things you only listened to on YouTube Music, since YouTube Music's music-only history can't be read by apps. YouTube
          doesn't let apps add to the watch history either. What you play here still counts toward your Side B history.
        </p>
      </section>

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
          Likes, playlists, queue, preferences and Side B's own history live in this browser's localStorage; imported audio lives in IndexedDB (
          {pluralize(localCount, "file")} stored). A Google session token lives in sessionStorage for this tab only. Account lookups (profile, playlists,
          history) pass through Side B's API to YouTube Music and aren't stored on any server.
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
