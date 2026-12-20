import { useEffect, useState } from "react";
import type { LyricsResult, Track } from "../types";
import { fetchLyrics, emptyLyrics } from "../lib/lyrics";
import { store } from "../state/store";

export interface LyricsState {
  status: "idle" | "loading" | "ready" | "error";
  result?: LyricsResult;
  error?: string;
}

/**
 * Lyrics for a track: cached results resolve instantly, otherwise the local-then-remote
 * chain in lib/lyrics runs once per track. Unmounting simply ignores the late answer.
 */
export function useLyrics(track: Track | null): LyricsState {
  const trackId = track?.id ?? null;
  const [state, setState] = useState<LyricsState>(() => {
    const cached = store.peekLyrics(trackId);
    return cached ? { status: "ready", result: cached } : { status: trackId ? "loading" : "idle" };
  });

  useEffect(() => {
    if (!track) {
      setState({ status: "idle" });
      return;
    }
    const cached = store.peekLyrics(track.id);
    if (cached) {
      setState({ status: "ready", result: cached });
      return;
    }
    let alive = true;
    setState({ status: "loading" });
    store
      .getLyrics(track, (item) => fetchLyrics(item))
      .then((result) => {
        if (alive) setState({ status: "ready", result });
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setState({
          status: "error",
          result: { ...emptyLyrics("Lyrics unavailable"), provider: "none" },
          error: error instanceof Error ? error.message : "Lyrics lookup failed.",
        });
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackId, track?.artist, track?.title, track?.duration]);

  return state;
}
