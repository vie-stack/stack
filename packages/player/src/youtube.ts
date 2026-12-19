// @js-stack/player/youtube: the YouTube provider, on the official YouTube IFrame Player API.
//   import { youtube } from "@js-stack/player/youtube";
//   createPlayer(element).use(youtube()).load("https://youtu.be/dQw4w9WgXcQ");
import { PlayerError } from "./errors";
import type { PlayerErrorCode } from "./errors";
import type { PlayerProvider, PlayerState } from "./types";

/** The URL of the YouTube IFrame Player API script. */
export const YOUTUBE_API_URL = "https://www.youtube.com/iframe_api";

// The part of the IFrame Player API this provider calls.
interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  setVolume(volume: number): void;
  getCurrentTime(): number;
  getDuration(): number;
  getIframe(): HTMLIFrameElement;
  destroy(): void;
}
interface YTApi {
  Player: new (element: HTMLElement, options: object) => YTPlayer;
}
type YTWindow = Window & { YT?: Partial<YTApi>; onYouTubeIframeAPIReady?: () => void };

let api: Promise<YTApi> | undefined;

/**
 * Load the YouTube IFrame Player API once (the first YouTube player calls it) and resolve with
 * `window.YT`. A failed load can be tried again.
 */
export function loadYouTubeApi(): Promise<YTApi> {
  const w = window as YTWindow;
  if (w.YT && w.YT.Player) return Promise.resolve(w.YT as YTApi);
  if (!api) {
    api = new Promise<YTApi>((resolve, reject) => {
      const previous = w.onYouTubeIframeAPIReady;
      w.onYouTubeIframeAPIReady = () => {
        if (typeof previous === "function") previous();
        resolve(w.YT as YTApi);
      };
      const script = document.createElement("script");
      script.src = YOUTUBE_API_URL;
      script.async = true;
      script.onerror = (event) => {
        api = undefined;
        w.onYouTubeIframeAPIReady = previous;
        script.remove();
        reject(event);
      };
      document.head.appendChild(script);
    });
  }
  return api;
}

const STATES: Record<number, Exclude<PlayerState, "loading">> = {
  [-1]: "unstarted",
  0: "ended",
  1: "playing",
  2: "paused",
  3: "buffering",
  5: "unstarted",
};

function youtubeError(code: number, id: string): PlayerError {
  const [kind, why]: [PlayerErrorCode, string] =
    code === 2 || code === 100
      ? ["not-found", "was not found (wrong id, removed or private)"]
      : code === 101 || code === 150
        ? ["not-embeddable", "is not allowed in embeds by its owner"]
        : code === 152 || code === 153
          ? ["not-embeddable", "was refused by YouTube: the page must be served over HTTP(S) and send a referrer"]
          : code === 5
            ? ["playback", "failed in the HTML5 player"]
            : ["unknown", `failed with YouTube error ${code}`];
  return new PlayerError(kind, `YouTube video "${id}" ${why}.`, "youtube", code);
}

const URL_ID =
  /^(?:https?:)?\/\/(?:[\w-]+\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/|v\/)?([\w-]{11})(?:[?&#/]|$)/;

/**
 * The YouTube plugin: the official IFrame Player API (`https://www.youtube.com/iframe_api`),
 * loaded the first time a YouTube player is created. Reads `youtube.com/watch?v=`, `youtu.be/`,
 * `/embed/`, `/shorts/` and `/live/` URLs, and takes an 11-character video id (a TMDB trailer's
 * `key`) as `{ provider: "youtube", id }`.
 */
export function youtube(): PlayerProvider {
  return YOUTUBE;
}

const YOUTUBE: PlayerProvider = {
  name: "youtube",
  label: "YouTube",
  capabilities: { volume: true, time: true, start: true, loop: true },
  parse(url) {
    const match = URL_ID.exec(url);
    return match ? match[1] : undefined;
  },
  mount(ctx) {
    const { id, options } = ctx;
    const holder = document.createElement("div");
    ctx.container.appendChild(holder);
    const playerVars: Record<string, string | number> = {
      autoplay: options.autoplay ? 1 : 0,
      mute: options.muted ? 1 : 0,
      controls: options.controls ? 1 : 0,
      playsinline: 1,
      rel: 0,
      // The page handles keys; the embed's own shortcuts would fight the remote.
      disablekb: 1,
      iv_load_policy: 3,
    };
    if (options.start) playerVars.start = Math.floor(options.start);
    // The IFrame API loops only a playlist: a playlist of this one video.
    if (options.loop) {
      playerVars.loop = 1;
      playerVars.playlist = id;
    }
    for (const key in options.params) playerVars[key] = options.params[key];

    let player: YTPlayer | undefined;
    let frame: HTMLIFrameElement | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let destroyed = false;
    const tick = () => {
      if (player) ctx.time({ currentTime: player.getCurrentTime() || 0, duration: player.getDuration() || 0 });
    };

    loadYouTubeApi().then(
      (YT) => {
        if (destroyed) return;
        player = new YT.Player(holder, {
          videoId: id,
          width: "100%",
          height: "100%",
          playerVars,
          events: {
            onReady(event: { target: YTPlayer }) {
              player = event.target;
              frame = player.getIframe();
              ctx.muted(player.isMuted());
              ctx.ready(frame);
              tick();
            },
            onStateChange(event: { data: number }) {
              const state = STATES[event.data];
              if (state) ctx.state(state);
              // The IFrame API has no time event: poll while playing.
              clearInterval(timer);
              if (event.data === 1) timer = setInterval(tick, 250);
              tick();
            },
            onError(event: { data: number }) {
              ctx.error(youtubeError(event.data, id));
            },
          },
        });
      },
      (cause) => {
        if (destroyed) return;
        ctx.error(
          new PlayerError(
            "load",
            `YouTube video "${id}" could not start: the YouTube IFrame Player API did not load. Check the connection.`,
            "youtube",
            cause,
          ),
        );
      },
    );

    return {
      play: () => player && player.playVideo(),
      pause: () => player && player.pauseVideo(),
      seek: (seconds) => player && player.seekTo(seconds, true),
      mute: () => player && player.mute(),
      unmute: () => player && player.unMute(),
      setVolume: (volume) => player && player.setVolume(Math.round(volume * 100)),
      destroy() {
        destroyed = true;
        clearInterval(timer);
        if (player) player.destroy();
        holder.remove();
        if (frame) frame.remove();
      },
    };
  },
};
