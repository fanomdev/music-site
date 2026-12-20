import { useEffect, useState } from "react";
import { AudioLines } from "lucide-react";
import type { Track } from "../types";
import { coverOf } from "../lib/color";
import { cx } from "../lib/format";

interface CoverProps {
  track: Pick<Track, "title" | "artist" | "cover" | "localCoverUrl">;
  className?: string;
  /** Above-the-fold art (player) loads eagerly. */
  eager?: boolean;
  alt?: string;
}

/** Square cover art with a tasteful fallback when a track has no artwork. */
export function Cover({ track, className, eager, alt }: CoverProps) {
  const src = coverOf(track);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div className={cx("cover", "cover-fallback", className)} aria-hidden={alt ? undefined : true} role={alt ? "img" : undefined} aria-label={alt}>
        <span className="cover-fallback-mark">
          <AudioLines size={22} strokeWidth={1.6} />
        </span>
      </div>
    );
  }
  return (
    <img
      className={cx("cover", className)}
      src={src}
      alt={alt ?? ""}
      draggable={false}
      decoding="async"
      loading={eager ? "eager" : "lazy"}
      onError={() => setFailed(true)}
    />
  );
}
