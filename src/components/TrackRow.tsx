import { Heart, Pause, Play, Trash2 } from "lucide-react";
import type { Track } from "../types";
import { cx, formatTime } from "../lib/format";
import { store, useStore } from "../state/store";
import { Cover } from "./Cover";
import { TrackMenu } from "./TrackMenu";

export function Equalizer({ playing }: { playing: boolean }) {
  return (
    <span className={cx("eq", playing ? "is-animating" : "is-paused")} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

/** Shared "now playing" state for a row. */
export function useTrackState(track: Track): { isCurrent: boolean; isPlaying: boolean } {
  const currentId = useStore((state) => state.current?.id);
  const playing = useStore((state) => state.playing);
  const isCurrent = currentId === track.id;
  return { isCurrent, isPlaying: isCurrent && playing };
}

interface TrackRowProps {
  track: Track;
  /** The list this row belongs to — playing starts from here so next/prev follow the list. */
  context: Track[];
  index: number;
  showAlbum?: boolean;
  showCover?: boolean;
  showIndex?: boolean;
  showArtistLink?: boolean;
  /** Called when removing the item from the surrounding list (e.g. playlist). */
  onRemove?: () => void;
  removeLabel?: string;
  allowLocalRemove?: boolean;
  sourceLabel?: string;
}

export function TrackRow({
  track,
  context,
  index,
  showAlbum = true,
  showCover = true,
  showIndex = false,
  showArtistLink = true,
  onRemove,
  removeLabel = "Remove",
  allowLocalRemove,
  sourceLabel,
}: TrackRowProps) {
  const { isCurrent, isPlaying } = useTrackState(track);
  const liked = useStore((state) => state.likes.includes(track.id));

  const extra = onRemove
    ? [{ label: removeLabel, icon: <Trash2 size={16} />, danger: true, separatorBefore: true, onSelect: onRemove }]
    : [];

  return (
    <div
      className={cx("track-row", isCurrent && "is-current", isPlaying && "is-playing")}
      role="listitem"
      onDoubleClick={() => store.play(track, context)}
    >
      <button
        type="button"
        className="track-row-main"
        onClick={() => store.toggleTrack(track, context)}
        aria-label={`${isPlaying ? "Pause" : "Play"} ${track.title} by ${track.artist}`}
        aria-current={isCurrent ? "true" : undefined}
      >
        <span className={cx("track-row-lead", !showIndex && !isCurrent && "is-hidden")} aria-hidden="true">
          {isCurrent ? <Equalizer playing={isPlaying} /> : <span className="track-row-index">{index + 1}</span>}
          <span className="track-row-hover-icon">
            {isPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
          </span>
        </span>

        {showCover && (
          <span className="track-row-cover-wrap">
            <Cover track={track} className="track-row-cover" />
            {!showIndex && (
              <span className="track-row-cover-play" aria-hidden="true">
                {isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
              </span>
            )}
          </span>
        )}

        <span className="track-row-text">
          <span className="track-row-title">{track.title}</span>
          <span className="track-row-sub">
            {showArtistLink ? (
              <span
                role="link"
                tabIndex={-1}
                className="track-row-artist"
                onClick={(event) => {
                  event.stopPropagation();
                  store.openArtist(track.artist);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.stopPropagation();
                    store.openArtist(track.artist);
                  }
                }}
              >
                {track.artist}
              </span>
            ) : (
              track.artist
            )}
            {sourceLabel && <span className="pill pill-tiny">{sourceLabel}</span>}
          </span>
        </span>

        {showAlbum && <span className="track-row-album">{track.album || "—"}</span>}
        <span className="track-row-duration">{track.duration > 0 ? formatTime(track.duration) : "–:––"}</span>
      </button>

      <button
        type="button"
        className={cx("icon-btn track-row-like", liked && "is-liked")}
        aria-label={liked ? `Unlike ${track.title}` : `Like ${track.title}`}
        aria-pressed={liked}
        onClick={() => store.toggleLike(track)}
      >
        <Heart size={17} fill={liked ? "currentColor" : "none"} />
      </button>
      <TrackMenu track={track} extra={extra} allowLocalRemove={allowLocalRemove} className="track-row-menu" />
    </div>
  );
}

interface TrackListProps {
  tracks: Track[];
  context?: Track[];
  showAlbum?: boolean;
  showCover?: boolean;
  showIndex?: boolean;
  showHeader?: boolean;
  onRemove?: (track: Track) => void;
  removeLabel?: string;
  allowLocalRemove?: boolean;
  sourceLabel?: string;
  emptyMessage?: string;
}

export function TrackList({
  tracks,
  context,
  showAlbum = true,
  showCover = true,
  showIndex = false,
  showHeader = true,
  onRemove,
  removeLabel,
  allowLocalRemove,
  sourceLabel,
  emptyMessage = "Nothing here yet.",
}: TrackListProps) {
  if (tracks.length === 0) return <p className="empty-note">{emptyMessage}</p>;
  const list = context || tracks;
  return (
    <div className="track-list" role="list">
      {showHeader && (
        <div className="track-list-head" aria-hidden="true">
          <span className="track-list-head-lead">{showIndex ? "#" : ""}</span>
          <span>Title</span>
          {showAlbum && <span className="track-list-head-album">Album</span>}
          <span className="track-list-head-time">Time</span>
          <span className="track-list-head-actions" />
        </div>
      )}
      {tracks.map((track, index) => (
        <TrackRow
          key={`${track.id}-${index}`}
          track={track}
          context={list}
          index={index}
          showAlbum={showAlbum}
          showCover={showCover}
          showIndex={showIndex}
          onRemove={onRemove ? () => onRemove(track) : undefined}
          removeLabel={removeLabel}
          allowLocalRemove={allowLocalRemove}
          sourceLabel={sourceLabel}
        />
      ))}
    </div>
  );
}
