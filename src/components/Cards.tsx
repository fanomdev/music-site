import type { CSSProperties } from "react";
import { Pause, Play, PlaySquare } from "lucide-react";
import type { Playlist, Track } from "../types";
import { artistAccent, primaryArtist } from "../data/catalog";
import { cx, pluralize } from "../lib/format";
import { store, useStore } from "../state/store";
import { Cover } from "./Cover";

/* ------------------------------ track card ------------------------------ */

export function TrackCard({ track, context, subtitle }: { track: Track; context: Track[]; subtitle?: string }) {
  const isCurrent = useStore((state) => state.current?.id === track.id);
  const playing = useStore((state) => state.playing);
  const isPlaying = isCurrent && playing;
  return (
    <article className={cx("track-card", isCurrent && "is-current")}>
      <button type="button" className="track-card-art" onClick={() => store.toggleTrack(track, context)} aria-label={`${isPlaying ? "Pause" : "Play"} ${track.title} by ${track.artist}`}>
        <Cover track={track} />
        <span className="track-card-play" aria-hidden="true">
          {isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
        </span>
      </button>
      <div className="track-card-text">
        <span className="track-card-title" title={track.title}>
          {track.title}
        </span>
        <span className="track-card-sub" title={track.artist}>
          {subtitle || track.artist}
        </span>
      </div>
    </article>
  );
}

/* ------------------------------ playlist card ------------------------------ */

export function PlaylistMosaic({ playlist, className }: { playlist: Playlist; className?: string }) {
  const covers = store
    .tracks(playlist.trackIds)
    .slice(0, 4)
    .map((track) => track.localCoverUrl || track.cover)
    .filter(Boolean);
  if (covers.length === 0) {
    return (
      <div className={cx("playlist-mosaic", "is-empty", className)} style={{ "--pl-accent": playlist.accent } as CSSProperties}>
        <PlaySquare size={34} strokeWidth={1.4} />
      </div>
    );
  }
  const cells = covers.length >= 4 ? covers.slice(0, 4) : [covers[0], covers[0], covers[0], covers[0]];
  return (
    <div className={cx("playlist-mosaic", className)} style={{ "--pl-accent": playlist.accent } as CSSProperties}>
      {cells.map((src, index) => (
        <img key={index} src={src} alt="" loading="lazy" draggable={false} />
      ))}
    </div>
  );
}

export function PlaylistCard({ playlist }: { playlist: Playlist }) {
  const first = store.tracks(playlist.trackIds);
  const playable = first.length > 0;
  return (
    <article className="playlist-card">
      <button type="button" className="playlist-card-art" onClick={() => store.openPlaylist(playlist.id)} aria-label={`Open playlist ${playlist.name}`}>
        <PlaylistMosaic playlist={playlist} />
      </button>
      {playable && (
        <button
          type="button"
          className="playlist-card-play"
          onClick={() => store.playQueue(first, 0)}
          aria-label={`Play ${playlist.name}`}
        >
          <Play size={18} fill="currentColor" />
        </button>
      )}
      <button type="button" className="playlist-card-text" onClick={() => store.openPlaylist(playlist.id)}>
        <span className="playlist-card-name">{playlist.name}</span>
        <span className="playlist-card-meta">{playlist.description || pluralize(first.length, "song")}</span>
      </button>
    </article>
  );
}

/* ------------------------------ artist bubble ------------------------------ */

export function ArtistBubble({ name, tracks }: { name: string; tracks: Track[] }) {
  const art = tracks[0] ? tracks[0].localCoverUrl || tracks[0].cover : "";
  const accent = artistAccent(name);
  return (
    <button type="button" className="artist-bubble" onClick={() => store.openArtist(name)} style={{ "--artist-accent": accent } as CSSProperties}>
      <span className="artist-bubble-art">
        {art ? <img src={art} alt="" loading="lazy" draggable={false} /> : <span>{primaryArtist(name).slice(0, 1)}</span>}
      </span>
      <span className="artist-bubble-name">{name}</span>
      <span className="artist-bubble-meta">{pluralize(tracks.length, "song")}</span>
    </button>
  );
}

/* ------------------------------ album card ------------------------------ */

export function AlbumCard({ title, tracks }: { title: string; tracks: Track[] }) {
  const cover = tracks[0];
  return (
    <article className="album-card">
      <button type="button" className="album-card-art" onClick={() => store.playQueue(tracks, 0)} aria-label={`Play ${title}`}>
        {cover ? <Cover track={cover} /> : null}
        <span className="track-card-play" aria-hidden="true">
          <Play size={18} fill="currentColor" />
        </span>
      </button>
      <div className="album-card-text">
        <span className="album-card-title">{title}</span>
        <span className="album-card-sub">{pluralize(tracks.length, "song")}</span>
      </div>
    </article>
  );
}
