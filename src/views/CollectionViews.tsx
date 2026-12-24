import { useEffect, useMemo, type CSSProperties } from "react";
import {
  ArrowLeft,
  GalleryHorizontalEnd,
  Heart,
  Link2,
  MoreHorizontal,
  Pencil,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  Trash2,
  Youtube,
} from "lucide-react";
import type { Track } from "../types";
import { artistAccent, primaryArtist } from "../data/catalog";
import { coverOf } from "../lib/color";
import { formatTime, pluralize, relativeDay } from "../lib/format";
import { store, useStore } from "../state/store";
import { ActionMenu } from "../components/ActionMenu";
import { AlbumCard, PlaylistMosaic } from "../components/Cards";
import { CoverFlow } from "../components/CoverFlow";
import { TrackList } from "../components/TrackRow";

/* ------------------------------ helpers ------------------------------ */

function shuffled<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function BackButton({ label = "Back" }: { label?: string }) {
  return (
    <button
      type="button"
      className="glass-chip back-chip"
      onClick={() => {
        if (window.history.length > 1) window.history.back();
        else store.navigate({ view: "library" });
      }}
    >
      <ArrowLeft size={15} /> {label}
    </button>
  );
}

/* ------------------------------ playlist ------------------------------ */

export function PlaylistView({ id }: { id: string }) {
  const playlist = useStore((state) => state.playlists.find((item) => item.id === id));
  const playlistsVersion = useStore((state) => state.playlists);
  const refreshing = useStore((state) => state.refreshingPlaylistId === id);
  const tracks = useMemo(() => (playlist ? store.tracks(playlist.trackIds) : []), [playlist, playlistsVersion]);

  const linked = Boolean(playlist && playlist.source === "youtube" && playlist.linked && playlist.youtubePlaylistId);
  const linkedId = playlist?.id;
  const linkedYoutubeId = playlist?.youtubePlaylistId;
  const lastRefreshedAt = playlist?.refreshedAt;

  // Linked playlists re-read the YouTube playlist on open when the last sync is more than five minutes old.
  useEffect(() => {
    if (!linked || !linkedId) return;
    const stale = !lastRefreshedAt || Date.now() - lastRefreshedAt > 5 * 60_000;
    if (stale) void store.refreshLinkedPlaylist(linkedId, { silent: true });
    // Intentionally keyed on playlist identity only: a refresh updates `lastRefreshedAt` and must not loop.
  }, [linked, linkedId, linkedYoutubeId]);

  if (!playlist) {
    return (
      <div className="view collection-view">
        <div className="empty-state">
          <span className="eyebrow">Playlist</span>
          <h1 className="display">This playlist isn't here anymore.</h1>
          <p>It may have been deleted or the link is out of date.</p>
          <button type="button" className="btn-primary" onClick={() => store.navigate({ view: "library" })}>
            Back to library
          </button>
        </div>
      </div>
    );
  }

  const totalSeconds = tracks.reduce((sum, track) => sum + (track.duration || 0), 0);
  const isYouTube = playlist.source === "youtube";

  const rename = () => {
    const name = window.prompt("Playlist name", playlist.name);
    if (name && name.trim()) {
      store.renamePlaylist(playlist.id, name.trim());
      store.toast("Playlist renamed", "success");
    }
  };
  const changeDescription = () => {
    const description = window.prompt("Playlist description", playlist.description) ?? null;
    if (description !== null) store.renamePlaylist(playlist.id, playlist.name, description.trim());
  };
  const remove = () => {
    if (window.confirm(`Delete "${playlist.name}"? Songs stay in your library.`)) {
      store.deletePlaylist(playlist.id);
      store.navigate({ view: "library" });
    }
  };

  return (
    <div
      className="view collection-view playlist-view"
      style={{ "--accent-rgb": hexToRgbTriple(playlist.accent), "--pl-accent": playlist.accent } as CSSProperties}
    >
      <BackButton label="Library" />

      <header className="collection-hero">
        <div className="collection-art">
          <div className="collection-art-glow" aria-hidden="true" />
          <PlaylistMosaic playlist={playlist} className="collection-mosaic" />
        </div>
        <div className="collection-info">
          <span className="eyebrow">
            {isYouTube ? (
              <>
                <Youtube size={13} /> YouTube playlist · {linked ? "Linked" : "Snapshot"}
              </>
            ) : (
              <>Playlist · {relativeDay(playlist.createdAt)}</>
            )}
          </span>
          <h1 className="display collection-title">{playlist.name}</h1>
          <p className="collection-desc">
            {playlist.description || "No description yet — make it yours."}
          </p>
          <p className="collection-meta">
            {pluralize(tracks.length, "song")}
            {totalSeconds > 0 && <> · {formatTime(totalSeconds, totalSeconds >= 3600)}</>}
            {isYouTube && linked && <> · Refreshed {relativeDay(playlist.refreshedAt || playlist.createdAt).toLowerCase()}</>}
            {isYouTube && !linked && <> · Copied {relativeDay(playlist.createdAt).toLowerCase()}</>}
          </p>
          <div className="collection-actions">
            <button
              type="button"
              className="btn-primary btn-lg"
              disabled={tracks.length === 0}
              onClick={() => store.playQueue(tracks, 0)}
            >
              <Play size={19} fill="currentColor" /> Play
            </button>
            <button
              type="button"
              className="glass-chip glass-chip-lg"
              disabled={tracks.length === 0}
              onClick={() => {
                const mixed = shuffled(tracks);
                store.playQueue(mixed, 0);
              }}
            >
              <Shuffle size={16} /> Shuffle
            </button>
            {linked && (
              <button
                type="button"
                className="glass-chip glass-chip-lg"
                disabled={refreshing}
                onClick={() => void store.refreshLinkedPlaylist(playlist.id)}
              >
                {refreshing ? <span className="spinner" aria-hidden="true" /> : <RefreshCw size={16} />} {refreshing ? "Refreshing…" : "Refresh"}
              </button>
            )}
            <ActionMenu
              label={`Options for playlist ${playlist.name}`}
              trigger={<MoreHorizontal size={19} />}
              triggerClassName="icon-btn-lg"
              actions={[
                ...(linked
                  ? [
                      {
                        label: "Refresh from YouTube",
                        icon: <RefreshCw size={16} />,
                        onSelect: () => void store.refreshLinkedPlaylist(playlist.id),
                      },
                    ]
                  : []),
                { label: "Rename playlist", icon: <Pencil size={16} />, onSelect: rename },
                { label: "Edit description", icon: <Pencil size={16} />, onSelect: changeDescription },
                { label: "Delete playlist", icon: <Trash2 size={16} />, danger: true, separatorBefore: true, onSelect: remove },
              ]}
            />
          </div>
          {isYouTube && (
            <p className="collection-linked-note">
              {linked ? (
                <>
                  <Link2 size={13} /> Linked to YouTube Music — the song list refreshes whenever you open this playlist. Songs can't be added or removed here.
                </>
              ) : (
                <>
                  <Youtube size={13} /> Snapshot copied from YouTube Music — the song list is yours to edit, reorder or remove.
                </>
              )}
            </p>
          )}
        </div>
      </header>

      {tracks.length === 0 ? (
        <div className="empty-card">
          <div>
            <strong>{linked ? "No playable songs in this linked playlist." : isYouTube ? "No playable songs in this YouTube playlist." : "This playlist is empty."}</strong>
            <p>
              {linked
                ? "Refresh to check YouTube again. The YouTube playlist may be private, empty or unavailable in your region."
                : isYouTube
                  ? "The YouTube playlist may be private, empty or unavailable in your region."
                  : "Add songs from Search, your Library, or the ••• menu on any track."}
            </p>
          </div>
          <div className="empty-card-actions">
            {linked ? (
              <button
                type="button"
                className="glass-chip glass-chip-lg"
                disabled={refreshing}
                onClick={() => void store.refreshLinkedPlaylist(playlist.id)}
              >
                {refreshing ? <span className="spinner" aria-hidden="true" /> : <RefreshCw size={15} />} {refreshing ? "Refreshing…" : "Refresh"}
              </button>
            ) : (
              <>
                <button type="button" className="glass-chip glass-chip-lg" onClick={() => store.navigate({ view: "search" })}>
                  <Search size={15} /> Find songs
                </button>
                <button type="button" className="glass-chip glass-chip-lg" onClick={() => store.navigate({ view: "library" })}>
                  Open library
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <TrackList
          tracks={tracks}
          showIndex
          showAlbum
          onRemove={linked ? undefined : (track) => store.removeFromPlaylist(playlist.id, track.id)}
          removeLabel="Remove from playlist"
          allowLocalRemove
        />
      )}
    </div>
  );
}

/* ------------------------------ liked songs ------------------------------ */

export function LikedView() {
  const likes = useStore((state) => state.likes);
  const tracks = store.tracks(likes);
  const totalSeconds = tracks.reduce((sum, track) => sum + (track.duration || 0), 0);

  return (
    <div className="view collection-view liked-view">
      <BackButton label="Library" />
      <header className="collection-hero">
        <div className="collection-art">
          <div className="collection-art-glow is-heart" aria-hidden="true" />
          <div className="collection-heart" aria-hidden="true">
            <Heart size={84} fill="currentColor" strokeWidth={1} />
          </div>
        </div>
        <div className="collection-info">
          <span className="eyebrow">Collection</span>
          <h1 className="display collection-title">Liked songs</h1>
          <p className="collection-desc">Every track you've hearted, newest first. Tap the heart again to let one go.</p>
          <p className="collection-meta">
            {pluralize(tracks.length, "song")}
            {totalSeconds > 0 && <> · {formatTime(totalSeconds, totalSeconds >= 3600)}</>}
          </p>
          <div className="collection-actions">
            <button type="button" className="btn-primary btn-lg" disabled={tracks.length === 0} onClick={() => store.playQueue(tracks, 0)}>
              <Play size={19} fill="currentColor" /> Play
            </button>
            <button
              type="button"
              className="glass-chip glass-chip-lg"
              disabled={tracks.length === 0}
              onClick={() => {
                const mixed = shuffled(tracks);
                store.playQueue(mixed, 0);
              }}
            >
              <Shuffle size={16} /> Shuffle
            </button>
          </div>
        </div>
      </header>

      {tracks.length === 0 ? (
        <div className="empty-card">
          <Heart size={26} />
          <div>
            <strong>No liked songs yet.</strong>
            <p>Tap the heart beside any track — here, on Home, or in the player — and it lands in this list.</p>
          </div>
          <button type="button" className="glass-chip glass-chip-lg" onClick={() => store.navigate({ view: "search" })}>
            <Search size={15} /> Discover music
          </button>
        </div>
      ) : (
        <TrackList tracks={tracks} showIndex showAlbum onRemove={(track) => store.toggleLike(track)} removeLabel="Remove from Liked songs" allowLocalRemove />
      )}
    </div>
  );
}

/* ------------------------------ artist ------------------------------ */

export function ArtistView({ id }: { id: string }) {
  const localTracks = useStore((state) => state.localTracks);
  const likes = useStore((state) => state.likes);
  const userKeys = useStore((state) => Object.keys(state.userTracks).join("|"));

  const tracks = useMemo(() => {
    const needle = id.toLowerCase();
    const all = store.allTracks();
    const matches = all.filter((track) => {
      const full = track.artist.toLowerCase();
      return full === needle || full.split(/\s*(?:,|&|feat\.|ft\.)\s*/i).map((part) => part.trim()).includes(needle) || primaryArtist(track.artist).toLowerCase() === needle;
    });
    // Featured-only matches come after tracks where the artist is primary.
    return matches.sort((a, b) => {
      const aPrimary = primaryArtist(a.artist).toLowerCase() === needle || a.artist.toLowerCase() === needle ? 0 : 1;
      const bPrimary = primaryArtist(b.artist).toLowerCase() === needle || b.artist.toLowerCase() === needle ? 0 : 1;
      return aPrimary - bPrimary;
    });
  }, [id, localTracks, likes, userKeys]);

  const albums = useMemo(() => {
    const map = new Map<string, Track[]>();
    for (const track of tracks) {
      const album = track.album || "Singles";
      map.set(album, [...(map.get(album) || []), track]);
    }
    return Array.from(map.entries());
  }, [tracks]);

  const displayName = tracks[0]?.artist && primaryArtist(tracks[0].artist).toLowerCase() === id.toLowerCase() ? primaryArtist(tracks[0].artist) : id;
  const accent = artistAccent(id);
  const hero = tracks[0];
  const style = { "--artist-accent": accent, "--accent-rgb": hexToRgbTriple(accent), "--accent-2-rgb": hexToRgbTriple(shiftHex(accent, 40)) } as CSSProperties;

  if (tracks.length === 0) {
    return (
      <div className="view collection-view artist-view" style={style}>
        <BackButton />
        <div className="empty-state">
          <span className="eyebrow">Artist</span>
          <h1 className="display">{id}</h1>
          <p>Nothing by this artist is in your library or the local catalog yet. Search YouTube Music to add a track.</p>
          <button type="button" className="btn-primary" onClick={() => store.navigate({ view: "search" })}>
            <Search size={17} /> Search “{id}”
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="view collection-view artist-view" style={style}>
      <BackButton />
      <header className="artist-hero">
        {hero && <div className="artist-hero-bg" style={{ backgroundImage: `url("${coverOf(hero)}")` }} aria-hidden="true" />}
        <div className="artist-hero-veil" aria-hidden="true" />
        <div className="artist-hero-art">
          {hero ? <img src={coverOf(hero)} alt="" draggable={false} /> : null}
        </div>
        <div className="artist-hero-info">
          <span className="eyebrow">Artist</span>
          <h1 className="display artist-name">{displayName}</h1>
          <p className="collection-meta">
            {pluralize(tracks.length, "song")} · {pluralize(albums.length, "release")} in your orbit
          </p>
          <div className="collection-actions">
            <button type="button" className="btn-primary btn-lg" onClick={() => store.playQueue(tracks, 0)}>
              <Play size={19} fill="currentColor" /> Play
            </button>
            <button type="button" className="glass-chip glass-chip-lg" onClick={() => store.playQueue(shuffled(tracks), 0)}>
              <Shuffle size={16} /> Shuffle
            </button>
          </div>
        </div>
      </header>

      <section className="library-section" aria-label="Popular">
        <div className="shelf-head">
          <div>
            <h2 className="shelf-title">Popular</h2>
            <p className="shelf-sub">Everything by {displayName} that Side B can play right now</p>
          </div>
        </div>
        <TrackList tracks={tracks} showIndex showAlbum allowLocalRemove />
      </section>

      {albums.length > 0 && (
        <section className="library-section" aria-label="Releases">
          <div className="shelf-head">
            <div>
              <h2 className="shelf-title">Releases</h2>
              <p className="shelf-sub">Tap a cover to play that album</p>
            </div>
          </div>
          <div className="card-rail">
            {albums.map(([album, list]) => (
              <AlbumCard key={album} title={album} tracks={list} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/* ------------------------------ cover flow view ------------------------------ */

export function FlowView() {
  const queue = useStore((state) => state.queue);
  const current = useStore((state) => state.current);
  const playlists = useStore((state) => state.playlists);
  const fallback = useMemo(() => {
    if (queue.length > 0) return queue;
    const seed = playlists.find((playlist) => playlist.trackIds.length >= 5) || playlists[0];
    if (seed) return store.tracks(seed.trackIds);
    return store.tracks(["yt:5UZ4V16d8eU", "yt:r7zTKRonHXM", "yt:4D7u5KF7SP8", "yt:WKZO-CWeOVA", "yt:Gt2wnz7oTwo", "yt:DdI598gKkKw"]);
  }, [queue, playlists]);

  return (
    <div className="view flow-view">
      <header className="view-head flow-head">
        <div>
          <span className="eyebrow">Cover Flow</span>
          <h1 className="display">
            Flip through <em>the stack.</em>
          </h1>
          <p className="view-sub">
            {queue.length > 0 ? "Your current queue, fanned out like records in a crate." : "Your queue is empty, so here's a shelf from the library — press play on any cover to start a queue."}
          </p>
        </div>
        <div className="view-head-actions">
          <button type="button" className="glass-chip glass-chip-lg" onClick={() => store.navigate({ view: "now" })}>
            <GalleryHorizontalEnd size={16} /> Open player
          </button>
        </div>
      </header>
      <CoverFlow tracks={fallback} initialTrackId={current?.id} />
    </div>
  );
}

/* ------------------------------ colour helpers ------------------------------ */

function hexToRgbTriple(hex: string): string {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean.padEnd(6, "0");
  const value = parseInt(full.slice(0, 6), 16);
  return `${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}`;
}

function shiftHex(hex: string, degrees: number): string {
  const clean = hex.replace("#", "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean.padEnd(6, "0");
  const value = parseInt(full.slice(0, 6), 16);
  const r = ((value >> 16) & 255) / 255;
  const g = ((value >> 8) & 255) / 255;
  const b = (value & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  h = (h + degrees + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rr = 0, gg = 0, bb = 0;
  if (h < 60) [rr, gg, bb] = [c, x, 0];
  else if (h < 120) [rr, gg, bb] = [x, c, 0];
  else if (h < 180) [rr, gg, bb] = [0, c, x];
  else if (h < 240) [rr, gg, bb] = [0, x, c];
  else if (h < 300) [rr, gg, bb] = [x, 0, c];
  else [rr, gg, bb] = [c, 0, x];
  const toHex = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
  return `#${toHex(rr)}${toHex(gg)}${toHex(bb)}`;
}
