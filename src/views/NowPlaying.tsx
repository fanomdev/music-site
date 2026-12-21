import { useEffect, useRef, useState, type CSSProperties } from "react";
import { SegmentedControl, Slider, Switch } from "glisse";
import {
  ChevronDown,
  Download,
  GalleryHorizontalEnd,
  Heart,
  LayoutPanelLeft,
  ListMusic,
  Palette,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Settings2,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { PlayerStyle, Track } from "../types";
import { STARTER_IDS } from "../data/catalog";
import { coverOf } from "../lib/color";
import { downloadTrack } from "../lib/download";
import { cx, formatTime } from "../lib/format";
import { store, useStore } from "../state/store";
import { useIsMobile } from "../hooks/useMediaQuery";
import { Cover } from "../components/Cover";
import { CoverFlow } from "../components/CoverFlow";
import { Equalizer } from "../components/TrackRow";
import { LyricsPane } from "../components/LyricsPane";

type NowTab = "player" | "lyrics" | "flow";

const STYLES: Array<{ value: PlayerStyle; label: string; blurb: string }> = [
  { value: "glass", label: "Glass", blurb: "Frosted, full-bleed artwork with a lyrics companion." },
  { value: "poster", label: "Poster", blurb: "Editorial type, oversized cover, gallery quiet." },
  { value: "minimal", label: "Minimal", blurb: "Just the song: small art, hairline progress." },
  { value: "editor", label: "Editor", blurb: "Live preview with every control on the table." },
];

function sourceLabel(track: Track): string {
  if (track.source === "local") return "Local file";
  return "YouTube Music";
}

/* ------------------------------ transport ------------------------------ */

function TransportControls({ size = "md" }: { size?: "md" | "lg" }) {
  const playing = useStore((state) => state.playing);
  const buffering = useStore((state) => state.buffering);
  const shuffle = useStore((state) => state.shuffle);
  const repeat = useStore((state) => state.repeat);
  return (
    <div className={cx("transport", `transport-${size}`)}>
      <button
        type="button"
        className={cx("icon-btn", "transport-side", shuffle && "is-active")}
        onClick={() => store.toggleShuffle()}
        aria-label={shuffle ? "Turn shuffle off" : "Turn shuffle on"}
        aria-pressed={shuffle}
        title="Shuffle"
      >
        <Shuffle size={18} />
      </button>
      <button type="button" className="icon-btn transport-skip" onClick={() => store.prev()} aria-label="Previous track" title="Previous">
        <SkipBack size={22} fill="currentColor" />
      </button>
      <button
        type="button"
        className={cx("transport-play", buffering && "is-buffering")}
        onClick={() => store.togglePlay()}
        aria-label={playing ? "Pause" : "Play"}
        title={playing ? "Pause" : "Play"}
      >
        {playing ? <Pause size={26} fill="currentColor" /> : <Play size={26} fill="currentColor" className="play-glyph" />}
      </button>
      <button type="button" className="icon-btn transport-skip" onClick={() => store.next()} aria-label="Next track" title="Next">
        <SkipForward size={22} fill="currentColor" />
      </button>
      <button
        type="button"
        className={cx("icon-btn", "transport-side", repeat !== "off" && "is-active")}
        onClick={() => store.cycleRepeat()}
        aria-label={`Repeat: ${repeat}`}
        title={`Repeat: ${repeat}`}
      >
        {repeat === "one" ? <Repeat1 size={18} /> : <Repeat size={18} />}
      </button>
    </div>
  );
}

function LikeButton({ track, className }: { track: Track; className?: string }) {
  const liked = useStore((state) => state.likes.includes(track.id));
  return (
    <button
      type="button"
      className={cx("icon-btn", "icon-btn-lg", liked && "is-liked", className)}
      onClick={() => store.toggleLike(track)}
      aria-label={liked ? `Remove ${track.title} from Liked songs` : `Add ${track.title} to Liked songs`}
      aria-pressed={liked}
      title={liked ? "Remove from Liked songs" : "Add to Liked songs"}
    >
      <Heart size={20} fill={liked ? "currentColor" : "none"} />
    </button>
  );
}

function VolumeControl() {
  const volume = useStore((state) => state.volume);
  const muted = useStore((state) => state.muted);
  const effective = muted ? 0 : volume;
  return (
    <div className="volume-control">
      <button type="button" className="icon-btn" onClick={() => store.toggleMute()} aria-label={muted || volume === 0 ? "Unmute" : "Mute"} title="Mute">
        {effective === 0 ? <VolumeX size={18} /> : effective < 0.5 ? <Volume1 size={18} /> : <Volume2 size={18} />}
      </button>
      <Slider
        className="volume-slider"
        aria-label="Volume"
        min={0}
        max={100}
        step={1}
        value={Math.round(effective * 100)}
        onValueChange={(value) => store.setVolume(value / 100)}
      />
    </div>
  );
}

function SeekBar({ track, compact = false }: { track: Track; compact?: boolean }) {
  const currentTime = useStore((state) => state.currentTime);
  const duration = useStore((state) => state.duration) || track.duration || 0;
  const value = Math.min(currentTime, duration || currentTime);
  return (
    <div className={cx("seek", compact && "seek-compact")}>
      <span className="seek-time">{formatTime(value)}</span>
      <Slider
        className="seek-slider"
        aria-label="Seek"
        min={0}
        max={Math.max(1, duration)}
        step={0.1}
        value={Math.round(value * 10) / 10}
        onValueChange={(next) => store.seek(next)}
      />
      <span className="seek-time">{duration > 0 ? formatTime(duration) : "–:––"}</span>
    </div>
  );
}

/* ------------------------------ style picker ------------------------------ */

function DownloadButton({ track }: { track: Track }) {
  return (
    <button
      type="button"
      className="icon-btn"
      onClick={() => void downloadTrack(track)}
      aria-label={`Download ${track.title}`}
      title="Download track"
    >
      <Download size={17} />
    </button>
  );
}

function StylePicker() {
  const style = useStore((state) => state.style);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const current = STYLES.find((item) => item.value === style) || STYLES[0];
  return (
    <div className="style-picker" ref={wrapRef}>
      <button type="button" className="glass-chip" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <Palette size={15} />
        <span>
          Style <b>{current.label}</b>
        </span>
        <ChevronDown size={14} className={cx("chev", open && "is-open")} />
      </button>
      {open && (
        <div className="style-panel" role="listbox" aria-label="Player style">
          <p className="style-panel-title">Player style</p>
          {STYLES.map((item) => (
            <button
              key={item.value}
              type="button"
              role="option"
              aria-selected={style === item.value}
              className={cx("style-option", style === item.value && "is-active")}
              onClick={() => {
                store.setStyle(item.value);
                setOpen(false);
              }}
            >
              <span className={cx("style-swatch", `swatch-${item.value}`)} aria-hidden="true">
                <i />
                <i />
              </span>
              <span className="style-option-text">
                <b>{item.label}</b>
                <em>{item.blurb}</em>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------ editor style ------------------------------ */

function EditorPanel({ track }: { track: Track }) {
  const style = useStore((state) => state.style);
  const repeat = useStore((state) => state.repeat);
  const shuffle = useStore((state) => state.shuffle);
  const accent = useStore((state) => state.accent);
  const playing = useStore((state) => state.playing);
  const currentTime = useStore((state) => state.currentTime);
  const duration = useStore((state) => state.duration) || track.duration || 1;
  const progress = Math.min(100, Math.max(0, (currentTime / duration) * 100));

  return (
    <div className="np-editor">
      <div className="np-editor-preview" aria-hidden="true">
        <div className="pep-backdrop" style={{ backgroundImage: `url(${coverOf(track)})` }} />
        <div className="pep-card">
          <div className="pep-top">
            <span className="pep-eyebrow">Now playing</span>
            <span className="pep-dots">
              <i />
              <i />
              <i />
            </span>
          </div>
          <div className="pep-body">
            <div className="pep-art">
              <Cover track={track} eager />
            </div>
            <div className="pep-meta">
              <strong>{track.title}</strong>
              <span>{track.artist}</span>
            </div>
          </div>
          <div className="pep-progress">
            <i style={{ width: `${progress}%` }} />
          </div>
          <div className="pep-times">
            <span>{formatTime(currentTime)}</span>
            <span>{formatTime(duration)}</span>
          </div>
          <div className="pep-controls">
            <span className="pep-btn is-small">
              <Shuffle size={14} />
            </span>
            <span className="pep-btn">
              <SkipBack size={16} fill="currentColor" />
            </span>
            <span className="pep-btn is-play">{playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}</span>
            <span className="pep-btn">
              <SkipForward size={16} fill="currentColor" />
            </span>
            <span className="pep-btn is-small">
              <ListMusic size={14} />
            </span>
          </div>
        </div>
        <p className="pep-caption">Live preview · updates as you change the controls</p>
      </div>

      <div className="np-editor-controls">
        <div className="editor-field">
          <span className="editor-label">Player style</span>
          <SegmentedControl
            aria-label="Player style"
            size="md"
            value={style}
            onValueChange={(value) => store.setStyle(value as PlayerStyle)}
            items={STYLES.map((item) => ({ value: item.value, label: item.label }))}
          />
        </div>

        <div className="editor-field">
          <span className="editor-label">Accent from artwork</span>
          <div className="editor-accent">
            <span className="editor-swatch" style={{ background: `linear-gradient(135deg, ${accent.css}, ${accent.css2})` }} />
            <code>{accent.css.replace(/\s/g, "")}</code>
            <span className="editor-accent-note">Sampled from the cover on every song</span>
          </div>
        </div>

        <div className="editor-field">
          <span className="editor-label">Repeat</span>
          <SegmentedControl
            aria-label="Repeat mode"
            size="md"
            value={repeat}
            onValueChange={(value) => store.setRepeat(value as "off" | "all" | "one")}
            items={[
              { value: "off", label: "Off" },
              { value: "all", label: "All" },
              { value: "one", label: "One" },
            ]}
          />
        </div>

        <div className="editor-row">
          <div>
            <span className="editor-label">Shuffle</span>
            <span className="editor-help">Play the queue in a random order</span>
          </div>
          <Switch checked={shuffle} onCheckedChange={() => store.toggleShuffle()} aria-label="Shuffle" />
        </div>

        <div className="editor-field">
          <span className="editor-label">Volume</span>
          <VolumeControl />
        </div>

        <div className="editor-row editor-actions">
          <button type="button" className="glass-chip" onClick={() => store.navigate({ view: "coverflow" })}>
            <GalleryHorizontalEnd size={15} /> Open Cover Flow
          </button>
          <button type="button" className="glass-chip" onClick={() => store.setOverlay("queue", true)}>
            <ListMusic size={15} /> Open queue
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ now playing ------------------------------ */

export function NowPlaying({ initialTab = "player" }: { initialTab?: NowTab }) {
  const track = useStore((state) => state.current);
  const style = useStore((state) => state.style);
  const accent = useStore((state) => state.accent);
  const playing = useStore((state) => state.playing);
  const buffering = useStore((state) => state.buffering);
  const playError = useStore((state) => state.playError);
  const queueLength = useStore((state) => state.queue.length);
  const isMobile = useIsMobile();
  const shuffle = useStore((state) => state.shuffle);
  const queue = useStore((state) => state.queue);
  const currentTime = useStore((state) => state.currentTime);
  const liveDuration = useStore((state) => state.duration);
  const [tab, setTab] = useState<NowTab>(initialTab);
  const [expandLyrics, setExpandLyrics] = useState(false);

  // Leaving the view resets a temporary lyrics focus.
  useEffect(() => {
    if (tab !== "lyrics") setExpandLyrics(false);
  }, [tab]);

  const accentVars = { "--accent-rgb": accent.a, "--accent-2-rgb": accent.b } as CSSProperties;

  if (!track) {
    return (
      <div className="now now-empty" style={accentVars}>
        <div className="now-empty-card">
          <span className="eyebrow">Now playing</span>
          <h1 className="display">Nothing on the turntable.</h1>
          <p>Pick a track from Home, search YouTube Music, or import your own files — whatever you play shows up here with its lyrics.</p>
          <div className="now-empty-actions">
            <button
              type="button"
              className="btn-primary"
              onClick={() => store.playQueue(store.tracks(STARTER_IDS), 0)}
            >
              <Play size={18} fill="currentColor" /> Play starter picks
            </button>
            <button type="button" className="glass-chip" onClick={() => store.navigate({ view: "search" })}>
              Search YouTube Music
            </button>
          </div>
        </div>
      </div>
    );
  }

  const art = coverOf(track);
  const tabs = (
    <SegmentedControl
      className="now-tabs-control"
      aria-label="Now playing view"
      size="md"
      value={tab}
      onValueChange={(value) => setTab(value as NowTab)}
      items={[
        { value: "player", label: "Player" },
        { value: "lyrics", label: "Lyrics" },
        { value: "flow", label: "Cover Flow" },
      ]}
    />
  );

  const metaLine = (
    <>
      <h1 className="np-title">{track.title}</h1>
      <div className="np-artist-row">
        <button type="button" className="np-artist link-btn" onClick={() => store.openArtist(track.artist)}>
          {track.artist}
        </button>
        <span className="np-dot">·</span>
        <span className="np-album">{track.album || "Single"}</span>
      </div>
    </>
  );

  if (tab === "flow") {
    return (
      <div className={cx("now", "now-flow", `style-${style}`)} style={accentVars}>
        <div className="now-head">
          <div className="now-head-left">
            <span className="eyebrow">Now playing</span>
          </div>
          <div className="now-head-center">{tabs}</div>
          <div className="now-head-right">
            <StylePicker />
            <DownloadButton track={track} />
            <button type="button" className="icon-btn" onClick={() => store.setOverlay("settings", true)} aria-label="Settings — lyrics font and about" title="Settings">
              <Settings2 size={17} />
            </button>
          </div>
        </div>
        <CoverFlow tracks={queue.length > 0 ? queue : [track]} initialTrackId={track.id} />
      </div>
    );
  }

  /* ---------- Glass ---------- */
  if (style === "glass") {
    return (
      <div className={cx("now", "style-glass", expandLyrics && "lyrics-focus")} style={accentVars}>
        <div className="np-backdrop" style={{ backgroundImage: `url("${art}")` }} aria-hidden="true" />
        <div className="np-backdrop-veil" aria-hidden="true" />

        <div className="now-head">
          <div className="now-head-left">
            <span className="eyebrow">Now playing</span>
            <span className="pill pill-source">{sourceLabel(track)}</span>
          </div>
          <div className="now-head-center">{tabs}</div>
          <div className="now-head-right">
            <StylePicker />
            <DownloadButton track={track} />
            <button type="button" className="icon-btn" onClick={() => store.setOverlay("settings", true)} aria-label="Settings — lyrics font and about" title="Settings">
              <Settings2 size={17} />
            </button>
          </div>
        </div>

        {tab === "lyrics" ? (
          <div className="np-lyrics-solo glass-card">
            <LyricsPane track={track} variant="full" align="center" />
          </div>
        ) : (
          <div className={cx("np-grid", expandLyrics && "is-expanded")}>
            <section className="np-main" aria-label="Player">
              <div className="np-art-wrap">
                <div className="np-art-glow" style={{ backgroundImage: `url("${art}")` }} aria-hidden="true" />
                <div className="np-art">
                  <Cover track={track} eager alt={`${track.album || track.title} cover`} />
                  <span className="np-art-sheen" aria-hidden="true" />
                </div>
              </div>

              <div className="np-info">
                <div className="np-title-row">
                  <div className="np-title-text">{metaLine}</div>
                  <LikeButton track={track} />
                </div>

                <SeekBar track={track} />
                {playError && (
                  <p className="np-error" role="alert">
                    {playError} {queueLength > 1 ? "Skipping to the next track…" : ""}
                  </p>
                )}

                <div className="np-controls-row">
                  <TransportControls size="lg" />
                  <div className="np-extra">
                    <button type="button" className="icon-btn" onClick={() => store.openPlaylistPicker(track.id)} aria-label="Add to playlist" title="Add to playlist">
                      <ListMusic size={18} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setExpandLyrics((value) => !value)}
                      aria-label={expandLyrics ? "Hide lyrics" : "Show lyrics beside the player"}
                      aria-pressed={expandLyrics}
                      title={expandLyrics ? "Hide lyrics" : "Lyrics beside player"}
                    >
                      <LayoutPanelLeft size={18} />
                    </button>
                  </div>
                </div>

                <VolumeControl />

                <div className="np-foot">
                  <span className="np-eq">
                    <Equalizer playing={playing} />
                    {buffering ? "Buffering…" : playing ? "Playing" : "Paused"}
                  </span>
                  <span className="np-queue-count">{queueLength} in queue</span>
                </div>
              </div>
            </section>

            {!isMobile && (
              <aside className={cx("np-lyrics glass-card", expandLyrics && "is-open")} aria-label="Lyrics">
                <LyricsPane track={track} variant={expandLyrics ? "full" : "side"} align={expandLyrics ? "center" : "left"} />
              </aside>
            )}
          </div>
        )}
      </div>
    );
  }

  /* ---------- Poster ---------- */
  if (style === "poster") {
    return (
      <div className={cx("now", "style-poster")} style={accentVars}>
        <div className="poster-glow" aria-hidden="true" />
        <div className="now-head">
          <div className="now-head-left">
            <span className="eyebrow">Now playing</span>
          </div>
          <div className="now-head-center">{tabs}</div>
          <div className="now-head-right">
            <StylePicker />
            <DownloadButton track={track} />
            <button type="button" className="icon-btn" onClick={() => store.setOverlay("settings", true)} aria-label="Settings — lyrics font and about" title="Settings">
              <Settings2 size={17} />
            </button>
          </div>
        </div>

        {tab === "lyrics" ? (
          <div className="poster-lyrics">
            <LyricsPane track={track} variant="full" align="left" />
          </div>
        ) : (
          <div className="poster-grid">
            <section className="poster-text" aria-label="Player">
              <span className="poster-index">
                {String(store.getState().queueIndex + 1).padStart(2, "0")} <i>/</i> {String(Math.max(1, queueLength)).padStart(2, "0")}
              </span>
              <h1 className="poster-title">{track.title}</h1>
              <div className="poster-meta">
                <button type="button" className="link-btn poster-artist" onClick={() => store.openArtist(track.artist)}>
                  {track.artist}
                </button>
                <span>{track.album || "Single"}</span>
              </div>

              <div className="poster-progress">
                <Slider
                  className="seek-slider"
                  aria-label="Seek"
                  min={0}
                  max={Math.max(1, liveDuration || track.duration || 1)}
                  step={0.1}
                  value={Math.round(Math.min(currentTime, liveDuration || currentTime) * 10) / 10}
                  onValueChange={(next) => store.seek(next)}
                />
                <div className="poster-times">
                  <span>{formatTime(currentTime)}</span>
                  <span>{formatTime(liveDuration || track.duration || 0)}</span>
                </div>
              </div>

              <div className="poster-controls">
                <TransportControls size="md" />
                <div className="poster-side-actions">
                  <LikeButton track={track} />
                  <button type="button" className="icon-btn icon-btn-lg" onClick={() => store.setOverlay("queue", true)} aria-label="Open queue" title="Queue">
                    <ListMusic size={20} />
                  </button>
                </div>
              </div>
              {playError && (
                <p className="np-error" role="alert">
                  {playError}
                </p>
              )}
              <span className="poster-source">Side B · {sourceLabel(track)}</span>
            </section>

            <section className="poster-art" aria-label="Artwork">
              <div className="poster-card-back" aria-hidden="true" />
              <div className="poster-card">
                <Cover track={track} eager alt={`${track.album || track.title} cover`} />
              </div>
              <div className="poster-caption">
                <span>{track.album || "Single"}</span>
                <span>{track.duration > 0 ? formatTime(track.duration) : ""}</span>
              </div>
            </section>
          </div>
        )}
      </div>
    );
  }

  /* ---------- Minimal ---------- */
  if (style === "minimal") {
    return (
      <div className={cx("now", "style-minimal")} style={accentVars}>
        <div className="now-head now-head-minimal">
          <div className="now-head-left">
            <span className="eyebrow">Now playing</span>
          </div>
          <div className="now-head-center">{tabs}</div>
          <div className="now-head-right">
            <StylePicker />
            <DownloadButton track={track} />
            <button type="button" className="icon-btn" onClick={() => store.setOverlay("settings", true)} aria-label="Settings — lyrics font and about" title="Settings">
              <Settings2 size={17} />
            </button>
          </div>
        </div>

        {tab === "lyrics" ? (
          <div className="minimal-lyrics">
            <LyricsPane track={track} variant="full" align="center" />
          </div>
        ) : (
          <section className="minimal-stack" aria-label="Player">
            <div className="minimal-art">
              <Cover track={track} eager alt={`${track.album || track.title} cover`} />
            </div>
            <div className="minimal-meta">
              <h1 className="minimal-title">{track.title}</h1>
              <button type="button" className="link-btn minimal-artist" onClick={() => store.openArtist(track.artist)}>
                {track.artist}
              </button>
            </div>
            <div className="minimal-seek">
              <SeekBar track={track} compact />
            </div>
            <div className="minimal-actions">
              <button
                type="button"
                className={cx("icon-btn", shuffle && "is-active")}
                onClick={() => store.toggleShuffle()}
                aria-label="Shuffle"
                aria-pressed={shuffle}
              >
                <Shuffle size={16} />
              </button>
              <button type="button" className="icon-btn" onClick={() => store.prev()} aria-label="Previous track">
                <SkipBack size={18} fill="currentColor" />
              </button>
              <button type="button" className="minimal-play" onClick={() => store.togglePlay()} aria-label={playing ? "Pause" : "Play"}>
                {playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
              </button>
              <button type="button" className="icon-btn" onClick={() => store.next()} aria-label="Next track">
                <SkipForward size={18} fill="currentColor" />
              </button>
              <LikeButton track={track} className="icon-btn-sm" />
            </div>
            {playError && (
              <p className="np-error" role="alert">
                {playError}
              </p>
            )}
            <span className="minimal-source">{sourceLabel(track)}</span>
          </section>
        )}
      </div>
    );
  }

  /* ---------- Editor ---------- */
  return (
    <div className={cx("now", "style-editor")} style={accentVars}>
      <div className="editor-backdrop" style={{ backgroundImage: `url("${art}")` }} aria-hidden="true" />
      <div className="editor-shell">
        <div className="editor-shell-head">
          <span className="editor-shell-title">Player editor</span>
          <div className="now-head-center">{tabs}</div>
          <div className="editor-head-actions">
            <DownloadButton track={track} />
            <button type="button" className="icon-btn" onClick={() => store.setOverlay("settings", true)} aria-label="Settings — lyrics font and about" title="Settings">
              <Settings2 size={17} />
            </button>
            <button type="button" className="icon-btn" onClick={() => store.togglePlay()} aria-label={playing ? "Pause" : "Play"}>
              {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
            </button>
          </div>
        </div>
        {tab === "lyrics" ? (
          <div className="editor-lyrics glass-card">
            <LyricsPane track={track} variant="full" align="center" />
          </div>
        ) : (
          <EditorPanel track={track} />
        )}
      </div>
    </div>
  );
}

