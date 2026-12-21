import type { ReactNode } from "react";
import { Download, Heart, HeartOff, ListEnd, ListPlus, ListStart, MoreHorizontal, Trash2, UserRound } from "lucide-react";
import type { Track } from "../types";
import { store } from "../state/store";
import { downloadTrack } from "../lib/download";
import { ActionMenu, type MenuAction } from "./ActionMenu";

interface TrackMenuProps {
  track: Track;
  /** Extra actions, e.g. "Remove from this playlist". */
  extra?: MenuAction[];
  /** Remove local file from the library (shown for imported files). */
  allowLocalRemove?: boolean;
  trigger?: ReactNode;
  className?: string;
  triggerClassName?: string;
}

export function TrackMenu({ track, extra = [], allowLocalRemove, trigger, className, triggerClassName }: TrackMenuProps) {
  const liked = store.isLiked(track.id);
  const actions: MenuAction[] = [
    { label: "Play next", icon: <ListStart size={16} />, onSelect: () => store.playNext(track) },
    { label: "Add to queue", icon: <ListEnd size={16} />, onSelect: () => store.addToQueue(track) },
    { label: "Add to playlist…", icon: <ListPlus size={16} />, onSelect: () => store.openPlaylistPicker(track.id) },
    { label: "Download", icon: <Download size={16} />, onSelect: () => void downloadTrack(track) },
    {
      label: liked ? "Remove from Liked songs" : "Add to Liked songs",
      icon: liked ? <HeartOff size={16} /> : <Heart size={16} />,
      onSelect: () => store.toggleLike(track),
    },
    { label: "Go to artist", icon: <UserRound size={16} />, onSelect: () => store.openArtist(track.artist), separatorBefore: true },
    ...extra,
  ];
  if (allowLocalRemove && track.source === "local") {
    actions.push({
      label: "Remove from library",
      icon: <Trash2 size={16} />,
      danger: true,
      separatorBefore: true,
      onSelect: () => store.removeLocalTrack(track.id),
    });
  }
  return (
    <ActionMenu
      actions={actions}
      label={`More options for ${track.title}`}
      trigger={trigger ?? <MoreHorizontal size={18} />}
      className={className}
      triggerClassName={triggerClassName}
      title={track.title}
    />
  );
}
