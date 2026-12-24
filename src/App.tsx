import { useEffect, useRef, type CSSProperties } from "react";
import { Settings2, Upload, UserRound } from "lucide-react";
import { cx } from "./lib/format";
import { store, useStore } from "./state/store";
import { Sidebar } from "./components/Sidebar";
import { Dock } from "./components/Dock";
import { Overlays, Toasts } from "./components/Overlays";
import { HomeView } from "./views/HomeView";
import { SearchView } from "./views/SearchView";
import { LibraryView } from "./views/LibraryView";
import { ArtistView, FlowView, LikedView, PlaylistView } from "./views/CollectionViews";
import { NowPlaying } from "./views/NowPlaying";

function CurrentView() {
  const route = useStore((state) => state.route);
  switch (route.view) {
    case "home":
      return <HomeView />;
    case "search":
      return <SearchView />;
    case "library":
      return <LibraryView />;
    case "liked":
      return <LikedView />;
    case "now":
      return <NowPlaying key={route.view} />;
    case "coverflow":
      return <FlowView />;
    case "playlist":
      return <PlaylistView key={route.id} id={route.id || ""} />;
    case "artist":
      return <ArtistView key={route.id} id={route.id || ""} />;
    default:
      return <HomeView />;
  }
}

export default function App() {
  const route = useStore((state) => state.route);
  const accent = useStore((state) => state.accent);
  const lyricsFont = useStore((state) => state.lyricsFont);
  const account = useStore((state) => state.account);
  const signedIn = useStore((state) => Boolean(state.accountToken && state.account));
  const mainRef = useRef<HTMLElement>(null);

  // Each route starts at the top of its own scroll area.
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [route.view, route.id]);

  // Keep the document accent in sync for anything rendered outside .app (portals, overlays).
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--accent-rgb", accent.a);
    root.style.setProperty("--accent-2-rgb", accent.b);
  }, [accent]);

  // Lyrics font is a document-level preference so every lyrics pane (player, side pane, overlays) follows it.
  useEffect(() => {
    document.documentElement.dataset.lyricsFont = lyricsFont;
  }, [lyricsFont]);

  const style = { "--accent-rgb": accent.a, "--accent-2-rgb": accent.b } as CSSProperties;

  return (
    <div className={cx("app", route.view === "now" && "is-now")} style={style}>
      <div className="ambient" aria-hidden="true">
        <i className="ambient-a" />
        <i className="ambient-b" />
        <i className="ambient-c" />
      </div>

      <Sidebar />

      <div className="app-col">
        <header className="mobile-top">
          <button type="button" className="mobile-brand" onClick={() => store.navigate({ view: "home" })} aria-label="Side B — Home">
            <img src="/logo-mark.svg" alt="" />
            <span>Side B</span>
          </button>
          <div className="mobile-top-actions">
            {signedIn && account && (
              <button
                type="button"
                className="icon-btn mobile-avatar"
                onClick={() => store.setOverlay("settings", true)}
                aria-label={`Google account — ${account.name || "signed in"}. Open account settings`}
                title="Google account"
              >
                {account.photo ? <img src={account.photo} alt="" referrerPolicy="no-referrer" /> : <UserRound size={18} />}
              </button>
            )}
            <button type="button" className="icon-btn" onClick={() => store.setOverlay("import", true)} aria-label="Import local files" title="Import files">
              <Upload size={18} />
            </button>
            <button type="button" className="icon-btn" onClick={() => store.setOverlay("settings", true)} aria-label="Settings" title="Settings">
              <Settings2 size={18} />
            </button>
          </div>
        </header>

        <main className="app-main" id="main" ref={mainRef} tabIndex={-1}>
          <CurrentView />
        </main>
      </div>

      <Dock />
      <Overlays />
      <Toasts />
    </div>
  );
}
