// @ffmpeg-installer/ffmpeg ships no types: it exports the path of the ffmpeg binary for this platform.
declare module "@ffmpeg-installer/ffmpeg" {
  export const path: string;
  export const version: string;
}
