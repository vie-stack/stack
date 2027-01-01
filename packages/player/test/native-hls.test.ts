// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import { createPlayer } from "@js-stack/player";
import type { PlayerError } from "@js-stack/player";
import { hls } from "@js-stack/player/hls";
import { isWebOS, nativeHls } from "@js-stack/player/native-hls";
import type { NativeHlsOptions } from "@js-stack/player/native-hls";

const WEBOS =
  "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/53.0.2785.34 Safari/537.36 WebAppManager";
const URL_A = "https://cdn.test/a.m3u8?token=1&x=2";
const flush = () => new Promise((r) => setTimeout(r, 0));
const userAgent = (value: string) => vi.spyOn(navigator, "userAgent", "get").mockReturnValue(value);

afterEach(() => {
  vi.restoreAllMocks();
});

async function start(options?: NativeHlsOptions) {
  const container = document.createElement("div");
  const player = createPlayer(container).use(nativeHls(options)).load(URL_A);
  const errors: PlayerError[] = [];
  player.on("error", (e) => errors.push(e));
  await flush();
  return { container, player, errors, video: container.querySelector("video")! };
}

test("webOS with a start bitrate: a <source> whose type carries the media option", async () => {
  userAgent(WEBOS);
  expect(isWebOS()).toBe(true);
  const { video, player } = await start({ startBitrate: 2240000 });
  expect(video.hasAttribute("src")).toBe(false);
  const sources = video.querySelectorAll("source");
  expect(sources.length).toBe(1);
  expect(sources[0].getAttribute("src")).toBe(URL_A);
  expect(sources[0].getAttribute("type")).toBe(
    "application/vnd.apple.mpegurl;mediaOption=" +
      "%7B%22option%22%3A%7B%22adaptiveStreaming%22%3A%7B%22bps%22%3A%7B%22start%22%3A2240000%7D%7D%7D%7D",
  );
  player.destroy();
});

test("video.src without a start bitrate, and on other platforms, also where there is MediaSource", async () => {
  vi.stubGlobal("MediaSource", function MediaSource() {});
  const other = await start({ startBitrate: 2240000 });
  expect(isWebOS()).toBe(false);
  userAgent(WEBOS);
  const unset = await start();
  for (const { video, player } of [other, unset]) {
    expect(video.getAttribute("src")).toBe(URL_A);
    expect(video.querySelector("source")).toBeNull();
    player.destroy();
  }
  vi.unstubAllGlobals();
});

test("a failed <source> gives the same error as a failed video.src", async () => {
  const plain = await start();
  Object.defineProperty(plain.video, "error", { value: { code: 4 }, configurable: true });
  plain.video.dispatchEvent(new Event("error"));

  userAgent(WEBOS);
  const webos = await start({ startBitrate: 2240000 });
  const event = new Event("error"); // does not bubble
  webos.video.querySelector("source")!.dispatchEvent(event);

  expect(webos.errors.length).toBe(1);
  expect(webos.errors[0].code).toBe("load");
  const shape = (e: PlayerError) => [e.code, e.message, e.provider];
  expect(shape(webos.errors[0])).toEqual(shape(plain.errors[0]));
  expect(webos.errors[0].detail).toBe(event);
  plain.player.destroy();
  webos.player.destroy();
});

test("a new load and destroy remove the <source> and its listener", async () => {
  userAgent(WEBOS);
  const { container, player, errors, video } = await start({ startBitrate: 2240000 });
  const first = video.querySelector("source")!;
  const removed = vi.spyOn(first, "removeEventListener");
  player.load("https://cdn.test/b.m3u8");
  await flush();
  expect(removed).toHaveBeenCalledWith("error", expect.any(Function));
  expect(first.parentNode).toBeNull();
  first.dispatchEvent(new Event("error"));
  expect(errors).toEqual([]);

  const sources = container.querySelectorAll("source");
  expect(sources.length).toBe(1);
  expect(sources[0].getAttribute("src")).toBe("https://cdn.test/b.m3u8");
  const removedLast = vi.spyOn(sources[0], "removeEventListener");
  player.destroy();
  expect(removedLast).toHaveBeenCalledWith("error", expect.any(Function));
  expect(sources[0].parentNode).toBeNull();
  expect(container.innerHTML).toBe("");
});

test("it takes the place of hls(), and plays the same { provider: 'hls' } sources", async () => {
  const container = document.createElement("div");
  const player = createPlayer(container).use(hls()).use(nativeHls()).load({ provider: "hls", id: "/live" });
  await flush();
  expect(player.source).toEqual({ provider: "hls", id: "/live" });
  expect(container.querySelector("video")!.getAttribute("src")).toBe("/live");
  player.destroy();
});
