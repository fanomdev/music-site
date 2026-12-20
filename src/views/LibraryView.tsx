import { useMemo, useState } from "react";
import { SegmentedControl } from "glisse";
import { FolderOpen, Heart, ListPlus, Play, Plus, Search, Upload } from "lucide-react";
import type { Track } from "../types";
import { pluralize } from "../lib/format";
import { store, useStore } from "../state/store";
import { PlaylistCard } from "../components/Cards";
import { TrackList } from "../components/TrackRow";

type LibTab = "all" | "playlists" | "songs" | "local";

export function LibraryView() {
  const [tab, setTab] = useState<LibTab>("all");
  const [filter, setFilter] = useState("");
  const playlists = useStore((state) => state.playlists);
  const localTracks = useStore((state) => state.localTracks);
  const likes = useStore((state) => state.likes);
  const userTracks = useStore((state) => state.userTracks);

  const likedTracks = store.tracks(likes);
  const savedTracks = store.tracks(Object.keys(userTracks));

  const allSongs = useMemo(() => {
    const seen = new Set<string>();
    const list: Track[] = [];
    for (const track of [...localTracks, ...likedTracks, ...savedTracks]) {
      if (seen.has(track.id)) continue;
      seen.add(track.id);
      list.push(track);
    }
    return list;
  }, [localTracks, likes, userTracks]);

  const needle = filter.trim().toLowerCase();
  const filteredPlaylists = needle ? playlists.filter((playlist) => playlist.name.toLowerCase().includes(needle) || playlist.description.toLowerCase().includes(needle)) : playlists;
  const filteredSongs = needle ? allSongs.filter((track) => `${track.title} ${track.artist} ${track.album}`.toLowerCase().includes(needle)) : allSongs;
  const filteredLocal = needle ? localTracks.filter((track) => `${track.title} ${track.artist} ${track.album}`.toLowerCase().includes(needle)) : localTracks;

  const showPlaylists = tab === "all" || tab === "playlists";
  const showSongs = tab === "all" || tab === "songs";
  const showLocal = tab === "all" || tab === "local";

  return (
    <div className="view library-view">
      <header className="view-head view-head-row">
        <div>
          <span className="eyebrow">Your library</span>
          <h1 className="display">
            Everything <em>yours.</em>
          </h1>
          <p className="view-sub">
            {pluralize(playlists.length, "playlist")} · {pluralize(allSongs.length, "song")} · {pluralize(localTracks.length, "local file")}
          </p>
        </div>
        <div className="view-head-actions">
          <button type="button" className="btn-primary" onClick={() => store.setOverlay("import", true)}>
            <Upload size={17} /> Import files
          </button>
          <button type="button" className="glass-chip glass-chip-lg" onClick={() => store.setOverlay("newPlaylist", true)}>
            <Plus size={16} /> New playlist
          </button>
        </div>
      </header>

      <div className="library-toolbar">
        <SegmentedControl
          aria-label="Library filter"
          size="md"
          value={tab}
          onValueChange={(value) => setTab(value as LibTab)}
          items={[
            { value: "all", label: "All" },
            { value: "playlists", label: "Playlists" },
            { value: "songs", label: "Songs" },
            { value: "local", label: "Local files" },
          ]}
        />
        <label className="library-filter">
          <Search size={15} />
          <input
            type="search"
            placeholder="Filter library"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            aria-label="Filter library"
          />
        </label>
      </div>

      {tab !== "local" && (
        <button type="button" className="liked-card" onClick={() => store.navigate({ view: "liked" })}>
          <span className="liked-card-art" aria-hidden="true">
            <Heart size={30} fill="currentColor" />
          </span>
          <span className="liked-card-text">
            <b>Liked songs</b>
            <em>{pluralize(likedTracks.length, "song")} · auto-collected from every heart you tap</em>
          </span>
          {likedTracks.length > 0 && (
            <span
              role="button"
              tabIndex={-1}
              className="liked-card-play"
              aria-label="Play liked songs"
              onClick={(event) => {
                event.stopPropagation();
                store.playQueue(likedTracks, 0);
              }}
            >
              <Play size={18} fill="currentColor" />
            </span>
          )}
        </button>
      )}

      {showPlaylists && (
        <section className="library-section" aria-label="Playlists">
          <div className="shelf-head">
            <div>
              <h2 className="shelf-title">Playlists</h2>
              <p className="shelf-sub">Seeded collections plus the ones you make</p>
            </div>
            <button type="button" className="shelf-more" onClick={() => store.setOverlay("newPlaylist", true)}>
              <ListPlus size={15} /> New
            </button>
          </div>
          {filteredPlaylists.length === 0 ? (
            <p className="empty-note">No playlists match “{filter}”.</p>
          ) : (
            <div className="playlist-grid">
              {filteredPlaylists.map((playlist) => (
                <PlaylistCard key={playlist.id} playlist={playlist} />
              ))}
            </div>
          )}
        </section>
      )}

      {showSongs && (
        <section className="library-section" aria-label="Songs">
          <div className="shelf-head">
            <div>
              <h2 className="shelf-title">Songs</h2>
              <p className="shelf-sub">Liked songs, saved streams and local files in one list</p>
            </div>
            {filteredSongs.length > 0 && (
              <button type="button" className="shelf-more" onClick={() => store.playQueue(filteredSongs, 0)}>
                <Play size={14} fill="currentColor" /> Play all
              </button>
            )}
          </div>
          <TrackList
            tracks={filteredSongs}
            showAlbum
            showIndex
            allowLocalRemove
            emptyMessage={needle ? `No songs match “${filter}”.` : "Songs you like, save or import will show up here."}
          />
        </section>
      )}

      {showLocal && (
        <section className="library-section" aria-label="Local files">
          <div className="shelf-head">
            <div>
              <h2 className="shelf-title">Local files</h2>
              <p className="shelf-sub">Kept in this browser's storage — audio never leaves your machine</p>
            </div>
            {localTracks.length > 0 && (
              <button type="button" className="shelf-more" onClick={() => store.setOverlay("import", true)}>
                <Upload size={14} /> Import more
              </button>
            )}
          </div>
          {filteredLocal.length === 0 ? (
            <div className="empty-card">
              <FolderOpen size={26} />
              <div>
                <strong>{localTracks.length === 0 ? "Bring your own music" : `No local files match “${filter}”.`}</strong>
                <p>Drop in MP3, M4A, WAV, FLAC, OGG or Opus files — plus an optional matching .lrc for synced lyrics.</p>
              </div>
              <button type="button" className="glass-chip glass-chip-lg" onClick={() => store.setOverlay("import", true)}>
                <Upload size={15} /> Choose files
              </button>
            </div>
          ) : (
            <TrackList tracks={filteredLocal} showAlbum showIndex allowLocalRemove sourceLabel="Local" />
          )}
        </section>
      )}
    </div>
  );
}
