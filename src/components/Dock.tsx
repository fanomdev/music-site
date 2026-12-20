import type { CSSProperties } from "react";
import { Button, Slider, TabBar } from "glisse";
import {
  Disc3,
  Heart,
  Home,
  LibraryBig,
  ListMusic,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import { STARTER_IDS } from "../data/catalog";
import { store, useStore } from "../state/store";
import { useIsMobile } from "../hooks/useMediaQuery";
import { cx, formatTime } from "../lib/format";
import { Cover } from "./Cover";

function startQuickPlay(): void {
  store.playQueue(store.tracks(STARTER_IDS), 0);
}

function useDockData() {
  const current = useStore((state) => state.current);
  const playing = useStore((state) => state.playing);
  const buffering = useStore((state) => state.buffering);
  const shuffle = useStore((state) => state.shuffle);
  const repeat = useStore((state) => state.repeat);
  const volume = useStore((state) => state.volume);
  const muted = useStore((state) => state.muted);
  const currentTime = useStore((state) => state.currentTime);
  const duration = useStore((state) => state.duration);
  const accent = useStore((state) => state.accent);
  const queueLength = useStore((state) => state.queue.length);
  const liked = useStore((state) => (current ? state.likes.includes(current.id) : false));
  const effectiveVolume = muted ? 0 : volume;
  return { current, playing, buffering, shuffle, repeat, effectiveVolume, currentTime, duration, accent, queueLength, liked };
}

function DesktopDock() {
  const d = useDockData();
  const total = d.duration || d.current?.duration || 0;
  const value = Math.min(d.currentTime, total || d.currentTime);

  return (
    <div className="dock-desktop-wrap">
      <div className="dock-desktop" role="region" aria-label="Player dock">
        <div className="dock-now">
          <button
            type="button"
            className="dock-art-btn"
            onClick={() => (d.current ? store.navigate({ view: "now" }) : startQuickPlay())}
            aria-label={d.current ? "Open now playing" : "Play starter picks"}
          >
            {d.current ? <Cover track={d.current} className="dock-art" eager /> : <span className="dock-art dock-art-empty"><Disc3 size={22} /></span>}
            <span className="dock-art-hover" aria-hidden="true">
              <Maximize2 size={15} />
            </span>
          </button>
          <div className="dock-now-text">
            {d.current ? (
              <>
                <button type="button" className="link-btn dock-title" onClick={() => store.navigate({ view: "now" })} title={d.current.title}>
                  {d.current.title}
                </button>
                <button type="button" className="link-btn dock-artist" onClick={() => d.current && store.openArtist(d.current.artist)} title={d.current.artist}>
                  {d.current.artist}
                </button>
              </>
            ) : (
              <>
                <span className="dock-title is-empty">Nothing playing</span>
                <span className="dock-artist is-empty">Press play to start listening</span>
              </>
            )}
          </div>
          <Button
            className="dock-like"
            icon={<Heart size={16} fill={d.liked ? "currentColor" : "none"} />}
            variant="glass"
            size="md"
            tint={d.liked ? d.accent.css : undefined}
            aria-label={d.liked ? "Remove from Liked songs" : "Add to Liked songs"}
            aria-pressed={d.liked}
            disabled={!d.current}
            onClick={() => d.current && store.toggleLike(d.current)}
          />
        </div>

        <div className="dock-center">
          <div className="dock-controls">
            <Button
              icon={<Shuffle size={15} />}
              variant="glass"
              size="sm"
              tint={d.shuffle ? d.accent.css : undefined}
              aria-label={d.shuffle ? "Turn shuffle off" : "Turn shuffle on"}
              aria-pressed={d.shuffle}
              onClick={() => store.toggleShuffle()}
            />
            <Button icon={<SkipBack size={17} fill="currentColor" />} variant="glass" size="md" aria-label="Previous track" onClick={() => store.prev()} />
            <Button
              className="dock-play"
              icon={d.playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}
              variant="filled"
              tint={d.accent.css}
              size="lg"
              aria-label={d.playing ? "Pause" : "Play"}
              loading={d.buffering && !d.playing}
              onClick={() => (d.current ? store.togglePlay() : startQuickPlay())}
            />
            <Button icon={<SkipForward size={17} fill="currentColor" />} variant="glass" size="md" aria-label="Next track" onClick={() => store.next()} />
            <Button
              icon={d.repeat === "one" ? <Repeat1 size={15} /> : <Repeat size={15} />}
              variant="glass"
              size="sm"
              tint={d.repeat !== "off" ? d.accent.css : undefined}
              aria-label={`Repeat: ${d.repeat}`}
              onClick={() => store.cycleRepeat()}
            />
          </div>
          <div className="dock-seek">
            <span className="dock-time">{formatTime(d.current ? value : 0)}</span>
            <Slider
              className="seek-slider dock-seek-slider"
              aria-label="Seek"
              min={0}
              max={Math.max(1, total)}
              step={0.1}
              value={Math.round((d.current ? value : 0) * 10) / 10}
              disabled={!d.current}
              onValueChange={(next) => store.seek(next)}
            />
            <span className="dock-time">{total > 0 && d.current ? formatTime(total) : "–:––"}</span>
          </div>
        </div>

        <div className="dock-right">
          <div className="dock-volume">
            <Button
              icon={d.effectiveVolume === 0 ? <VolumeX size={16} /> : d.effectiveVolume < 0.5 ? <Volume1 size={16} /> : <Volume2 size={16} />}
              variant="glass"
              size="sm"
              aria-label={d.effectiveVolume === 0 ? "Unmute" : "Mute"}
              onClick={() => store.toggleMute()}
            />
            <Slider
              className="volume-slider dock-volume-slider"
              aria-label="Volume"
              min={0}
              max={100}
              step={1}
              value={Math.round(d.effectiveVolume * 100)}
              onValueChange={(next) => store.setVolume(next / 100)}
            />
          </div>
          <div className="dock-tools">
            <button
              type="button"
              className="dock-tool"
              onClick={() => store.setOverlay("queue", true)}
              aria-label={`Open queue (${d.queueLength} songs)`}
              title="Queue"
            >
              <ListMusic size={17} />
              {d.queueLength > 0 && <span className="dock-badge">{d.queueLength}</span>}
            </button>
            <button
              type="button"
              className="dock-tool"
              onClick={() => store.navigate({ view: "now" })}
              aria-label="Open full player"
              title="Full player"
            >
              <Maximize2 size={16} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function MobileDock() {
  const d = useDockData();
  const route = useStore((state) => state.route);
  const total = d.duration || d.current?.duration || 0;
  const percent = total > 0 ? Math.min(100, Math.max(0, (d.currentTime / total) * 100)) : 0;

  const tab: string =
    route.view === "home" ? "home" : route.view === "search" ? "search" : route.view === "liked" || route.view === "library" || route.view === "playlist" || route.view === "artist" || route.view === "coverflow" ? "library" : "now";

  return (
    <div className="dock-mobile">
      <div className="mini-player glass-panel" role="region" aria-label="Mini player">
        <span className="mini-progress" style={{ width: `${percent}%` }} aria-hidden="true" />
        <button type="button" className="mini-main" onClick={() => (d.current ? store.navigate({ view: "now" }) : startQuickPlay())} aria-label={d.current ? `Open player: ${d.current.title} by ${d.current.artist}` : "Play starter picks"}>
          {d.current ? <Cover track={d.current} className="mini-art" eager /> : <span className="mini-art mini-art-empty"><Disc3 size={18} /></span>}
          <span className="mini-text">
            <span className="mini-title">{d.current?.title ?? "Nothing playing"}</span>
            <span className="mini-artist">{d.current?.artist ?? "Tap to start listening"}</span>
          </span>
        </button>
        <button
          type="button"
          className="icon-btn mini-btn"
          onClick={() => (d.current ? store.toggleLike(d.current) : undefined)}
          aria-label={d.liked ? "Remove from Liked songs" : "Add to Liked songs"}
          style={{ display: d.current ? undefined : "none" }}
        >
          <Heart size={17} fill={d.liked ? "currentColor" : "none"} className={d.liked ? "is-liked-icon" : undefined} />
        </button>
        <button
          type="button"
          className="mini-play"
          onClick={() => (d.current ? store.togglePlay() : startQuickPlay())}
          aria-label={d.playing ? "Pause" : "Play"}
        >
          {d.buffering && !d.playing ? <span className="spinner spinner-dark" /> : d.playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
        </button>
        <button type="button" className="icon-btn mini-btn" onClick={() => store.next()} aria-label="Next track">
          <SkipForward size={18} fill="currentColor" />
        </button>
      </div>

      <TabBar
        className="dock-tabbar"
        aria-label="Main navigation"
        value={tab}
        onValueChange={(value) => {
          if (value === "home") store.navigate({ view: "home" });
          else if (value === "search") store.navigate({ view: "search" });
          else if (value === "library") store.navigate({ view: "library" });
          else store.navigate(d.current ? { view: "now" } : { view: "coverflow" });
        }}
        items={[
          { value: "home", label: "Home", icon: <Home size={19} /> },
          { value: "search", label: "Search", icon: <Search size={19} /> },
          { value: "library", label: "Library", icon: <LibraryBig size={19} /> },
          { value: "now", label: "Playing", icon: <Disc3 size={19} className={cx(d.playing && "spin-slow")} /> },
        ]}
      />
    </div>
  );
}

export function Dock() {
  const isMobile = useIsMobile();
  const view = useStore((state) => state.route.view);
  const accent = useStore((state) => state.accent);
  const vars = { "--accent-rgb": accent.a, "--accent-2-rgb": accent.b } as CSSProperties;

  // On phones the Now Playing view is full-screen, so the dock steps aside.
  if (isMobile && view === "now") return null;
  return <div className="dock-root" style={vars}>{isMobile ? <MobileDock /> : <DesktopDock />}</div>;
}
