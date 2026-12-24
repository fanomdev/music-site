import { useEffect, useMemo, type CSSProperties } from "react";
import { AlertCircle, ChevronRight, Heart, Pause, Play, RefreshCw, Search, Sparkles } from "lucide-react";
import { CATALOG_TRACKS, STARTER_IDS, primaryArtist } from "../data/catalog";
import { coverOf } from "../lib/color";
import { formatTime, pluralize } from "../lib/format";
import { store, useStore } from "../state/store";
import { ArtistBubble, PlaylistCard, TrackCard } from "../components/Cards";

function SectionHead({ title, subtitle, action }: { title: string; subtitle?: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="shelf-head">
      <div>
        <h2 className="shelf-title">{title}</h2>
        {subtitle && <p className="shelf-sub">{subtitle}</p>}
      </div>
      {action && (
        <button type="button" className="shelf-more" onClick={action.onClick}>
          {action.label} <ChevronRight size={15} />
        </button>
      )}
    </div>
  );
}

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return "Still up?";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export function HomeView() {
  const current = useStore((state) => state.current);
  const playing = useStore((state) => state.playing);
  const history = useStore((state) => state.history);
  const playlists = useStore((state) => state.playlists);
  const localTracks = useStore((state) => state.localTracks);
  const likes = useStore((state) => state.likes);
  const accent = useStore((state) => state.accent);
  const historySource = useStore((state) => state.historySource);
  const account = useStore((state) => state.account);
  const accountToken = useStore((state) => state.accountToken);
  const accountHistory = useStore((state) => state.accountHistory);

  // Home mirrors the signed-in YouTube account's watch history only while a Google session is live.
  const mirror = historySource === "youtube" && Boolean(account && accountToken);

  useEffect(() => {
    if (mirror) store.ensureAccountHistory();
  }, [mirror]);

  const featured = current || store.track("yt:5UZ4V16d8eU") || CATALOG_TRACKS[0];

  const recent = useMemo(
    () => history.map((entry) => store.track(entry.trackId)).filter((track): track is NonNullable<typeof track> => Boolean(track)).slice(0, 14),
    [history],
  );

  const mirrorSections = useMemo(
    () =>
      mirror
        ? accountHistory.sections.slice(0, 5).map((section) => ({
            label: section.label,
            tracks: section.tracks.slice(0, 14),
          }))
        : [],
    [mirror, accountHistory.sections],
  );

  const mirrorTracks = mirrorSections[0]?.tracks || [];
  const hasRecent = mirror ? mirrorTracks.length > 0 : recent.length > 0;
  const startShelf = mirror
    ? mirrorTracks
    : recent.length > 0
      ? recent
      : store.tracks(STARTER_IDS);

  const lateNight = store.tracks([
    "yt:DdI598gKkKw",
    "yt:4VX1P_X5ZvA",
    "yt:DJCB1ZlseJ8",
    "yt:uxTdTaNIUxo",
    "yt:LBt60dfwEBY",
    "yt:9cHbvRUALrc",
    "yt:Gt2wnz7oTwo",
    "yt:EuI_H3K44QA",
  ]);

  const brightSide = store.tracks([
    "yt:kIft-LUHHVA",
    "yt:VZ-oGLluGAc",
    "yt:FzH8p8hhxLA",
    "yt:WKZO-CWeOVA",
    "yt:ZqSlV5LmrTg",
    "yt:V6TEcoNUmc8",
    "yt:m9SMT5ipbxk",
    "yt:TvY9hsuaOGo",
  ]);

  const artists = useMemo(() => {
    const map = new Map<string, typeof localTracks>();
    for (const track of store.allTracks()) {
      const name = primaryArtist(track.artist);
      const list = map.get(name) || [];
      list.push(track);
      map.set(name, list);
    }
    return Array.from(map.entries())
      .filter(([, tracks]) => tracks.length > 0)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 10);
  }, [localTracks, likes]);

  const heroContext = startShelf.length > 0 ? startShelf : featured ? [featured] : [];
  const featuredIsCurrent = Boolean(current && featured && current.id === featured.id);
  const heroPlaying = featuredIsCurrent && playing;

  return (
    <div className="view home-view" style={{ "--accent-rgb": accent.a, "--accent-2-rgb": accent.b } as CSSProperties}>
      <header className="home-greeting">
        <span className="eyebrow">{greeting()}</span>
        <h1 className="display">
          Your music, <em>in glass.</em>
        </h1>
      </header>

      {featured && (
        <section className="hero" aria-label="Featured">
          <div className="hero-bg" style={{ backgroundImage: `url("${coverOf(featured)}")` }} aria-hidden="true" />
          <div className="hero-veil" aria-hidden="true" />
          <div className="hero-copy">
            <span className="hero-pill">
              <Sparkles size={13} />
              {featuredIsCurrent ? "Continue listening" : hasRecent ? `Because you listen to ${primaryArtist(featured.artist)}` : "Start here — a few favourites from the catalog"}
            </span>
            <h2 className="hero-title">{featured.title}</h2>
            <p className="hero-sub">
              {featured.artist}
              {featured.album ? ` · ${featured.album}` : ""}
              {featured.duration > 0 ? ` · ${formatTime(featured.duration)}` : ""}
            </p>
            <div className="hero-actions">
              <button
                type="button"
                className="btn-primary btn-lg"
                onClick={() => {
                  if (featuredIsCurrent) store.togglePlay();
                  else store.play(featured, heroContext);
                }}
              >
                {heroPlaying ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
                {heroPlaying ? "Pause" : featuredIsCurrent ? "Resume" : hasRecent ? "Keep listening" : "Play featured"}
              </button>
              <button type="button" className="glass-chip glass-chip-lg" onClick={() => store.navigate({ view: "now" })}>
                Open player
              </button>
            </div>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="hero-art-card">
              <img src={coverOf(featured)} alt="" draggable={false} />
            </div>
          </div>
        </section>
      )}

      {mirror ? (
        mirrorSections.length > 0 ? (
          mirrorSections.map((section, index) => (
            <section key={`${section.label}-${index}`} className="shelf" aria-label={index === 0 ? "Recently played" : section.label}>
              <SectionHead
                title={index === 0 ? "Recently played" : section.label}
                subtitle={index === 0 && section.label ? `${section.label} · from your YouTube account` : "From your YouTube account"}
                action={index === 0 ? { label: "History settings", onClick: () => store.setOverlay("settings", true) } : undefined}
              />
              <div className="card-rail">
                {section.tracks.map((track) => (
                  <TrackCard key={track.id} track={track} context={section.tracks} />
                ))}
              </div>
            </section>
          ))
        ) : (
          <section className="shelf" aria-label="Recently played">
            <SectionHead
              title="Recently played"
              subtitle="From your YouTube account"
              action={{ label: "History settings", onClick: () => store.setOverlay("settings", true) }}
            />
            {accountHistory.status === "error" ? (
              <div className="shelf-note" role="status">
                <AlertCircle size={16} />
                <span>{accountHistory.message || "Couldn't load your YouTube history."}</span>
                <button type="button" className="glass-chip glass-chip-sm" onClick={() => void store.loadAccountHistory(true)}>
                  <RefreshCw size={13} /> Retry
                </button>
              </div>
            ) : accountHistory.status === "ready" ? (
              <div className="shelf-note">
                <span>No songs in your YouTube watch history yet. Play some music on YouTube and it'll appear here.</span>
              </div>
            ) : (
              <div className="shelf-note" role="status">
                <span className="spinner" aria-hidden="true" />
                <span>Reading your YouTube history…</span>
              </div>
            )}
          </section>
        )
      ) : (
        <section className="shelf" aria-label={recent.length > 0 ? "Recently played" : "Start here"}>
          <SectionHead
            title={recent.length > 0 ? "Recently played" : "Start here"}
            subtitle={recent.length > 0 ? "Pick up where you left off" : "Fresh picks from the catalog to get you going"}
          />
          <div className="card-rail">
            {startShelf.map((track) => (
              <TrackCard key={track.id} track={track} context={startShelf} />
            ))}
          </div>
        </section>
      )}

      <section className="shelf" aria-label="Made for you">
        <SectionHead
          title="Made for you"
          subtitle="Playlists that live in your library"
          action={{ label: "New playlist", onClick: () => store.setOverlay("newPlaylist", true) }}
        />
        <div className="card-rail card-rail-playlists">
          {playlists.map((playlist) => (
            <PlaylistCard key={playlist.id} playlist={playlist} />
          ))}
        </div>
      </section>

      <section className="shelf" aria-label="Late night, low light">
        <SectionHead title="Late night, low light" subtitle="Slow tempos, soft edges" />
        <div className="card-rail">
          {lateNight.map((track) => (
            <TrackCard key={track.id} track={track} context={lateNight} />
          ))}
        </div>
      </section>

      <section className="shelf" aria-label="Bright side">
        <SectionHead title="Bright side" subtitle="Big hooks for windows-down listening" />
        <div className="card-rail">
          {brightSide.map((track) => (
            <TrackCard key={track.id} track={track} context={brightSide} />
          ))}
        </div>
      </section>

      {artists.length > 0 && (
        <section className="shelf" aria-label="Artists in your orbit">
          <SectionHead title="Artists in your orbit" subtitle="Tap a face to open the artist page" />
          <div className="card-rail card-rail-artists">
            {artists.map(([name, tracks]) => (
              <ArtistBubble key={name} name={name} tracks={tracks} />
            ))}
          </div>
        </section>
      )}

      {localTracks.length > 0 && (
        <section className="shelf" aria-label="From your files">
          <SectionHead
            title="From your files"
            subtitle={`${pluralize(localTracks.length, "local track")} on this device`}
            action={{ label: "Open library", onClick: () => store.navigate({ view: "library" }) }}
          />
          <div className="card-rail">
            {localTracks.slice(0, 12).map((track) => (
              <TrackCard key={track.id} track={track} context={localTracks} subtitle="Local file" />
            ))}
          </div>
        </section>
      )}

      <section className="home-cta" aria-label="Search">
        <div>
          <span className="eyebrow">Looking for something?</span>
          <h2 className="shelf-title">Search all of YouTube Music, or dig into your own library.</h2>
        </div>
        <div className="home-cta-actions">
          <button type="button" className="glass-chip glass-chip-lg" onClick={() => store.navigate({ view: "search" })}>
            <Search size={16} /> Search music
          </button>
          <button type="button" className="glass-chip glass-chip-lg" onClick={() => store.navigate({ view: "liked" })}>
            <Heart size={16} /> Liked songs · {likes.length}
          </button>
        </div>
      </section>
    </div>
  );
}
