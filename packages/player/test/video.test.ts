// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import { createPlayer, resolveSource } from "@js-stack/player";
import type { PlayerError } from "@js-stack/player";
import { mp4 } from "@js-stack/player/mp4";
import { hls, HLS_JS_URL } from "@js-stack/player/hls";
import { shaka, SHAKA_URL } from "@js-stack/player/shaka";

/** A stand-in for hls.js: records its calls and lets the test fire its events. */
class FakeHls {
  static supported = true;
  static last: FakeHls;
  static Events = { ERROR: "hlsError" };
  static ErrorTypes = { NETWORK_ERROR: "networkError", MEDIA_ERROR: "mediaError", KEY_SYSTEM_ERROR: "keySystemError" };
  static isSupported = () => FakeHls.supported;
  static count = 0;
  declare config: unknown;
  declare calls: string[];
  declare handlers: Record<string, (event: string, data: unknown) => void>;
  constructor(config: unknown) {
    this.config = config;
    this.calls = [];
    this.handlers = {};
    FakeHls.last = this;
    FakeHls.count++;
  }
  on(event: string, handler: (event: string, data: unknown) => void) {
    this.handlers[event] = handler;
  }
  loadSource = (url: string) => this.calls.push(`loadSource ${url}`);
  attachMedia = (video: HTMLVideoElement) => this.calls.push(`attachMedia ${video.tagName}`);
  recoverMediaError = () => this.calls.push("recoverMediaError");
  destroy = () => this.calls.push("destroy");
}

/** A stand-in for shaka.Player. */
class FakePlayer {
  static isBrowserSupported = () => fakeShaka.supported;
  declare calls: string[];
  declare listeners: Record<string, (event: unknown) => void>;
  constructor() {
    this.calls = [];
    this.listeners = {};
    fakeShaka.last = this;
  }
  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners[type] = listener;
  }
  attach(video: HTMLVideoElement) {
    this.calls.push(`attach ${video.tagName}`);
    return Promise.resolve();
  }
  configure(config: object) {
    this.calls.push(`configure ${JSON.stringify(config)}`);
  }
  load(url: string) {
    this.calls.push(`load ${url}`);
    return fakeShaka.loadError ? Promise.reject(fakeShaka.loadError) : Promise.resolve();
  }
  destroy() {
    this.calls.push("destroy");
    return Promise.resolve();
  }
}
/** A stand-in for shaka-player's namespace. */
const fakeShaka = {
  installs: 0,
  supported: true,
  last: undefined as undefined | FakePlayer,
  loadError: undefined as undefined | { code: number; category: number; severity: number },
  polyfill: { installAll: () => fakeShaka.installs++ },
  Player: FakePlayer,
};

type W = Window & { Hls?: unknown; shaka?: unknown };
const w = window as W;
// The browsers hls.js runs in have MediaSource; happy-dom does not.
(w as unknown as { MediaSource?: unknown }).MediaSource = function MediaSource() {};

/** Keep script tags out of the document (happy-dom would fetch them); the test loads or fails them. */
function scripts() {
  const added: HTMLScriptElement[] = [];
  vi.spyOn(document.head, "appendChild").mockImplementation((node) => {
    added.push(node as HTMLScriptElement);
    return node;
  });
  return added;
}

// Runs first: no window.Hls or window.shaka yet.
test("hls.js and Shaka load once from their CDN URL (or the app's), and a failure can be retried", async () => {
  const added = scripts();
  const errors: PlayerError[] = [];
  vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("");
  const players = [1, 2].map(() =>
    createPlayer(document.createElement("div")).use(hls()).load("https://cdn.test/a.m3u8"),
  );
  for (const p of players) p.on("error", (e) => errors.push(e));
  await vi.waitFor(() => expect(added.length).toBe(1));
  await flush();
  expect(added.map((s) => s.src)).toEqual([HLS_JS_URL]);
  expect(HLS_JS_URL).toMatch(/^https:\/\/cdn\.jsdelivr\.net\/npm\/hls\.js@\d+\.\d+\.\d+\//);
  // Offline: both players get a load error, and the tag is gone.
  added[0].onerror!(new Event("error"));
  await vi.waitFor(() => expect(errors.length).toBe(2));
  expect(errors.map((e) => e.code)).toEqual(["load", "load"]);
  expect(errors[0].message).toMatch(/window\.Hls did not load from https:\/\/cdn\.jsdelivr\.net/);

  // Again, from the app's own copy: one tag, and both players start once it defines window.Hls.
  const own = hls({ url: "/vendor/hls.min.js" });
  const again = [1, 2].map(() => createPlayer(document.createElement("div")).use(own).load("https://cdn.test/a.m3u8"));
  await vi.waitFor(() => expect(added.length).toBe(2));
  await flush();
  expect(added[1].getAttribute("src")).toBe("/vendor/hls.min.js");
  w.Hls = FakeHls;
  added[1].onload!(new Event("load"));
  await vi.waitFor(() => expect(FakeHls.count).toBe(2));
  expect(added.length).toBe(2);

  // Shaka: the same, and an already loaded global needs no tag at all.
  const first = createPlayer(document.createElement("div")).use(shaka()).load("https://cdn.test/a.mpd");
  await vi.waitFor(() => expect(added.length).toBe(3));
  expect(added[2].src).toBe(SHAKA_URL);
  w.shaka = fakeShaka;
  added[2].onload!(new Event("load"));
  await vi.waitFor(() => expect(fakeShaka.last).toBeDefined());
  const later = createPlayer(document.createElement("div")).use(shaka()).load("https://cdn.test/b.mpd");
  await flush();
  expect(added.length).toBe(3);
  for (const p of [...players, ...again, first, later]) p.destroy();
});

test("a script that loads without its global is a load error", async () => {
  const saved = w.Hls;
  delete w.Hls;
  const added = scripts();
  vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("");
  const player = createPlayer(document.createElement("div"))
    .use(hls({ url: "/wrong.js" }))
    .load("https://cdn.test/a.m3u8");
  const errors: PlayerError[] = [];
  player.on("error", (e) => errors.push(e));
  await vi.waitFor(() => expect(added.length).toBe(1));
  added[0].onload!(new Event("load"));
  await vi.waitFor(() => expect(errors.length).toBe(1));
  expect(errors[0].message).toMatch(/\/wrong\.js loaded but did not define window\.Hls/);
  w.Hls = saved;
  player.destroy();
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

const flush = () => new Promise((r) => setTimeout(r, 0));
const fire = (video: HTMLVideoElement, type: string) => video.dispatchEvent(new Event(type));
const videoOf = (container: HTMLElement) => container.querySelector("video")!;

test("each stream provider reads its URLs and keeps the URL as the id", () => {
  const providers = [mp4(), hls(), shaka()];
  const name = (url: string) => {
    const r = resolveSource(url, providers);
    return `${r.provider.name}:${r.id}`;
  };
  expect(name("https://cdn.test/movie.mp4?token=1")).toBe("mp4:https://cdn.test/movie.mp4?token=1");
  expect(name("//cdn.test/clip.webm")).toBe("mp4://cdn.test/clip.webm");
  expect(name("https://cdn.test/live/master.m3u8")).toBe("hls:https://cdn.test/live/master.m3u8");
  expect(name("https://cdn.test/dash/manifest.mpd#t=1")).toBe("shaka:https://cdn.test/dash/manifest.mpd#t=1");
  // Shaka first plays HLS too.
  expect(resolveSource("https://cdn.test/a.m3u8", [shaka(), hls()]).provider.name).toBe("shaka");
  expect(() => resolveSource("file:///movie.mp4", [mp4()])).toThrow(/No provider reads/);
  expect(() => resolveSource("https://cdn.test/movie.mp4.html", [mp4()])).toThrow(/No provider reads/);
});

test("mp4: a <video> with the options, ready on metadata, events and commands", async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
  const container = document.createElement("div");
  const player = createPlayer(container, {
    autoplay: true,
    muted: true,
    controls: false,
    loop: true,
    start: 30,
    params: { poster: "https://cdn.test/poster.jpg", crossorigin: "anonymous" },
  })
    .use(mp4())
    .load("https://cdn.test/movie.mp4");
  const video = videoOf(container);
  const events: string[] = [];
  player.on("ready", () => events.push("ready"));
  player.on("play", () => events.push("play"));
  player.on("pause", () => events.push("pause"));
  player.on("ended", () => events.push("ended"));
  player.on("timeupdate", (t) => events.push(`time ${t.currentTime}/${t.duration}`));
  player.seekBy(5); // queued until ready
  await flush();
  expect(video.getAttribute("src")).toBe("https://cdn.test/movie.mp4");
  expect([video.controls, video.loop, video.muted]).toEqual([false, true, true]);
  expect(video.getAttribute("poster")).toBe("https://cdn.test/poster.jpg");
  expect(video.getAttribute("crossorigin")).toBe("anonymous");
  expect(player.state).toBe("loading");

  Object.defineProperty(video, "duration", { value: 600, configurable: true });
  fire(video, "loadedmetadata");
  expect(player.video).toBe(video);
  expect(player.iframe).toBeUndefined();
  expect(video.tabIndex).toBe(-1);
  expect(play).toHaveBeenCalledOnce(); // autoplay
  // The start position, then the queued seek from it.
  expect(video.currentTime).toBe(35);
  fire(video, "playing");
  fire(video, "timeupdate");
  fire(video, "waiting");
  expect(player.state).toBe("buffering");
  player.toggle();
  fire(video, "pause");
  player.setVolume(0.5);
  expect(video.volume).toBe(0.5);
  player.unmute();
  expect(video.muted).toBe(false);
  fire(video, "ended");
  expect(events).toEqual(["ready", "time 35/600", "play", "time 35/600", "pause", "ended"]);

  player.destroy();
  expect(container.querySelector("video")).toBeNull();
  expect(video.hasAttribute("src")).toBe(false);
});

test("mp4: media errors and a blocked autoplay become PlayerErrors", async () => {
  const blocked = Object.assign(new Error("blocked"), { name: "NotAllowedError" });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.reject(blocked));
  const container = document.createElement("div");
  const player = createPlayer(container, { autoplay: true }).use(mp4()).load("https://cdn.test/movie.mp4");
  const errors: PlayerError[] = [];
  player.on("error", (e) => errors.push(e));
  await flush();
  const video = videoOf(container);
  fire(video, "loadedmetadata");
  await flush();
  Object.defineProperty(video, "error", { value: { code: 4 }, configurable: true });
  fire(video, "error");
  expect(errors.map((e) => e.code)).toEqual(["autoplay", "load"]);
  expect(errors[1].message).toBe(
    'MP4 video "https://cdn.test/movie.mp4" could not be loaded (not found, or a format this browser does not play).',
  );
  expect(errors[1].provider).toBe("mp4");
  player.destroy();
});

test("hls: native HLS only without MediaSource (iOS Safari), without hls.js", async () => {
  vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("maybe");
  const m = w as unknown as { MediaSource?: unknown };
  const saved = m.MediaSource;
  delete m.MediaSource;
  const added = scripts();
  const before = FakeHls.count;
  const container = document.createElement("div");
  const player = createPlayer(container).use(hls()).load("https://cdn.test/a.m3u8");
  await flush();
  m.MediaSource = saved;
  expect(videoOf(container).getAttribute("src")).toBe("https://cdn.test/a.m3u8");
  expect(FakeHls.count).toBe(before);
  expect(added.length).toBe(0);
  player.destroy();
});

test("hls: hls.js with the config and setup, fatal errors mapped, one media recovery, destroy", async () => {
  vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("maybe");
  const setup = vi.fn();
  const container = document.createElement("div");
  const player = createPlayer(container)
    .use(hls({ config: { maxBufferLength: 10 }, setup }))
    .load("https://cdn.test/a.m3u8");
  const errors: PlayerError[] = [];
  player.on("error", (e) => errors.push(e));
  await flush();
  await flush();
  const h = FakeHls.last;
  expect(h.config).toEqual({ maxBufferLength: 10 });
  expect(setup).toHaveBeenCalledWith(h);
  expect(h.calls).toEqual(["loadSource https://cdn.test/a.m3u8", "attachMedia VIDEO"]);
  const error = h.handlers.hlsError;
  error("hlsError", { fatal: false, type: "networkError" });
  error("hlsError", { fatal: true, type: "mediaError", details: "bufferStalledError" });
  error("hlsError", { fatal: true, type: "mediaError", details: "bufferStalledError" });
  error("hlsError", { fatal: true, type: "networkError", details: "manifestLoadError" });
  error("hlsError", { fatal: true, type: "keySystemError", details: "keySystemNoKeys" });
  expect(h.calls).toContain("recoverMediaError");
  expect(errors.map((e) => e.code)).toEqual(["playback", "load", "drm"]);
  expect(errors[1].message).toBe('HLS video "https://cdn.test/a.m3u8" failed in hls.js (manifestLoadError).');
  player.destroy();
  expect(h.calls).toContain("destroy");
});

test("hls: a browser with neither MSE nor native HLS gets a load error", async () => {
  vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("");
  FakeHls.supported = false;
  const player = createPlayer(document.createElement("div")).use(hls()).load("https://cdn.test/a.m3u8");
  const errors: PlayerError[] = [];
  player.on("error", (e) => errors.push(e));
  await flush();
  await flush();
  FakeHls.supported = true;
  expect(errors.map((e) => e.code)).toEqual(["load"]);
  player.destroy();
});

test("shaka: polyfills once, attach, configure (DRM), setup, load, errors and destroy", async () => {
  fakeShaka.last = undefined;
  const drm = { drm: { servers: { "com.widevine.alpha": "https://license.test/wv" } } };
  const setup = vi.fn();
  const provider = shaka({ config: drm, setup });
  const container = document.createElement("div");
  const player = createPlayer(container).use(provider).load("https://cdn.test/a.mpd");
  const errors: PlayerError[] = [];
  player.on("error", (e) => errors.push(e));
  await vi.waitFor(() => expect(fakeShaka.last?.calls.length).toBe(3));
  const p = fakeShaka.last!;
  expect(p.calls).toEqual(["attach VIDEO", `configure ${JSON.stringify(drm)}`, "load https://cdn.test/a.mpd"]);
  expect(setup).toHaveBeenCalledWith(p, fakeShaka);
  // A recoverable error is not reported; a critical one is, by category.
  p.listeners.error({ detail: { severity: 1, category: 1, code: 1001 } });
  p.listeners.error({ detail: { severity: 2, category: 6, code: 6007 } });
  p.listeners.error({ detail: { severity: 2, category: 1, code: 1002 } });
  expect(errors.map((e) => e.code)).toEqual(["drm", "load"]);
  expect(errors[0].message).toBe('Shaka video "https://cdn.test/a.mpd" failed in Shaka Player (error 6007).');
  player.destroy();
  expect(p.calls).toContain("destroy");

  // A second player: polyfills are not installed again; a failed load is reported.
  fakeShaka.loadError = { code: 4000, category: 4, severity: 2 };
  const second = createPlayer(document.createElement("div")).use(shaka()).load("https://cdn.test/b.mpd");
  const more: PlayerError[] = [];
  second.on("error", (e) => more.push(e));
  await vi.waitFor(() => expect(more.length).toBe(1));
  fakeShaka.loadError = undefined;
  expect(more[0].code).toBe("playback");
  expect(fakeShaka.installs).toBe(1);
  second.destroy();
});

test("shaka: an unsupported browser gets a load error", async () => {
  fakeShaka.supported = false;
  const player = createPlayer(document.createElement("div")).use(shaka()).load("https://cdn.test/a.mpd");
  const errors: PlayerError[] = [];
  player.on("error", (e) => errors.push(e));
  await vi.waitFor(() => expect(errors.length).toBe(1));
  fakeShaka.supported = true;
  expect(errors[0].code).toBe("load");
  expect(errors[0].message).toMatch(/does not support this browser/);
  player.destroy();
});
