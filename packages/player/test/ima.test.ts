// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createPlayer } from "@js-stack/player";
import type { AdEvent, PlayerProvider } from "@js-stack/player";
import { mp4 } from "@js-stack/player/mp4";
import { IMA_SDK_URL, ima, loadImaSdk } from "@js-stack/player/ima";

type Listener = (event?: unknown) => void;
type W = Window & { google?: { ima?: unknown } };

/** A stand-in for google.ima: one loader and one manager per player, driven by the test. */
function fakeIma(cuePoints: number[] = []) {
  const calls: string[] = [];
  const state = { loader: {} as Record<string, Listener>, manager: {} as Record<string, Listener>, request: {} as any };
  const managerApi = {
    addEventListener: (type: string, l: Listener) => (state.manager[type] = l),
    init: (w: number, h: number) => calls.push(`init ${w}x${h}`),
    start: () => calls.push("start"),
    pause: () => calls.push("ad pause"),
    resume: () => calls.push("ad resume"),
    skip: () => calls.push("skip"),
    setVolume: (v: number) => calls.push(`ad volume ${v}`),
    getCuePoints: () => cuePoints,
    getAdSkippableState: () => true,
    destroy: () => calls.push("manager destroy"),
  };
  const ima = {
    ViewMode: { NORMAL: "normal" },
    AdEvent: {
      Type: {
        CONTENT_PAUSE_REQUESTED: "pause",
        CONTENT_RESUME_REQUESTED: "resume",
        LOADED: "loaded",
        STARTED: "started",
        PAUSED: "paused",
        RESUMED: "resumed",
        SKIPPABLE_STATE_CHANGED: "skippable",
        SKIPPED: "skipped",
        COMPLETE: "complete",
        ALL_ADS_COMPLETED: "allAdsCompleted",
      },
    },
    AdErrorEvent: { Type: { AD_ERROR: "adError" } },
    AdsManagerLoadedEvent: { Type: { ADS_MANAGER_LOADED: "loaded" } },
    AdDisplayContainer: class {
      constructor(layer: HTMLElement, video: HTMLVideoElement) {
        // IMA needs its layer in the page, over the video, when it is made.
        calls.push(`display ${video.tagName}${layer.parentNode === video.parentNode ? "" : " (layer not placed)"}`);
      }
      initialize = () => calls.push("initialize");
      destroy = () => calls.push("display destroy");
    },
    AdsLoader: class {
      addEventListener = (type: string, l: Listener) => (state.loader[type] = l);
      requestAds = (request: unknown) => {
        state.request = request;
        calls.push("requestAds");
      };
      contentComplete = () => calls.push("contentComplete");
      destroy = () => calls.push("loader destroy");
    },
    AdsRequest: class {
      setAdWillAutoPlay = (v: boolean) => calls.push(`autoplay ${v}`);
      setAdWillPlayMuted = (v: boolean) => calls.push(`muted ${v}`);
    },
    AdsRenderingSettings: function AdsRenderingSettings() {},
  };
  /** Fire ADS_MANAGER_LOADED. */
  const loaded = () => state.loader.loaded({ getAdsManager: () => managerApi });
  const error = (message: string) => ({ getError: () => ({ getMessage: () => message }) });
  return { ima, calls, state, loaded, error };
}

/** The content: mp4 on a video whose play/pause only record. */
function content() {
  const calls: string[] = [];
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    calls.push("content play");
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => void calls.push("content pause"));
  return calls;
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const ready = async (container: HTMLElement) => {
  await flush();
  const video = container.querySelector("video")!;
  video.dispatchEvent(new Event("loadedmetadata"));
  await flush();
  return video;
};

beforeEach(() => {
  delete (window as W).google;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

// Runs first: no google.ima yet, so the SDK script is added once and a failure can be retried.
test("loads the IMA SDK once and can retry after a failure", async () => {
  const scripts: HTMLScriptElement[] = [];
  vi.spyOn(document.head, "appendChild").mockImplementation((node) => {
    scripts.push(node as HTMLScriptElement);
    return node;
  });
  const first = loadImaSdk();
  expect(loadImaSdk()).toBe(first);
  expect(scripts.map((s) => s.src)).toEqual([IMA_SDK_URL]);
  scripts[0].onerror!(new Event("error"));
  await expect(first).rejects.toBeTruthy();
  const second = loadImaSdk();
  expect(scripts.length).toBe(2);
  const { ima } = fakeIma();
  (window as W).google = { ima };
  scripts[1].onload!(new Event("load"));
  expect(await second).toBe(ima);
});

test("a pre-roll plays before the content, with pause during the break and the ad events", async () => {
  const fake = fakeIma();
  (window as W).google = { ima: fake.ima };
  const calls = content();
  const container = document.createElement("div");
  const setup = vi.fn();
  const player = createPlayer(container, { autoplay: true, muted: true })
    .use(mp4())
    .use(ima({ adTagUrl: "https://ads.test/vast.xml", setup }))
    .load("https://cdn.test/movie.mp4");
  const ads: string[] = [];
  player.on("ad", (e) => ads.push(e.type));
  const video = await ready(container);
  expect(player.video).toBe(video);
  expect(fake.state.request.adTagUrl).toBe("https://ads.test/vast.xml");
  // autoplay: the ads start, not the content.
  expect(fake.calls).toEqual(["display VIDEO", "initialize", "autoplay true", "muted true", "requestAds"]);
  expect(calls).toEqual([]);
  fake.loaded();
  expect(setup).toHaveBeenCalledOnce();
  expect(fake.calls.slice(5)).toEqual(["ad volume 0", "init 640x360", "start"]);

  const fire = (type: string) => fake.state.manager[type]();
  fire("pause");
  fire("started");
  expect(player.state).toBe("playing");
  // Commands go to the ad while it plays; seeking is off.
  player.toggle();
  fire("paused");
  player.toggle();
  player.seek(100);
  player.skipAd();
  fire("skippable");
  fire("skipped");
  fire("resume");
  fire("allAdsCompleted");
  expect(fake.calls.slice(8)).toEqual(["ad pause", "ad resume", "skip"]);
  expect(calls).toEqual(["content pause", "content play"]);
  expect(ads).toEqual(["break-start", "start", "skippable", "skip", "break-end", "all-done"]);

  // After all ads, the content's end is reported at once.
  const ended = vi.fn();
  player.on("ended", ended);
  video.dispatchEvent(new Event("ended"));
  expect(ended).toHaveBeenCalledOnce();
  player.destroy();
  expect(fake.calls).toEqual(expect.arrayContaining(["manager destroy", "loader destroy", "display destroy"]));
  expect(container.children.length).toBe(0);
});

test("VMAP: no pre-roll starts the content, a mid-roll pauses it, the post-roll plays before ended", async () => {
  const fake = fakeIma([15, -1]);
  (window as W).google = { ima: fake.ima };
  const calls = content();
  const container = document.createElement("div");
  const player = createPlayer(container)
    .use(mp4())
    .use(ima({ adTagUrl: "https://ads.test/vmap.xml" }))
    .load("https://cdn.test/movie.mp4");
  const ended = vi.fn();
  player.on("ended", ended);
  const video = await ready(container);
  fake.loaded();
  player.play();
  expect(fake.calls).toContain("start");
  expect(calls).toEqual(["content play"]);
  const fire = (type: string) => fake.state.manager[type]();
  fire("pause");
  fire("started");
  fire("complete");
  fire("resume");
  expect(calls).toEqual(["content play", "content pause", "content play"]);

  video.dispatchEvent(new Event("ended"));
  expect(fake.calls).toContain("contentComplete");
  expect(ended).not.toHaveBeenCalled();
  fire("pause");
  fire("started");
  fire("complete");
  fire("resume");
  expect(ended).toHaveBeenCalledOnce();
  expect(calls.length).toBe(4); // no content play after the post-roll
  player.destroy();
});

test("an ad tag error plays the content and reports an ad error, not a player error", async () => {
  const fake = fakeIma();
  (window as W).google = { ima: fake.ima };
  const calls = content();
  const container = document.createElement("div");
  const player = createPlayer(container)
    .use(mp4())
    .use(ima({ adTagUrl: "https://ads.test/empty.xml" }))
    .load("https://cdn.test/movie.mp4");
  const ads: AdEvent[] = [];
  const errors = vi.fn();
  player.on("ad", (e) => ads.push(e));
  player.on("error", errors);
  await ready(container);
  player.play();
  expect(calls).toEqual([]);
  fake.state.loader.adError(fake.error("VAST response was empty"));
  expect(calls).toEqual(["content play"]);
  expect(ads.map((e) => e.type)).toEqual(["error"]);
  expect(ads[0].error!.code).toBe("ad");
  expect(ads[0].error!.message).toBe(
    'Ads of MP4 video "https://cdn.test/movie.mp4" failed: VAST response was empty; the content plays on.',
  );
  expect(errors).not.toHaveBeenCalled();
  // No ads any more: play goes to the content.
  player.play();
  expect(calls).toEqual(["content play", "content play"]);
  player.destroy();
});

test("an error of a playing ad ends the break and resumes the content", async () => {
  const fake = fakeIma();
  (window as W).google = { ima: fake.ima };
  const calls = content();
  const container = document.createElement("div");
  const player = createPlayer(container)
    .use(mp4())
    .use(ima({ adTagUrl: "https://ads.test/vast.xml" }))
    .load("https://cdn.test/movie.mp4");
  const ads: string[] = [];
  player.on("ad", (e) => ads.push(e.type));
  await ready(container);
  fake.loaded();
  player.play();
  fake.state.manager.pause();
  fake.state.manager.adError(fake.error("The ad media failed to load"));
  expect(ads).toEqual(["break-start", "break-end", "error"]);
  expect(calls).toEqual(["content pause", "content play"]);
  expect(fake.calls).toContain("manager destroy");
  player.destroy();
});

test("VMAP: a pre-roll that fails before its break starts the content", async () => {
  const fake = fakeIma([0, -1]);
  (window as W).google = { ima: fake.ima };
  const calls = content();
  const container = document.createElement("div");
  const player = createPlayer(container)
    .use(mp4())
    .use(ima({ adTagUrl: "https://ads.test/vmap.xml" }))
    .load("https://cdn.test/movie.mp4");
  const ads: string[] = [];
  player.on("ad", (e) => ads.push(e.type));
  await ready(container);
  fake.loaded();
  player.play();
  expect(calls).toEqual([]);
  fake.state.manager.adError(fake.error("VAST media file could not be played"));
  expect(calls).toEqual(["content play"]);
  expect(ads).toEqual(["error"]);
  // The manager stays for the later breaks.
  expect(fake.calls).not.toContain("manager destroy");
  player.destroy();
});

test("the SDK failing to load, or ads not ready in time, never block the content", async () => {
  vi.spyOn(document.head, "appendChild").mockImplementation((node) => {
    setTimeout(() => (node as HTMLScriptElement).onerror!(new Event("error")));
    return node;
  });
  const calls = content();
  const container = document.createElement("div");
  const player = createPlayer(container, { autoplay: true })
    .use(mp4())
    .use(ima({ adTagUrl: "https://ads.test/vast.xml" }))
    .load("https://cdn.test/movie.mp4");
  const ads: AdEvent[] = [];
  player.on("ad", (e) => ads.push(e));
  await ready(container);
  await flush();
  expect(calls).toEqual(["content play"]);
  expect(ads.map((e) => e.error!.message)).toEqual([
    'Ads of MP4 video "https://cdn.test/movie.mp4" could not load: the IMA SDK did not load (offline, or blocked); the content plays on.',
  ]);
  player.destroy();

  // The SDK loads but the ad tag never answers: the content plays after `timeout`.
  vi.restoreAllMocks();
  const fake = fakeIma();
  (window as W).google = { ima: fake.ima };
  const later = content();
  const box = document.createElement("div");
  const slow = createPlayer(box)
    .use(mp4())
    .use(ima({ adTagUrl: "https://ads.test/slow.xml", timeout: 20 }))
    .load("https://cdn.test/movie.mp4");
  const slowAds: string[] = [];
  slow.on("ad", (e) => slowAds.push(e.type));
  await ready(box);
  slow.play();
  await new Promise((r) => setTimeout(r, 30));
  expect(later).toEqual(["content play"]);
  expect(slowAds).toEqual(["error"]);
  // The manager that comes late is not used.
  fake.loaded();
  expect(fake.calls).not.toContain("start");
  slow.destroy();
});

test("a provider in an iframe gets the content without ads, and the SDK is not loaded", async () => {
  delete (window as W).google;
  const append = vi.spyOn(document.head, "appendChild");
  let ctx: Parameters<PlayerProvider["mount"]>[0];
  const play = vi.fn();
  const framed: PlayerProvider = {
    name: "framed",
    label: "Framed",
    capabilities: { volume: true, time: true, start: true, loop: true },
    parse: () => "x",
    mount(context) {
      ctx = context;
      return { play, pause() {}, seek() {}, mute() {}, unmute() {}, setVolume() {}, destroy() {} };
    },
  };
  const player = createPlayer(document.createElement("div"))
    .use(framed)
    .use(ima({ adTagUrl: "https://ads.test/vast.xml" }))
    .load("x");
  const ads: AdEvent[] = [];
  player.on("ad", (e) => ads.push(e));
  ctx!.ready(document.createElement("iframe"));
  player.play();
  await new Promise((r) => setTimeout(r, 0));
  expect(play).toHaveBeenCalledOnce();
  expect(ads).toEqual([]);
  expect(append).not.toHaveBeenCalled();
  player.destroy();
});
