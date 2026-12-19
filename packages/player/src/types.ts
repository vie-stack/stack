import type { PlayerError } from "./errors";

/**
 * A video to play: a provider's name and its video id, as in `{ provider: "youtube", id: "dQw4w9WgXcQ" }`.
 * For the stream providers (`mp4`, `hls`, `shaka`) the id is the stream's URL.
 */
export interface VideoSource {
  /** The provider's name (`"youtube"`, `"hls"`, ...): one of the plugins added with `player.use`. */
  provider: string;
  /** The video's id on that provider (a YouTube key, a TikTok post id), or the URL of a stream. */
  id: string;
}

/**
 * What the player is doing: `loading` until the provider's player is ready, then `unstarted`,
 * `playing`, `paused`, `buffering` or `ended`.
 */
export type PlayerState = "loading" | "unstarted" | "playing" | "paused" | "buffering" | "ended";

/** Time in seconds. `duration` is 0 until the provider reports it. */
export interface PlayerTime {
  /** The position in seconds. */
  currentTime: number;
  /** The length of the video in seconds, 0 while unknown. */
  duration: number;
}

/** The events of a player and the value each listener gets. */
export interface PlayerEvents {
  /** The provider's player is ready for commands. */
  ready: void;
  /** Playback started or resumed. */
  play: void;
  /** Playback paused. */
  pause: void;
  /** The video reached its end (not fired when `loop` is on and the provider loops by itself). */
  ended: void;
  /** The position changed while playing: about every 250 ms on YouTube, as the provider reports on TikTok. */
  timeupdate: PlayerTime;
  /** The provider reported an error, or its script failed to load. */
  error: PlayerError;
  /** Something happened in an ad (only with the `ima()` plugin from `@js-stack/player/ima`). */
  ad: AdEvent;
}

/**
 * An ad event:
 *
 * - `break-start`: an ad break begins, the content is paused (hide the app's own controls).
 * - `start`: one ad starts playing.
 * - `skippable`: the current ad can be skipped now (`player.skipAd()`).
 * - `skip`: the viewer skipped the ad.
 * - `complete`: the ad played to its end.
 * - `break-end`: the break is over, the content plays on.
 * - `all-done`: every ad of the ad tag has played.
 * - `error`: an ad, the ad tag or the ads SDK failed (`error` holds it); the content plays on.
 */
export interface AdEvent {
  /** What happened. */
  type: "break-start" | "start" | "skippable" | "skip" | "complete" | "break-end" | "all-done" | "error";
  /** The error, for `error` (code `ad`). */
  error?: PlayerError;
}

/** What a provider's official embed player lets the page do. */
export interface PlayerCapabilities {
  /** `setVolume` works. When false it does nothing; `mute`/`unmute` still work. */
  volume: boolean;
  /** `timeupdate` fires and `currentTime`/`duration` are known. */
  time: boolean;
  /** The `start` option is honoured. */
  start: boolean;
  /** The `loop` option is honoured. */
  loop: boolean;
}

/** Options of `createPlayer`. */
export interface PlayerOptions {
  /** Start playing as soon as the player is ready. Browsers may block it unless `muted` is on. Default false. */
  autoplay?: boolean;
  /** Start muted. Default false. */
  muted?: boolean;
  /** Show the provider's own controls. A TV app usually turns them off and maps remote keys. Default true. */
  controls?: boolean;
  /** Play the video again when it ends. Default false. */
  loop?: boolean;
  /** Start at this position, in seconds. Default 0. */
  start?: number;
  /**
   * Give focus back to the page when the embedded player takes it (a click into the iframe, or an
   * embed that focuses itself), so the app keeps getting the remote's keys. Default true.
   */
  returnFocus?: boolean;
  /**
   * Milliseconds to wait for the provider's player to be ready before an `error` event with code
   * `timeout`. The player keeps waiting after it: a late `ready` still works. 0 turns it off.
   * Default 15000.
   */
  readyTimeout?: number;
  /** Extra parameters for the provider's embed URL (YouTube `playerVars`, TikTok query parameters). They win over the ones the options set. */
  params?: Record<string, string | number>;
}

/** What the core gives a provider when it mounts one video. */
export interface ProviderContext {
  /** The element to put the embed in. The core empties it on `destroy`. */
  container: HTMLElement;
  /** The video id. */
  id: string;
  /** The options, with defaults filled in. */
  options: Required<Omit<PlayerOptions, "params">> & {
    params: Record<string, string | number>;
  };
  /** Report that the player is ready, with its iframe or `<video>` (for focus handling). */
  ready(element: HTMLIFrameElement | HTMLVideoElement): void;
  /** Report a new state. */
  state(state: Exclude<PlayerState, "loading">): void;
  /** Report the position. */
  time(time: PlayerTime): void;
  /** Report whether the player is muted. */
  muted(muted: boolean): void;
  /** Report an error. */
  error(error: PlayerError): void;
  /** Report an ad event (ads plugins such as `ima()`). */
  ad(event: AdEvent): void;
}

/** One mounted video of a provider: the commands the core forwards. Called only after `ready`. */
export interface ProviderPlayer {
  /** Play. */
  play(): void;
  /** Pause. */
  pause(): void;
  /** Go to a position, in seconds. */
  seek(seconds: number): void;
  /** Mute. */
  mute(): void;
  /** Unmute. */
  unmute(): void;
  /** Set the volume, 0 to 1. Called only when the provider's capabilities say `volume`. */
  setVolume(volume: number): void;
  /** Skip the current ad, when it is skippable. Only ads plugins (`ima()`) have it. */
  skipAd?(): void;
  /** Remove the embed, its timers and its listeners. */
  destroy(): void;
}

/**
 * A provider plugin: it plays one kind of source. `youtube()` (`@js-stack/player/youtube`),
 * `tiktok()`, `mp4()`, `hls()`, `shaka()`, or your own object of this shape.
 */
export interface PlayerProvider {
  /** The name sources use (`"youtube"`). */
  name: string;
  /** Human-readable name for error messages (`"YouTube"`). */
  label: string;
  /** What the embed player supports. */
  capabilities: PlayerCapabilities;
  /** The video id in a URL of this provider, or undefined when the URL is not one. */
  parse(url: string): string | undefined;
  /** Put the embed player for `context.id` in `context.container`. */
  mount(context: ProviderContext): ProviderPlayer;
}

/**
 * A plugin that wraps the provider of every source the player loads: ads (`ima()` from
 * `@js-stack/player/ima`), or your own.
 */
export interface PlayerWrapper {
  /** The plugin's name (`"ima"`). */
  name: string;
  /** The provider to mount in place of `provider`. */
  wrap(provider: PlayerProvider): PlayerProvider;
}

/** What `player.use` takes: a provider (it has `mount`) or a wrapper (it has `wrap`). */
export type PlayerPlugin = PlayerProvider | PlayerWrapper;

/**
 * A player made by `createPlayer`. Commands sent before a loaded source is `ready` are kept and run
 * once it is ready.
 */
export interface Player {
  /**
   * Add a plugin; returns the player, to chain. A plugin of the same name replaces the one in use.
   * It counts from the next `load`.
   */
  use(plugin: PlayerPlugin): Player;
  /**
   * Play this source: `{ provider, id }`, or a URL that a provider in use reads (the first one
   * added that reads it). A source already loaded is removed first, so `load` also changes the
   * video. Returns the player. Throws a `PlayerError` with code `source` when no provider in use
   * fits.
   */
  load(source: VideoSource | string): Player;
  /** The source loaded, as `{ provider, id }`; undefined before `load`. */
  readonly source: VideoSource | undefined;
  /** What the loaded source's provider supports; undefined before `load`. */
  readonly capabilities: PlayerCapabilities | undefined;
  /** What the player is doing now. */
  readonly state: PlayerState;
  /** The last known position in seconds (updated on `timeupdate` and on `seek`). */
  readonly currentTime: number;
  /** The length in seconds, 0 while unknown. */
  readonly duration: number;
  /** Whether the player is muted. */
  readonly muted: boolean;
  /** The provider's iframe, once ready (YouTube, TikTok). */
  readonly iframe: HTMLIFrameElement | undefined;
  /** The `<video>` element, once ready (`mp4`, `hls`, `shaka`). */
  readonly video: HTMLVideoElement | undefined;
  /** Play. */
  play(): void;
  /** Pause. */
  pause(): void;
  /** Play when paused, pause when playing: the OK key of a remote. */
  toggle(): void;
  /** Go to a position in seconds (clamped to 0 and, when known, the duration). */
  seek(seconds: number): void;
  /** Move by `delta` seconds from the current position: the left and right keys of a remote. */
  seekBy(delta: number): void;
  /** Mute. */
  mute(): void;
  /** Unmute. */
  unmute(): void;
  /** Set the volume, 0 to 1. Does nothing when `capabilities.volume` is false (TikTok). */
  setVolume(volume: number): void;
  /** Skip the current ad when it is skippable (after a `skippable` ad event); else nothing. */
  skipAd(): void;
  /** Listen to an event. Returns a function that stops listening. */
  on<K extends keyof PlayerEvents>(type: K, listener: (value: PlayerEvents[K]) => void): () => void;
  /** Remove the embed, every listener and timer. The player cannot be used after this. */
  destroy(): void;
}
