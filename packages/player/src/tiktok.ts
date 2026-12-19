// @js-stack/player/tiktok: the TikTok provider, on TikTok's official embed player
// (https://www.tiktok.com/player/v1/<id>) and its postMessage API.
//   import { tiktok } from "@js-stack/player/tiktok";
//   createPlayer(element).use(tiktok()).load("https://www.tiktok.com/@user/video/7234567890123456789");
import { PlayerError } from "./errors";
import type { PlayerErrorCode } from "./errors";
import type { PlayerProvider, PlayerState } from "./types";

/** The origin of TikTok's embed player: commands go to it, and only its messages are read. */
export const TIKTOK_ORIGIN = "https://www.tiktok.com";

const STATES: Record<number, Exclude<PlayerState, "loading">> = {
  [-1]: "unstarted",
  0: "ended",
  1: "playing",
  2: "paused",
  3: "buffering",
};

const ERRORS: Record<number, [PlayerErrorCode, string]> = {
  1001: ["not-found", "was not found (wrong id, removed or private)"],
  2001: ["load", "could not be served by TikTok"],
  3001: ["playback", "failed while playing"],
  3002: ["autoplay", "could not autoplay: the browser blocked it (start muted, or play after a key press)"],
};

const URL_ID =
  /^(?:https?:)?\/\/(?:[\w-]+\.)?tiktok\.com\/(?:@[^/?#]+\/(?:video|photo)\/|player\/v1\/|embed\/(?:v2\/)?|v\/)(\d+)/;

/**
 * The TikTok plugin: TikTok's official embed player in an iframe
 * (`https://www.tiktok.com/player/v1/<id>`), driven with its postMessage API. Reads
 * `tiktok.com/@user/video/<id>`, `/player/v1/<id>` and `/embed/v2/<id>` URLs, and takes a post id
 * as `{ provider: "tiktok", id }`. Short links (`vm.tiktok.com/...`) need a redirect to be read
 * first. The embed player cannot set the volume (only mute), and `start` is a seek once it is ready.
 */
export function tiktok(): PlayerProvider {
  return TIKTOK;
}

const TIKTOK: PlayerProvider = {
  name: "tiktok",
  label: "TikTok",
  capabilities: { volume: false, time: true, start: true, loop: true },
  parse(url) {
    const match = URL_ID.exec(url);
    return match ? match[1] : undefined;
  },
  mount(ctx) {
    const { id, options } = ctx;
    const params: Record<string, string | number> = {
      autoplay: options.autoplay ? 1 : 0,
      controls: options.controls ? 1 : 0,
      loop: options.loop ? 1 : 0,
      rel: 0,
    };
    for (const key in options.params) params[key] = options.params[key];
    const query = Object.keys(params)
      .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`)
      .join("&");

    const frame = document.createElement("iframe");
    frame.src = `${TIKTOK_ORIGIN}/player/v1/${encodeURIComponent(id)}?${query}`;
    frame.title = "TikTok video";
    frame.allow = "autoplay; fullscreen; encrypted-media; picture-in-picture";
    frame.tabIndex = -1;
    frame.style.cssText = "width:100%;height:100%;border:0";

    let ready = false;
    const send = (type: string, value?: number) => {
      const target = frame.contentWindow;
      if (target) target.postMessage({ type, value, "x-tiktok-player": true }, TIKTOK_ORIGIN);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== TIKTOK_ORIGIN || event.source !== frame.contentWindow) return;
      let data = event.data;
      if (typeof data === "string") {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (!data || !data["x-tiktok-player"]) return;
      const value = data.value;
      switch (data.type) {
        case "onPlayerReady":
          if (ready) return;
          ready = true;
          // The embed has no start or initial-mute parameter that leaves the volume usable.
          if (options.muted) send("mute");
          if (options.start) send("seekTo", options.start);
          ctx.ready(frame);
          return;
        case "onStateChange":
          if (STATES[value]) ctx.state(STATES[value]);
          return;
        case "onCurrentTime":
          if (value) ctx.time({ currentTime: Number(value.currentTime) || 0, duration: Number(value.duration) || 0 });
          return;
        case "onMute":
          ctx.muted(!!value);
          return;
        case "onPlayerError": {
          const code = value && Number(value.errorCode);
          const [kind, why] = ERRORS[code] || [
            "unknown",
            `failed with TikTok error ${code} (${value && value.errorType})`,
          ];
          ctx.error(new PlayerError(kind, `TikTok video "${id}" ${why}.`, "tiktok", value));
        }
      }
    };
    window.addEventListener("message", onMessage);
    ctx.container.appendChild(frame);

    return {
      play: () => send("play"),
      pause: () => send("pause"),
      seek: (seconds) => send("seekTo", seconds),
      mute: () => send("mute"),
      unmute: () => send("unMute"),
      // No volume command in the embed's API: capabilities.volume is false, so this is never called.
      setVolume() {},
      destroy() {
        window.removeEventListener("message", onMessage);
        frame.remove();
      },
    };
  },
};
