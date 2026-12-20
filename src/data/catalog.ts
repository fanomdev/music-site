import type { Playlist, Track } from "../types";

/* ------------------------------------------------------------------ */
/* Online catalog — tracks known to resolve through the local server   */
/* ------------------------------------------------------------------ */

type Seed = [videoId: string, title: string, artist: string, album: string, duration: string];

const SEEDS: Seed[] = [
  ["5UZ4V16d8eU", "Shelter", "Porter Robinson & Madeon", "Shelter", "3:39"],
  ["r7zTKRonHXM", "Closer (feat. Halsey)", "The Chainsmokers", "Collage", "4:06"],
  ["owTWCbq_nSk", "Something Just Like This", "The Chainsmokers & Coldplay", "Something Just Like This", "4:08"],
  ["CpTr4USXjQw", "Don't Let Me Down (feat. Daya)", "The Chainsmokers", "Collage", "3:29"],
  ["WKZO-CWeOVA", "BIRDS OF A FEATHER", "Billie Eilish", "HIT ME HARD AND SOFT", "3:31"],
  ["MMfpp0-lnw4", "lovely", "Billie Eilish & Khalid", "lovely", "3:21"],
  ["khnokW3Mw24", "Instant Crush (feat. Julian Casablancas)", "Daft Punk & Julian Casablancas", "Random Access Memories", "5:38"],
  ["4D7u5KF7SP8", "Get Lucky (feat. Pharrell Williams and Nile Rodgers)", "Daft Punk, Pharrell Williams & Nile Rodgers", "Random Access Memories", "6:10"],
  ["PvM79DJ2PmM", "The Less I Know The Better", "Tame Impala", "Currents", "3:37"],
  ["BwmzXTjDt7A", "A Moment Apart", "ODESZA", "A Moment Apart", "3:55"],
  ["Gt2wnz7oTwo", "Innerbloom", "RÜFÜS DU SOL", "Bloom", "9:39"],
  ["EuI_H3K44QA", "Never Be Like You (feat. Kai)", "Flume", "Skin", "3:55"],
  ["LBt60dfwEBY", "No Surprises", "Radiohead", "OK Computer", "3:50"],
  ["9cHbvRUALrc", "Pink + White", "Frank Ocean", "Blonde", "3:05"],
  ["ZqSlV5LmrTg", "Snooze", "SZA", "SOS", "3:22"],
  ["kIft-LUHHVA", "Espresso", "Sabrina Carpenter", "Short n' Sweet", "2:56"],
  ["VZ-oGLluGAc", "Good Luck, Babe!", "Chappell Roan", "Good Luck, Babe!", "3:39"],
  ["FzH8p8hhxLA", "Apple", "Charli xcx", "BRAT", "2:32"],
  ["uxTdTaNIUxo", "Avril 14th", "Aphex Twin", "Drukqs", "2:06"],
  ["c44EyEEBrX0", "Morning Glory", "Mariya Takeuchi", "Expressions (RCA Version)", "3:25"],
  ["DJCB1ZlseJ8", "Show Me How", "Men I Trust", "Show Me How", "3:36"],
  ["DdI598gKkKw", "Apocalypse", "Cigarettes After Sex", "Cigarettes After Sex", "4:51"],
  ["4VX1P_X5ZvA", "Space Song", "Beach House", "Depression Cherry", "5:21"],
  ["V6TEcoNUmc8", "Ditto", "NewJeans", "NewJeans 'OMG'", "3:06"],
  ["m9SMT5ipbxk", "アイドル", "YOASOBI", "アイドル", "3:34"],
  ["h8DeZSB2o-c", "From The Start", "Laufey", "Bewitched", "2:50"],
  ["EZE62LpaqHg", "See You Again (feat. Kali Uchis)", "Tyler, The Creator", "Flower Boy", "3:01"],
  ["TvY9hsuaOGo", "places to be", "Fred again.., Anderson .Paak & CHIKA", "ten days", "3:45"],
  ["Vq8hpdMm8QM", "Gonna Be Good (Live Edit)", "Madeon", "Gonna Be Good (Live Edit)", "4:32"],
];

export function parseClock(text: string): number {
  const parts = text.split(":").map(Number);
  if (parts.some(Number.isNaN)) return 0;
  return parts.reduce((acc, part) => acc * 60 + part, 0);
}

export function makeYoutubeTrack(videoId: string, title: string, artist: string, album = "", duration = 0): Track {
  return {
    id: `yt:${videoId}`,
    videoId,
    title,
    artist: artist || "Unknown artist",
    album,
    duration,
    cover: `/api/cover/${videoId}`,
    source: "youtube",
    audioUrl: `/api/stream/${videoId}`,
  };
}

export const CATALOG_TRACKS: Track[] = SEEDS.map(([videoId, title, artist, album, duration]) =>
  makeYoutubeTrack(videoId, title, artist, album, parseClock(duration)),
);

export const CATALOG_BY_ID = new Map<string, Track>(CATALOG_TRACKS.map((track) => [track.id, track]));

/** Tracks that "Play" starts with when nothing is loaded yet. */
export const STARTER_IDS = [
  "yt:5UZ4V16d8eU",
  "yt:r7zTKRonHXM",
  "yt:4D7u5KF7SP8",
  "yt:WKZO-CWeOVA",
  "yt:DdI598gKkKw",
  "yt:Gt2wnz7oTwo",
  "yt:khnokW3Mw24",
];

/** Look up a track by an 11-character YouTube id — used when the URL carries `?v=`. */
export function catalogTrackByVideo(videoId: string): Track | undefined {
  return CATALOG_TRACKS.find((track) => track.videoId === videoId);
}

/* ------------------------------------------------------------------ */
/* Seed playlists                                                      */
/* ------------------------------------------------------------------ */

function ids(videoIds: string[]): string[] {
  return videoIds.map((id) => `yt:${id}`);
}

export const SEED_PLAYLISTS: Playlist[] = [
  {
    id: "seed:liquid-frequencies",
    name: "Liquid Frequencies",
    description: "Electronic warmth — glittering synths and long horizons.",
    accent: "#6fd3ff",
    createdAt: 1_700_000_000_001,
    trackIds: ids([
      "5UZ4V16d8eU",
      "BwmzXTjDt7A",
      "Gt2wnz7oTwo",
      "EuI_H3K44QA",
      "khnokW3Mw24",
      "4D7u5KF7SP8",
      "Vq8hpdMm8QM",
      "TvY9hsuaOGo",
    ]),
  },
  {
    id: "seed:slow-sunday",
    name: "Slow Sunday",
    description: "Soft focus: piano, breath and open windows.",
    accent: "#f3c56b",
    createdAt: 1_700_000_000_002,
    trackIds: ids([
      "uxTdTaNIUxo",
      "DJCB1ZlseJ8",
      "DdI598gKkKw",
      "4VX1P_X5ZvA",
      "LBt60dfwEBY",
      "9cHbvRUALrc",
      "h8DeZSB2o-c",
      "c44EyEEBrX0",
    ]),
  },
  {
    id: "seed:front-row",
    name: "Front Row",
    description: "Big hooks, bright choruses, windows down.",
    accent: "#ff6f91",
    createdAt: 1_700_000_000_003,
    trackIds: ids([
      "kIft-LUHHVA",
      "VZ-oGLluGAc",
      "FzH8p8hhxLA",
      "WKZO-CWeOVA",
      "ZqSlV5LmrTg",
      "V6TEcoNUmc8",
      "m9SMT5ipbxk",
      "r7zTKRonHXM",
      "owTWCbq_nSk",
      "CpTr4USXjQw",
      "MMfpp0-lnw4",
      "PvM79DJ2PmM",
      "EZE62LpaqHg",
    ]),
  },
];

/* ------------------------------------------------------------------ */
/* Artist helpers                                                      */
/* ------------------------------------------------------------------ */

/** "Daft Punk, Pharrell Williams & Nile Rodgers" → "Daft Punk". */
export function primaryArtist(artist: string): string {
  return artist.split(/\s*(?:,|&|feat\.|ft\.|x)\s*/i)[0].trim() || artist;
}

export const ARTIST_ACCENTS = [
  "#ffb36b",
  "#7cc8ff",
  "#ff7a9c",
  "#9be08a",
  "#d3a4ff",
  "#ffd166",
  "#6ee7d8",
  "#ff9d6e",
];

export function hashString(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}

export function artistAccent(name: string): string {
  return ARTIST_ACCENTS[hashString(name) % ARTIST_ACCENTS.length];
}
