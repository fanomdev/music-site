import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronLeft, ChevronRight, Heart, Pause, Play } from "lucide-react";
import type { Track } from "../types";
import { cx, formatTime } from "../lib/format";
import { store, useStore } from "../state/store";
import { Cover } from "./Cover";

interface CoverFlowProps {
  tracks: Track[];
  /** Optional initial track to centre the carousel on. */
  initialTrackId?: string | null;
}

/**
 * Classic Cover Flow: a perspective row of album cards with reflections.
 * Drag, swipe, click a side card, or use the arrow keys / buttons to move through the stack.
 */
export function CoverFlow({ tracks, initialTrackId }: CoverFlowProps) {
  const currentId = useStore((state) => state.current?.id);
  const playing = useStore((state) => state.playing);

  const initialIndex = Math.max(
    0,
    tracks.findIndex((track) => track.id === (initialTrackId || currentId)),
  );
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [stageWidth, setStageWidth] = useState(900);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; pointerId: number } | null>(null);

  const count = tracks.length;
  const clampedActive = count === 0 ? 0 : Math.min(count - 1, Math.max(0, activeIndex));
  const activeTrack = count > 0 ? tracks[clampedActive] : null;
  const activeId = activeTrack?.id;
  const liked = useStore((state) => (activeId ? state.likes.includes(activeId) : false));

  // Geometry scales with the stage so phones get a tighter stack.
  const cardSize = Math.round(Math.min(320, Math.max(168, stageWidth * 0.4)));
  const step = Math.round(cardSize * 0.62);
  const visible = 3;

  // Keep the centred card in sync when the list changes (e.g. a playlist is edited).
  useEffect(() => {
    if (count === 0) return;
    setActiveIndex((value) => Math.min(count - 1, Math.max(0, value)));
  }, [count]);

  // Jump to whatever is playing when the queue changes to a different song.
  const lastCurrentRef = useRef<string | null>(currentId ?? null);
  useEffect(() => {
    if (!currentId || currentId === lastCurrentRef.current) return;
    lastCurrentRef.current = currentId;
    const index = tracks.findIndex((track) => track.id === currentId);
    if (index >= 0) setActiveIndex(index);
  }, [currentId, tracks]);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const update = () => setStageWidth(stage.clientWidth || 900);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const go = useCallback(
    (direction: 1 | -1) => {
      setActiveIndex((value) => {
        if (count === 0) return 0;
        const next = value + direction;
        if (next < 0) return count - 1;
        if (next >= count) return 0;
        return next;
      });
    },
    [count],
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      go(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      go(1);
    } else if (event.key === "Enter" && activeTrack) {
      store.play(activeTrack, tracks);
    }
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    dragRef.current = { x: event.clientX, pointerId: event.pointerId };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const delta = event.clientX - drag.x;
    if (Math.abs(delta) < Math.max(44, cardSize * 0.22)) return;
    // Dragging left moves forward through the stack; dragging right moves back.
    go(delta < 0 ? 1 : -1);
    drag.x = event.clientX;
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag && drag.pointerId === event.pointerId) dragRef.current = null;
  };

  if (count === 0 || !activeTrack) {
    return (
      <div className="coverflow coverflow-empty">
        <p>Nothing to flip through yet — add a few songs to a playlist first.</p>
      </div>
    );
  }

  const isActivePlaying = playing && currentId === activeTrack.id;

  return (
    <div className="coverflow" onKeyDown={handleKeyDown} tabIndex={-1} aria-roledescription="carousel" aria-label="Cover Flow">
      <div
        ref={stageRef}
        className="coverflow-stage"
        style={{ height: cardSize * 1.5 + 60 }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div className="coverflow-track" style={{ perspective: Math.round(cardSize * 5.2) }}>
          {tracks.map((track, index) => {
            const offset = index - clampedActive;
            const distance = Math.abs(offset);
            if (distance > visible) return null;
            const isCenter = offset === 0;
            const sign = offset < 0 ? -1 : 1;
            const translateX = isCenter ? 0 : sign * (cardSize * 0.58 + (distance - 1) * step * 0.92 + 30);
            const rotateY = isCenter ? 0 : -sign * Math.min(64, 38 + distance * 12);
            const translateZ = isCenter ? 90 : -distance * 190;
            const brightness = isCenter ? 1 : Math.max(0.4, 0.82 - (distance - 1) * 0.14);
            return (
              <div
                key={track.id}
                className={cx("coverflow-card", isCenter && "is-center", currentId === track.id && "is-current")}
                style={{
                  width: cardSize,
                  height: cardSize,
                  marginLeft: -cardSize / 2,
                  marginTop: -cardSize / 2,
                  transform: `translateX(${translateX}px) translateZ(${translateZ}px) rotateY(${rotateY}deg) scale(${isCenter ? 1 : 0.94})`,
                  zIndex: 20 - distance,
                  filter: `brightness(${brightness}) saturate(${isCenter ? 1 : 0.86})`,
                }}
                onClick={() => {
                  if (isCenter) store.toggleTrack(track, tracks);
                  else setActiveIndex(index);
                }}
                role="button"
                tabIndex={-1}
                aria-label={isCenter ? `Play ${track.title}` : `Show ${track.title}`}
              >
                <div className="coverflow-art">
                  <Cover track={track} eager={isCenter} />
                </div>
                <div className="coverflow-reflection" aria-hidden="true" style={{ backgroundImage: `url(${track.localCoverUrl || track.cover})` }} />
              </div>
            );
          })}
        </div>

        <button type="button" className="coverflow-arrow is-prev" onClick={() => go(-1)} aria-label="Previous cover">
          <ChevronLeft size={22} />
        </button>
        <button type="button" className="coverflow-arrow is-next" onClick={() => go(1)} aria-label="Next cover">
          <ChevronRight size={22} />
        </button>
      </div>

      <div className="coverflow-info" aria-live="polite">
        <div className="coverflow-meta">
          <span className="coverflow-count">
            {clampedActive + 1} <i>/</i> {count}
          </span>
          <h2 className="coverflow-title">{activeTrack.title}</h2>
          <button type="button" className="coverflow-artist link-btn" onClick={() => store.openArtist(activeTrack.artist)}>
            {activeTrack.artist}
          </button>
          <p className="coverflow-sub">
            {activeTrack.album || "Single"} {activeTrack.duration > 0 && <>· {formatTime(activeTrack.duration)}</>}
          </p>
        </div>
        <div className="coverflow-actions">
          <button
            type="button"
            className={cx("icon-btn", "icon-btn-lg", liked && "is-liked")}
            aria-label={liked ? "Remove from Liked songs" : "Add to Liked songs"}
            aria-pressed={liked}
            onClick={() => store.toggleLike(activeTrack)}
          >
            <Heart size={20} fill={liked ? "currentColor" : "none"} />
          </button>
          <button
            type="button"
            className="cf-play"
            onClick={() => store.toggleTrack(activeTrack, tracks)}
            aria-label={isActivePlaying ? `Pause ${activeTrack.title}` : `Play ${activeTrack.title}`}
          >
            {isActivePlaying ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
          </button>
        </div>
      </div>
    </div>
  );
}
