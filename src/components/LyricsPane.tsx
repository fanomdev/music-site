import { useEffect, useMemo, useRef } from "react";
import { MicVocal, RefreshCw } from "lucide-react";
import { LYRICS_PROVIDER_LABEL } from "../types";
import type { LyricLine, Track } from "../types";
import { activeLineIndex } from "../lib/lyrics";
import { cx } from "../lib/format";
import { store, useStore } from "../state/store";
import { useLyrics } from "../hooks/useLyrics";

interface LyricsPaneProps {
  track: Track | null;
  align?: "left" | "center";
  /** `full` fills the view (Now Playing lyrics tab); `side` is a companion panel. */
  variant?: "full" | "side";
  className?: string;
  onSeek?: () => void;
}

const SYNC_LABEL: Record<string, string> = {
  word: "Word-synced",
  line: "Line-synced",
  plain: "Plain text",
  none: "",
};

function syncLabel(result: { sync: string; providerLabel: string; local?: boolean }): string {
  const kind = SYNC_LABEL[result.sync] || "";
  if (result.local) return `${kind} · ${result.providerLabel}`;
  return kind ? `${kind} · ${result.providerLabel}` : result.providerLabel;
}

export function LyricsPane({ track, align = "left", variant = "side", className, onSeek }: LyricsPaneProps) {
  const { status, result, error } = useLyrics(track);
  const lyricsProvider = useStore((state) => state.lyricsProvider);
  const currentTime = useStore((state) => state.currentTime);
  const duration = useStore((state) => state.duration);
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLDivElement>(null);
  const holdUntilRef = useRef(0);
  const lastActiveRef = useRef(-1);
  const lastTrackRef = useRef<string | null>(null);

  const lines: LyricLine[] = result?.lines || [];
  const timed = Boolean(result && (result.sync === "line" || result.sync === "word") && lines.length > 0);

  // Slowed / sped-up uploads are a different length from the recording the lyric timestamps were
  // written for. Map playback time onto the lyric source's timeline by their duration ratio so
  // lines and words stay in step (e.g. a 1.25x-long "slowed + reverb" version scales by 1.25).
  const lyricDuration = result?.duration && result.duration > 0 ? result.duration : 0;
  const playbackDuration = duration > 0 ? duration : track?.duration && track.duration > 0 ? track.duration : 0;
  const rawScale = lyricDuration > 0 && playbackDuration > 0 ? playbackDuration / lyricDuration : 1;
  const timeScale = rawScale >= 0.5 && rawScale <= 2.5 && Math.abs(rawScale - 1) >= 0.03 ? rawScale : 1;
  const positionMs = (currentTime * 1000) / timeScale;
  const activeIndex = useMemo(() => (timed ? activeLineIndex(lines, positionMs) : -1), [timed, lines, positionMs]);

  // A new track starts from the top.
  useEffect(() => {
    if (lastTrackRef.current !== (track?.id || null)) {
      lastTrackRef.current = track?.id || null;
      lastActiveRef.current = -1;
      holdUntilRef.current = 0;
      scrollRef.current?.scrollTo({ top: 0 });
    }
  }, [track?.id]);

  // Keep the active line near the middle of the pane, unless the listener is browsing.
  useEffect(() => {
    if (!timed || activeIndex < 0) return;
    if (activeIndex === lastActiveRef.current) return;
    lastActiveRef.current = activeIndex;
    if (Date.now() < holdUntilRef.current) return;
    const container = scrollRef.current;
    const element = activeRef.current;
    if (!container || !element) return;
    const target = element.offsetTop - container.clientHeight / 2 + element.clientHeight / 2;
    container.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
  }, [activeIndex, timed]);

  const holdAutoScroll = () => {
    holdUntilRef.current = Date.now() + 5000;
  };

  if (!track) {
    return (
      <div className={cx("lyrics-pane", `lyrics-${variant}`, `align-${align}`, className)}>
        <p className="lyrics-empty">Play something to see its lyrics here.</p>
      </div>
    );
  }

  if (status === "loading" && !result) {
    return (
      <div className={cx("lyrics-pane", `lyrics-${variant}`, `align-${align}`, "is-loading", className)} role="status" aria-live="polite">
        <div className="lyrics-skeleton" aria-hidden="true">
          {[86, 64, 92, 58, 76, 48].map((width, index) => (
            <span key={index} style={{ width: `${width}%` }} />
          ))}
        </div>
        <p className="lyrics-status">
          <RefreshCw size={14} className="spin" /> Looking for synced lyrics…
        </p>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className={cx("lyrics-pane", `lyrics-${variant}`, `align-${align}`, className)}>
        <div className="lyrics-empty">
          <MicVocal size={26} strokeWidth={1.5} />
          <p>{error || "Lyrics couldn't be loaded right now."}</p>
          <span>Tracks keep playing while lyrics are offline.</span>
        </div>
      </div>
    );
  }

  if (!result || result.sync === "none" || lines.length === 0) {
    return (
      <div className={cx("lyrics-pane", `lyrics-${variant}`, `align-${align}`, className)}>
        <div className="lyrics-empty">
          <MicVocal size={26} strokeWidth={1.5} />
          <p>{result?.instrumental ? "This track is instrumental." : "No lyrics found for this track."}</p>
          <span>
            {track.source === "local"
              ? "Add a matching .lrc file next to the audio and re-import."
              : lyricsProvider === "auto"
                ? "Try another track — lyrics come from six open sources."
                : `No lyrics found on ${LYRICS_PROVIDER_LABEL[lyricsProvider]} — try Auto or another provider in Settings.`}
          </span>
        </div>
      </div>
    );
  }

  if (result.instrumental) {
    return (
      <div className={cx("lyrics-pane", `lyrics-${variant}`, `align-${align}`, className)}>
        <div className="lyrics-empty">
          <MicVocal size={26} strokeWidth={1.5} />
          <p>Instrumental</p>
          <span>{syncLabel(result)}</span>
        </div>
      </div>
    );
  }

  const handleSeek = (line: LyricLine) => {
    if (!timed) return;
    store.seek((line.time * timeScale) / 1000);
    onSeek?.();
  };

  return (
    <div className={cx("lyrics-pane", `lyrics-${variant}`, `align-${align}`, timed ? "is-timed" : "is-plain", className)}>
      <div
        ref={scrollRef}
        className="lyrics-scroll"
        onWheel={holdAutoScroll}
        onTouchMove={holdAutoScroll}
        onPointerDown={holdAutoScroll}
        tabIndex={0}
        aria-label={`Lyrics for ${track.title}`}
      >
        <div className="lyrics-spacer" aria-hidden="true" />
        {lines.map((line, index) => {
          const isActive = timed && index === activeIndex;
          const isPast = timed && index < activeIndex;
          const lineMs = line.time;
          const content = line.words && line.words.length > 0 ? (
            line.words.map((word, wordIndex) => {
              const sung = positionMs >= word.time;
              const singing = isActive && sung && (word.endTime ? positionMs < word.endTime : true);
              const needsSpace = wordIndex < line.words!.length - 1 && !/\s$/.test(word.text);
              return (
                <span key={wordIndex} className={cx("lyric-word", sung && "is-sung", singing && "is-singing")}>
                  {word.text}
                  {needsSpace ? " " : ""}
                </span>
              );
            })
          ) : (
            line.text
          );

          const className = cx("lyric-line", isActive && "is-active", isPast && "is-past", line.instrumental && "is-instrumental");

          if (!timed) {
            return (
              <div key={`${lineMs}-${index}`} className={cx(className, "lyric-line-static")}>
                {line.text}
              </div>
            );
          }
          return (
            <div
              key={`${lineMs}-${index}`}
              ref={isActive ? activeRef : undefined}
              className={className}
              role="button"
              tabIndex={isActive ? 0 : -1}
              aria-current={isActive ? "true" : undefined}
              onClick={() => handleSeek(line)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  handleSeek(line);
                }
              }}
            >
              {content}
            </div>
          );
        })}
        <div className="lyrics-spacer" aria-hidden="true" />
      </div>

      <div className="lyrics-foot">
        <span className="lyrics-provider">
          <MicVocal size={13} /> {syncLabel(result)}
        </span>
        {timed && <span className="lyrics-hint">Tap a line to jump there</span>}
        {result.sync === "plain" && duration > 0 && <span className="lyrics-hint">Not time-synced</span>}
      </div>
    </div>
  );
}
