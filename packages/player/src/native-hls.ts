// @js-stack/player/native-hls: HLS streams with the browser's or the TV's own player, with no library, and
// on LG webOS TVs with a chosen start bitrate. Use it in place of `hls()` on the platforms you choose:
//   import { hls } from "@js-stack/player/hls";
//   import { isWebOS, nativeHls } from "@js-stack/player/native-hls";
//   createPlayer(element).use(isWebOS() ? nativeHls({ startBitrate: 2240000 }) : hls()).load(url);
import type { PlayerProvider } from "./types";
import { MEDIA_ERRORS, urlWith, videoProvider } from "./video";

/** Options of `nativeHls()`. */
export interface NativeHlsOptions {
  /**
   * The bitrate the stream starts at, in bits per second (`2240000`). Only for LG webOS TVs (webOS 3.0 and
   * later), whose player then adapts as usual. Without it, and on every other platform, the player chooses.
   */
  startBitrate?: number;
}

/** Whether the page runs on an LG webOS TV, by its user agent (`Web0S`, with a zero). */
export function isWebOS(): boolean {
  return /Web0S/.test(navigator.userAgent);
}

/**
 * The native HLS plugin, with these options. Reads http(s) `.m3u8` URLs and plays them with the `<video>`
 * alone, also where there is Media Source. Its name is `hls`, like the plugin of `@js-stack/player/hls`: a
 * source `{ provider: "hls", id }` works with either, and the one added last is used.
 */
export function nativeHls(options: NativeHlsOptions = {}): PlayerProvider {
  return videoProvider("hls", "HLS", urlWith(/\.m3u8$/i), (video, ctx, fail) => {
    const start = options.startBitrate;
    if (!start || !isWebOS()) {
      video.src = ctx.id;
      return;
    }
    // webOS reads its media options only from the type of a <source>.
    const media = { option: { adaptiveStreaming: { bps: { start } } } };
    const source = document.createElement("source");
    source.src = ctx.id;
    source.type = `application/vnd.apple.mpegurl;mediaOption=${encodeURIComponent(JSON.stringify(media))}`;
    // A failed load is an `error` event of the <source>: it does not bubble, and `video.error` stays null.
    // It is what a failed `video.src` reports as media error 4.
    const onError = (event: Event) => fail(MEDIA_ERRORS[4][0], MEDIA_ERRORS[4][1], event);
    source.addEventListener("error", onError);
    video.appendChild(source);
    return () => {
      source.removeEventListener("error", onError);
      source.remove();
    };
  });
}
