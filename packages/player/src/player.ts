import { PlayerError } from "./errors";
import type {
  Player,
  PlayerEvents,
  PlayerOptions,
  PlayerPlugin,
  PlayerProvider,
  PlayerWrapper,
  PlayerState,
  ProviderContext,
  ProviderPlayer,
  VideoSource,
} from "./types";

/** How long `createPlayer` waits for the provider's player to be ready, by default: 15 s. */
export const DEFAULT_READY_TIMEOUT = 15000;

/**
 * The provider and video id of a source: `{ provider, id }` as it is, or a URL read by the first
 * provider that knows it. Throws a `PlayerError` with code `source` when none of `providers` fits.
 */
export function resolveSource(
  source: VideoSource | string,
  providers: PlayerProvider[],
): { provider: PlayerProvider; id: string } {
  if (typeof source === "string") {
    for (const provider of providers) {
      const id = provider.parse(source.trim());
      if (id) return { provider, id };
    }
    const names = providers.map((p) => p.label).join(", ") || "none";
    throw new PlayerError("source", `No provider reads the URL "${source}" (providers: ${names}).`);
  }
  for (const provider of providers)
    if (provider.name === source.provider && source.id) return { provider, id: source.id };
  throw new PlayerError(
    "source",
    source.id
      ? `Provider "${source.provider}" is not in use: add it with \`player.use(${source.provider}())\`.`
      : `The source of provider "${source.provider}" has no id.`,
    source.provider,
  );
}

/**
 * Create a player in `container`. Add plugins with `use` (a provider per kind of source:
 * `youtube()`, `tiktok()`, `mp4()`, `hls()`, `shaka()`; ads: `ima()`), then `load` a source:
 *
 *     createPlayer(element, { autoplay: true }).use(hls()).use(ima({ adTagUrl })).load(url);
 *
 * Only the plugins imported and added are bundled, and a plugin's script, page or library loads
 * only when a source of it is loaded.
 */
export function createPlayer(container: HTMLElement, options: PlayerOptions = {}): Player {
  const opts: ProviderContext["options"] = {
    autoplay: !!options.autoplay,
    muted: !!options.muted,
    controls: options.controls !== false,
    loop: !!options.loop,
    start: options.start || 0,
    returnFocus: options.returnFocus !== false,
    readyTimeout: options.readyTimeout === undefined ? DEFAULT_READY_TIMEOUT : options.readyTimeout,
    params: options.params || {},
  };
  const providers: PlayerProvider[] = [];
  const wrappers: PlayerWrapper[] = [];
  const listeners: { [K in keyof PlayerEvents]?: Array<(value: PlayerEvents[K]) => void> } = {};
  const queue: Array<() => void> = [];
  let state: PlayerState = "loading";
  let currentTime = opts.start;
  let duration = 0;
  let muted = opts.muted;
  let source: VideoSource | undefined;
  let provider: PlayerProvider | undefined;
  let instance: ProviderPlayer | undefined;
  let element: HTMLIFrameElement | HTMLVideoElement | undefined;
  let destroyed = false;
  let focusTimer: ReturnType<typeof setTimeout> | undefined;
  let readyTimer: ReturnType<typeof setTimeout> | undefined;
  // The element that had focus before the iframe took it.
  let lastFocus: Element | null = document.activeElement;

  const emit = <K extends keyof PlayerEvents>(type: K, value: PlayerEvents[K]) => {
    if (destroyed) return;
    for (const listener of (listeners[type] || []).slice()) listener(value);
  };
  // Commands wait for a loaded source to be `ready`: the embed players ignore or reject them before.
  const run = (command: (p: ProviderPlayer) => void) => {
    if (destroyed) return;
    if (element) command(instance!);
    else queue.push(() => command(instance!));
  };

  const onFocusIn = (event: FocusEvent) => {
    if (event.target !== element) lastFocus = event.target as Element;
  };
  // Focus moving into the iframe blurs the page's window; give it back after the move.
  const onWindowBlur = () => {
    clearTimeout(focusTimer);
    focusTimer = setTimeout(() => {
      if (!element || document.activeElement !== element) return;
      const back = lastFocus as HTMLElement | null;
      if (back && back !== element && back.focus && document.documentElement.contains(back)) back.focus();
      else element.blur();
    });
  };
  if (opts.returnFocus) {
    document.addEventListener("focusin", onFocusIn);
    window.addEventListener("blur", onWindowBlur);
  }

  // The current source's embed, timer and element go; the listeners and plugins stay.
  const unload = () => {
    clearTimeout(readyTimer);
    if (instance) instance.destroy();
    instance = element = undefined;
  };

  const is = <T>(tag: string) => (element && element.tagName === tag ? (element as T) : undefined);
  const seek = (seconds: number) => {
    const to = Math.max(0, duration ? Math.min(seconds, duration) : seconds);
    // Known at once, so repeated left/right presses add up before the provider reports.
    currentTime = to;
    run((p) => p.seek(to));
  };

  const player: Player = {
    get source() {
      return source;
    },
    get capabilities() {
      return provider && provider.capabilities;
    },
    get state() {
      return state;
    },
    get currentTime() {
      return currentTime;
    },
    get duration() {
      return duration;
    },
    get muted() {
      return muted;
    },
    get iframe() {
      return is<HTMLIFrameElement>("IFRAME");
    },
    get video() {
      return is<HTMLVideoElement>("VIDEO");
    },
    use(plugin: PlayerPlugin) {
      const list: PlayerPlugin[] = "wrap" in plugin ? wrappers : providers;
      // A plugin of the same name replaces the one in use (hls() then hls({ url })).
      for (let i = list.length - 1; i >= 0; i--) if (list[i].name === plugin.name) list.splice(i, 1);
      list.push(plugin);
      return player;
    },
    load(next) {
      if (destroyed) return player;
      const found = resolveSource(next, providers);
      // Commands given for the previous source do not carry over; those before the first load do.
      if (instance) queue.length = 0;
      unload();
      let use = found.provider;
      for (const wrapper of wrappers) use = wrapper.wrap(use);
      const { id } = found;
      provider = found.provider;
      source = { provider: provider.name, id };
      state = "loading";
      currentTime = opts.start;
      duration = 0;
      const label = provider.label;
      const name = provider.name;
      // The embeds report no error for a page that never loads (TikTok): time out ourselves.
      if (opts.readyTimeout > 0)
        readyTimer = setTimeout(
          () =>
            emit(
              "error",
              new PlayerError(
                "timeout",
                `${label} video "${id}" was not ready after ${opts.readyTimeout} ms. Check the connection.`,
                name,
              ),
            ),
          opts.readyTimeout,
        );
      let mine = true;
      const mounted = use.mount({
        container,
        id,
        options: opts,
        ready(frame) {
          if (destroyed || !mine || element) return;
          element = frame;
          clearTimeout(readyTimer);
          // Out of the page's tab order: D-pad navigation never lands in the embed.
          frame.tabIndex = -1;
          if (state === "loading") state = "unstarted";
          emit("ready", undefined);
          for (const command of queue.splice(0)) command();
        },
        state(value) {
          if (destroyed || !mine || value === state) return;
          state = value;
          if (value === "playing") emit("play", undefined);
          else if (value === "paused") emit("pause", undefined);
          else if (value === "ended") emit("ended", undefined);
        },
        time(time) {
          if (!mine) return;
          currentTime = time.currentTime;
          if (time.duration) duration = time.duration;
          emit("timeupdate", { currentTime, duration });
        },
        muted(value) {
          if (mine) muted = value;
        },
        error: (error) => mine && emit("error", error),
        ad: (event) => mine && emit("ad", event),
      });
      // A later load makes this mount's reports stale.
      const destroy = mounted.destroy;
      mounted.destroy = () => {
        mine = false;
        destroy.call(mounted);
      };
      instance = mounted;
      return player;
    },
    skipAd: () => run((p) => p.skipAd && p.skipAd()),
    play: () => run((p) => p.play()),
    pause: () => run((p) => p.pause()),
    toggle() {
      if (state === "playing" || state === "buffering") run((p) => p.pause());
      else run((p) => p.play());
    },
    seek,
    seekBy: (delta) => seek(currentTime + delta),
    mute() {
      muted = true;
      run((p) => p.mute());
    },
    unmute() {
      muted = false;
      run((p) => p.unmute());
    },
    setVolume(volume) {
      const value = Math.max(0, Math.min(1, volume));
      run((p) => provider!.capabilities.volume && p.setVolume(value));
    },
    on(type, listener) {
      const list = (listeners[type] = listeners[type] || []) as Array<typeof listener>;
      list.push(listener);
      return () => {
        const i = list.indexOf(listener);
        if (i >= 0) list.splice(i, 1);
      };
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      queue.length = 0;
      clearTimeout(focusTimer);
      document.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("blur", onWindowBlur);
      unload();
    },
  };
  return player;
}
