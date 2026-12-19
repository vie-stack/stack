// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import { createPlayer, isPlayerError } from "@js-stack/player";
import type { PlayerError } from "@js-stack/player";
import { loadYouTubeApi, youtube, YOUTUBE_API_URL } from "@js-stack/player/youtube";

type Events = {
  onReady(e: { target: FakeYTPlayer }): void;
  onStateChange(e: { data: number }): void;
  onError(e: { data: number }): void;
};
type W = Window & { YT?: unknown; onYouTubeIframeAPIReady?: () => void };

/** A stand-in for YT.Player: records its options and calls, and puts an iframe where the element was. */
class FakeYTPlayer {
  static last: FakeYTPlayer;
  declare options: { videoId: string; playerVars: Record<string, unknown>; events: Events };
  declare frame: HTMLIFrameElement;
  declare calls: string[];
  declare time: number;
  constructor(element: HTMLElement, options: FakeYTPlayer["options"]) {
    this.options = options;
    this.calls = [];
    this.time = 0;
    this.frame = document.createElement("iframe");
    element.replaceWith(this.frame);
    FakeYTPlayer.last = this;
  }
  playVideo = () => this.calls.push("playVideo");
  pauseVideo = () => this.calls.push("pauseVideo");
  seekTo = (s: number, ahead: boolean) => this.calls.push(`seekTo ${s} ${ahead}`);
  mute = () => this.calls.push("mute");
  unMute = () => this.calls.push("unMute");
  isMuted = () => true;
  setVolume = (v: number) => this.calls.push(`setVolume ${v}`);
  getCurrentTime = () => this.time;
  getDuration = () => 120;
  getIframe = () => this.frame;
  destroy = () => this.calls.push("destroy");
}

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

const flush = () => new Promise((r) => setTimeout(r, 0));

// Runs first: no window.YT yet, so the API script is added once and the ready callback chained.
test("loads the IFrame Player API once, keeps an existing ready callback, and can retry after a failure", async () => {
  const w = window as W;
  // Keep the scripts out of the document: happy-dom would try to load them.
  const scripts: HTMLScriptElement[] = [];
  const append = vi.spyOn(document.head, "appendChild").mockImplementation((node) => {
    scripts.push(node as HTMLScriptElement);
    return node;
  });
  const first = loadYouTubeApi();
  expect(loadYouTubeApi()).toBe(first);
  expect(scripts.map((s) => s.src)).toEqual([YOUTUBE_API_URL]);
  scripts[0].onerror!(new Event("error"));
  await expect(first).rejects.toBeTruthy();

  const previous = vi.fn();
  w.onYouTubeIframeAPIReady = previous;
  const second = loadYouTubeApi();
  expect(second).not.toBe(first);
  expect(scripts.length).toBe(2);
  w.YT = { Player: FakeYTPlayer };
  w.onYouTubeIframeAPIReady!();
  expect(await second).toBe(w.YT);
  append.mockRestore();
  expect(previous).toHaveBeenCalledOnce();
});

test("creates the player with the options as playerVars and forwards commands", async () => {
  vi.useFakeTimers();
  (window as W).YT = { Player: FakeYTPlayer };
  const container = document.createElement("div");
  const player = createPlayer(container, {
    autoplay: true,
    controls: false,
    loop: true,
    start: 30.7,
    params: { cc_load_policy: 1 },
  })
    .use(youtube())
    .load("https://youtu.be/dQw4w9WgXcQ");
  await vi.advanceTimersByTimeAsync(0);
  const yt = FakeYTPlayer.last;
  expect(yt.options.videoId).toBe("dQw4w9WgXcQ");
  expect(yt.options.playerVars).toEqual({
    autoplay: 1,
    mute: 0,
    controls: 0,
    playsinline: 1,
    rel: 0,
    disablekb: 1,
    iv_load_policy: 3,
    start: 30,
    loop: 1,
    playlist: "dQw4w9WgXcQ",
    cc_load_policy: 1,
  });

  const events: string[] = [];
  player.on("ready", () => events.push("ready"));
  player.on("play", () => events.push("play"));
  player.on("ended", () => events.push("ended"));
  player.on("timeupdate", (t) => events.push(`${t.currentTime}/${t.duration}`));
  player.setVolume(0.42);
  yt.options.events.onReady({ target: yt });
  expect(player.iframe).toBe(yt.frame);
  expect(player.muted).toBe(true);
  expect(yt.calls).toEqual(["setVolume 42"]);

  // While playing, the time is polled every 250 ms; it stops when playback stops.
  yt.options.events.onStateChange({ data: 1 });
  yt.time = 1;
  vi.advanceTimersByTime(250);
  yt.time = 2;
  vi.advanceTimersByTime(250);
  yt.options.events.onStateChange({ data: 0 });
  vi.advanceTimersByTime(1000);
  expect(events).toEqual(["ready", "0/120", "play", "0/120", "1/120", "2/120", "ended", "2/120"]);

  player.toggle();
  player.pause();
  player.seekBy(5);
  player.mute();
  player.unmute();
  player.destroy();
  expect(yt.calls).toEqual(["setVolume 42", "playVideo", "pauseVideo", "seekTo 7 true", "mute", "unMute", "destroy"]);
  expect(container.childNodes.length).toBe(0);
});

test("maps YouTube error codes to PlayerError codes", async () => {
  (window as W).YT = { Player: FakeYTPlayer };
  const player = createPlayer(document.createElement("div"))
    .use(youtube())
    .load({ provider: "youtube", id: "dQw4w9WgXcQ" });
  await flush();
  const errors: PlayerError[] = [];
  player.on("error", (e) => errors.push(e));
  for (const data of [2, 5, 100, 101, 150, 153, 999]) FakeYTPlayer.last.options.events.onError({ data });
  expect(errors.map((e) => `${e.code}:${e.detail}`)).toEqual([
    "not-found:2",
    "playback:5",
    "not-found:100",
    "not-embeddable:101",
    "not-embeddable:150",
    "not-embeddable:153",
    "unknown:999",
  ]);
  expect(errors[3].message).toBe('YouTube video "dQw4w9WgXcQ" is not allowed in embeds by its owner.');
  expect(errors.every((e) => isPlayerError(e) && e.provider === "youtube")).toBe(true);
});

test("a destroyed player never creates the YouTube player", async () => {
  (window as W).YT = { Player: FakeYTPlayer };
  const before = FakeYTPlayer.last;
  createPlayer(document.createElement("div")).use(youtube()).load("https://youtu.be/dQw4w9WgXcQ").destroy();
  await flush();
  expect(FakeYTPlayer.last).toBe(before);
});
