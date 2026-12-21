import { useEffect, useState } from "react";
import type { LyricsResult, Track } from "../types";
import { fetchLyrics, emptyLyrics } from "../lib/lyrics";
import { store, useStore } from "../state/store";

export interface LyricsState {
  status: "idle" | "loading" | "ready" | "error";
  result?: LyricsResult;
  error?: string;
  /** Track + provider the state was loaded for, so a switch never shows the previous source. */
  key?: string | null;
}

/**
 * Lyrics for a track: cached results resolve instantly, otherwise the local-then-remote
 * chain in lib/lyrics runs once per track and lyrics provider. Unmounting simply ignores
 * the late answer.
 */
export function useLyrics(track: Track | null): LyricsState {
  const trackId = track?.id ?? null;
  const lyricsProvider = useStore((state) => state.lyricsProvider);
  const key = trackId ? `${trackId}::${lyricsProvider}` : null;
  const [state, setState] = useState<LyricsState>(() => {
    const cached = store.peekLyrics(trackId);
    return cached ? { status: "ready", result: cached, key } : { status: trackId ? "loading" : "idle", key };
  });

  useEffect(() => {
    if (!track || !key) {
      setState({ status: "idle", key: null });
      return;
    }
    const cached = store.peekLyrics(track.id);
    if (cached) {
      setState({ status: "ready", result: cached, key });
      return;
    }
    let alive = true;
    setState({ status: "loading", key });
    store
      .getLyrics(track, (item) => fetchLyrics(item, lyricsProvider))
      .then((result) => {
        if (alive) setState({ status: "ready", result, key });
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setState({
          status: "error",
          result: { ...emptyLyrics("Lyrics unavailable"), provider: "none" },
          error: error instanceof Error ? error.message : "Lyrics lookup failed.",
          key,
        });
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, trackId, track?.artist, track?.title, track?.duration, lyricsProvider]);

  // A new track or provider is loading until its own result arrives.
  if (state.key !== key) return { status: trackId ? "loading" : "idle", key };
  return state;
}
