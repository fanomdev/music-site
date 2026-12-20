import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SearchField } from "glisse";
import { Play, RefreshCw, SearchX, WifiOff } from "lucide-react";
import type { Track } from "../types";
import { makeYoutubeTrack, parseClock } from "../data/catalog";
import { pluralize } from "../lib/format";
import { store, useStore } from "../state/store";
import { TrackCard } from "../components/Cards";
import { TrackList } from "../components/TrackRow";

interface ApiSearchResult {
  videoId: string;
  title: string;
  artist: string;
  album?: string;
  duration?: number;
  durationText?: string;
}

type OnlineState =
  | { status: "idle" }
  | { status: "loading"; query: string }
  | { status: "ready"; query: string; tracks: Track[] }
  | { status: "error"; query: string; message: string };

const SUGGESTIONS = [
  "Porter Robinson Shelter",
  "Daft Punk",
  "Billie Eilish",
  "Tame Impala",
  "Laufey",
  "RÜFÜS DU SOL",
  "YOASOBI",
  "Beach House",
  "Fred again..",
];

const BROWSE_IDS = [
  "yt:5UZ4V16d8eU",
  "yt:r7zTKRonHXM",
  "yt:4D7u5KF7SP8",
  "yt:WKZO-CWeOVA",
  "yt:khnokW3Mw24",
  "yt:Gt2wnz7oTwo",
  "yt:DdI598gKkKw",
  "yt:h8DeZSB2o-c",
  "yt:Vq8hpdMm8QM",
  "yt:ZqSlV5LmrTg",
  "yt:FzH8p8hhxLA",
  "yt:c44EyEEBrX0",
];

function readInitialQuery(): string {
  if (typeof window === "undefined") return "";
  return (new URLSearchParams(window.location.search).get("q") || "").trim();
}

export function SearchView() {
  const [query, setQuery] = useState(readInitialQuery);
  const [online, setOnline] = useState<OnlineState>({ status: "idle" });
  const cacheRef = useRef(new Map<string, Track[]>());
  const abortRef = useRef<AbortController | null>(null);
  const requestSeq = useRef(0);
  const localTracks = useStore((state) => state.localTracks);
  const likes = useStore((state) => state.likes);

  const trimmed = query.trim();

  const localResults = useMemo(() => {
    if (trimmed.length === 0) return [];
    const needle = trimmed.toLowerCase();
    const tokens = needle.split(/\s+/).filter(Boolean);
    return store
      .allTracks()
      .filter((track) => {
        const haystack = `${track.title} ${track.artist} ${track.album}`.toLowerCase();
        return tokens.every((token) => haystack.includes(token));
      })
      .slice(0, 20);
  }, [trimmed, localTracks, likes]);

  const runSearch = useCallback(async (raw: string) => {
    const q = raw.trim();
    if (q.length < 2) {
      setOnline({ status: "idle" });
      return;
    }
    const cached = cacheRef.current.get(q.toLowerCase());
    if (cached) {
      setOnline({ status: "ready", query: q, tracks: cached });
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeq.current;
    setOnline({ status: "loading", query: q });
    try {
      const response = await fetch(`/api/search?q=${encodeURIComponent(q)}&limit=24`, { signal: controller.signal });
      const payload = (await response.json().catch(() => null)) as { results?: ApiSearchResult[]; message?: string } | null;
      if (!response.ok || !payload) throw new Error(payload?.message || "YouTube Music search is not reachable right now.");
      const tracks = (payload.results || []).map((item) =>
        makeYoutubeTrack(item.videoId, item.title, item.artist, item.album || "", Number(item.duration) || parseClock(item.durationText || "")),
      );
      cacheRef.current.set(q.toLowerCase(), tracks);
      if (seq === requestSeq.current) setOnline({ status: "ready", query: q, tracks });
    } catch (error) {
      if ((error as { name?: string })?.name === "AbortError") return;
      if (seq !== requestSeq.current) return;
      setOnline({
        status: "error",
        query: q,
        message: error instanceof Error ? error.message : "YouTube Music search is not reachable right now.",
      });
    }
  }, []);

  // Debounced online lookup + URL sync so searches survive reloads and can be shared locally.
  useEffect(() => {
    const handle = window.setTimeout(() => void runSearch(trimmed), trimmed.length < 2 ? 0 : 420);
    return () => window.clearTimeout(handle);
  }, [trimmed, runSearch]);

  useEffect(() => {
    if (store.getState().route.view !== "search") return;
    const path = trimmed ? `/search?q=${encodeURIComponent(trimmed)}` : "/search";
    window.history.replaceState(null, "", path);
  }, [trimmed]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Pick up a query arriving from elsewhere (e.g. the dock's search shortcut).
  useEffect(() => {
    const onPop = () => {
      const next = readInitialQuery();
      if (next !== trimmed) setQuery(next);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [trimmed]);

  const onlineTracks = online.status === "ready" ? online.tracks : [];
  const browse = store.tracks(BROWSE_IDS);

  return (
    <div className="view search-view">
      <header className="view-head">
        <span className="eyebrow">Search</span>
        <h1 className="display">
          Find your <em>next favourite.</em>
        </h1>
        <p className="view-sub">Your library answers instantly; YouTube Music results stream in from the local server.</p>
      </header>

      <div className="search-bar">
        <SearchField
          className="search-field"
          size="lg"
          placeholder="Songs, artists, albums…"
          value={query}
          onValueChange={setQuery}
          onKeyDown={(event) => {
            if (event.key === "Enter") void runSearch(query);
          }}
          aria-label="Search songs, artists and albums"
        />
      </div>

      {trimmed.length === 0 ? (
        <>
          <section className="search-suggest" aria-label="Suggested searches">
            <span className="eyebrow">Try a search</span>
            <div className="chip-row">
              {SUGGESTIONS.map((suggestion) => (
                <button key={suggestion} type="button" className="glass-chip" onClick={() => setQuery(suggestion)}>
                  {suggestion}
                </button>
              ))}
            </div>
          </section>

          <section className="shelf" aria-label="Browse the catalog">
            <div className="shelf-head">
              <div>
                <h2 className="shelf-title">Browse the catalog</h2>
                <p className="shelf-sub">Pick up any of these — they're ready to stream.</p>
              </div>
            </div>
            <div className="card-grid">
              {browse.map((track) => (
                <TrackCard key={track.id} track={track} context={browse} />
              ))}
            </div>
          </section>
        </>
      ) : (
        <div className="search-results">
          {localResults.length > 0 && (
            <section className="search-section" aria-label="In your library">
              <div className="search-section-head">
                <h2 className="shelf-title">In your library</h2>
                <span className="search-count">{pluralize(localResults.length, "match", "matches")}</span>
              </div>
              <TrackList tracks={localResults} showAlbum showIndex={false} showHeader={false} />
            </section>
          )}

          <section className="search-section" aria-label="From YouTube Music">
            <div className="search-section-head">
              <h2 className="shelf-title">From YouTube Music</h2>
              {online.status === "ready" && onlineTracks.length > 0 && (
                <>
                  <span className="search-count">{pluralize(onlineTracks.length, "song")} for “{online.query}”</span>
                  <button type="button" className="btn-primary btn-sm" onClick={() => store.playQueue(onlineTracks, 0)}>
                    <Play size={15} fill="currentColor" /> Play all
                  </button>
                </>
              )}
            </div>

            {(online.status === "idle" || (online.status === "loading" && online.query !== trimmed)) && trimmed.length < 2 && (
              <p className="empty-note">Keep typing — online search starts at two characters.</p>
            )}

            {online.status === "loading" && (
              <div className="search-skeleton" role="status" aria-live="polite">
                <span className="search-skeleton-label">
                  <RefreshCw size={14} className="spin" /> Searching YouTube Music for “{online.query}”…
                </span>
                {Array.from({ length: 6 }).map((_, index) => (
                  <div key={index} className="skeleton-row" aria-hidden="true">
                    <span className="skeleton skeleton-cover" />
                    <span className="skeleton-lines">
                      <span className="skeleton skeleton-line" style={{ width: `${40 + ((index * 13) % 30)}%` }} />
                      <span className="skeleton skeleton-line is-short" style={{ width: `${22 + ((index * 7) % 16)}%` }} />
                    </span>
                  </div>
                ))}
              </div>
            )}

            {online.status === "error" && (
              <div className="search-error" role="alert">
                <WifiOff size={22} />
                <div>
                  <strong>Online search is taking a break.</strong>
                  <p>{online.message} Your library, likes and local files still work.</p>
                </div>
                <button type="button" className="glass-chip" onClick={() => void runSearch(trimmed)}>
                  <RefreshCw size={14} /> Try again
                </button>
              </div>
            )}

            {online.status === "ready" && onlineTracks.length === 0 && (
              <div className="search-empty">
                <SearchX size={26} />
                <p>No songs on YouTube Music matched “{online.query}”.</p>
                <span>Check the spelling or try an artist name instead.</span>
              </div>
            )}

            {online.status === "ready" && onlineTracks.length > 0 && (
              <TrackList tracks={onlineTracks} context={onlineTracks} showAlbum showIndex showHeader={false} />
            )}
          </section>

          {localResults.length === 0 && online.status !== "loading" && trimmed.length >= 2 && (
            <p className="search-footnote">
              Nothing in your library matches “{trimmed}”. Try a broader artist or album name.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
