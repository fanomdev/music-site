declare module "jsmediatags" {
  interface TagResult {
    title?: string;
    artist?: string;
    album?: string;
    picture?: { data: number[] | Uint8Array; format: string };
  }
  interface Callbacks {
    onSuccess: (result: { tags?: TagResult }) => void;
    onError?: (error: unknown) => void;
  }
  const jsmediatags: { read(file: Blob | File, callbacks: Callbacks): void };
  export = jsmediatags;
}
