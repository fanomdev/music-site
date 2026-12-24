import { Heart, Home, LibraryBig, ListMusic, Plus, Search, Settings2, Upload, UserRound } from "lucide-react";
import type { ViewName } from "../types";
import { cx } from "../lib/format";
import { store, useStore } from "../state/store";

const NAV: Array<{ view: ViewName; label: string; icon: typeof Home }> = [
  { view: "home", label: "Home", icon: Home },
  { view: "search", label: "Search", icon: Search },
  { view: "library", label: "Library", icon: LibraryBig },
  { view: "liked", label: "Liked songs", icon: Heart },
];

/** Desktop side rail: navigation, playlists and quick actions. Hidden on phones. */
export function Sidebar() {
  const route = useStore((state) => state.route);
  const playlists = useStore((state) => state.playlists);
  const likes = useStore((state) => state.likes.length);
  const localCount = useStore((state) => state.localTracks.length);
  const account = useStore((state) => state.account);
  const signedIn = useStore((state) => Boolean(state.accountToken && state.account));

  return (
    <aside className="sidebar" aria-label="Sidebar">
      <button type="button" className="brand" onClick={() => store.navigate({ view: "home" })} aria-label="Side B — go to Home">
        <img src="/logo-mark.svg" alt="" className="brand-mark" />
        <span className="brand-text">
          <b>Side B</b>
          <em>music in glass</em>
        </span>
      </button>

      <nav className="side-nav" aria-label="Primary">
        {NAV.map((item) => {
          const active =
            route.view === item.view ||
            (item.view === "library" && (route.view === "playlist" || route.view === "artist" || route.view === "coverflow"));
          const Icon = item.icon;
          return (
            <button
              key={item.view}
              type="button"
              className={cx("side-link", active && "is-active")}
              onClick={() => store.navigate({ view: item.view })}
              aria-current={route.view === item.view ? "page" : undefined}
            >
              <Icon size={18} />
              <span>{item.label}</span>
              {item.view === "liked" && likes > 0 && <span className="side-count">{likes}</span>}
              {item.view === "library" && localCount > 0 && <span className="side-count">{localCount}</span>}
            </button>
          );
        })}
        <button
          type="button"
          className={cx("side-link", route.view === "now" && "is-active")}
          onClick={() => store.navigate({ view: "now" })}
          aria-current={route.view === "now" ? "page" : undefined}
        >
          <ListMusic size={18} />
          <span>Now playing</span>
        </button>
      </nav>

      <div className="side-section">
        <div className="side-section-head">
          <span>Playlists</span>
          <button type="button" className="icon-btn icon-btn-xs" onClick={() => store.setOverlay("newPlaylist", true)} aria-label="New playlist" title="New playlist">
            <Plus size={15} />
          </button>
        </div>
        <div className="side-playlists">
          {playlists.map((playlist) => (
            <button
              key={playlist.id}
              type="button"
              className={cx("side-link side-playlist", route.view === "playlist" && route.id === playlist.id && "is-active")}
              onClick={() => store.openPlaylist(playlist.id)}
              title={playlist.name}
            >
              <span className="side-playlist-dot" style={{ background: playlist.accent }} aria-hidden="true" />
              <span className="side-playlist-name">{playlist.name}</span>
              <span className="side-count">{playlist.trackIds.length}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="side-foot">
        {signedIn && account && (
          <button
            type="button"
            className="side-profile"
            onClick={() => store.setOverlay("settings", true)}
            aria-label={`Google account — ${account.name || "signed in"}. Open account settings`}
            title="Google account"
          >
            <span className="side-profile-avatar" aria-hidden="true">
              {account.photo ? <img src={account.photo} alt="" referrerPolicy="no-referrer" /> : <UserRound size={16} />}
            </span>
            <span className="side-profile-text">
              <b>{account.name || "Google account"}</b>
              <em>{account.handle || "Signed in with Google"}</em>
            </span>
            <Settings2 size={15} className="side-profile-gear" aria-hidden="true" />
          </button>
        )}
        <button type="button" className="side-action" onClick={() => store.setOverlay("import", true)}>
          <Upload size={16} />
          <span>Import files</span>
        </button>
        <button type="button" className="side-action" onClick={() => store.setOverlay("settings", true)}>
          <Settings2 size={16} />
          <span>Settings</span>
        </button>
        {!signedIn && <p className="side-note">Local only · nothing is uploaded</p>}
      </div>
    </aside>
  );
}
