// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createPlayer } from "@js-stack/player";
import type { PlayerError, PlayerOptions } from "@js-stack/player";
import { tiktok, TIKTOK_ORIGIN } from "@js-stack/player/tiktok";

// The iframe stays out of the document (happy-dom would load tiktok.com), so its window is a stub.
const frameWindow = { postMessage: vi.fn() };
beforeEach(() => {
  frameWindow.postMessage.mockClear();
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", { configurable: true, get: () => frameWindow });
});
afterEach(() => {
  delete (HTMLIFrameElement.prototype as { contentWindow?: unknown }).contentWindow;
});

const ID = "6718335390845095173";

function setup(options: Partial<PlayerOptions> = {}) {
  const container = document.createElement("div");
  const player = createPlayer(container, { ...options })
    .use(tiktok())
    .load({ provider: "tiktok", id: ID });
  const frame = container.querySelector("iframe")!;
  const post = (data: unknown, origin = TIKTOK_ORIGIN, source: unknown = frameWindow) =>
    window.dispatchEvent(new MessageEvent("message", { data, origin, source: source as Window }));
  const sent = () =>
    frameWindow.postMessage.mock.calls.map(([msg, origin]) => {
      expect(origin).toBe(TIKTOK_ORIGIN);
      expect(msg["x-tiktok-player"]).toBe(true);
      return msg.value === undefined ? msg.type : `${msg.type} ${msg.value}`;
    });
  return { container, player, frame, post, sent };
}
const msg = (type: string, value?: unknown) => ({ type, value, "x-tiktok-player": true });

test("embeds tiktok.com/player/v1/<id> with the options as query parameters", () => {
  const { frame } = setup({ autoplay: true, controls: false, params: { music_info: 1, rel: 1 } });
  expect(frame.src).toBe(`${TIKTOK_ORIGIN}/player/v1/${ID}?autoplay=1&controls=0&loop=0&rel=1&music_info=1`);
  expect(frame.tabIndex).toBe(-1);
  expect(frame.allow).toContain("autoplay");
});

test("is ready on onPlayerReady, then sends the queued commands; mute and start are sent first", () => {
  const { player, post, sent } = setup({ muted: true, start: 15 });
  const ready = vi.fn();
  player.on("ready", ready);
  player.play();
  // Messages from another window, another origin or without the marker are ignored.
  post(msg("onPlayerReady"), "https://evil.example");
  post(msg("onPlayerReady"), TIKTOK_ORIGIN, window);
  post({ type: "onPlayerReady" });
  expect(ready).not.toHaveBeenCalled();
  // String messages are read as JSON.
  post(JSON.stringify(msg("onPlayerReady")));
  post(msg("onPlayerReady"));
  expect(ready).toHaveBeenCalledOnce();
  expect(sent()).toEqual(["mute", "seekTo 15", "play"]);
});

test("maps states, time and mute, and forwards commands as postMessage", () => {
  const { player, post, sent } = setup();
  const events: string[] = [];
  for (const type of ["play", "pause", "ended"] as const) player.on(type, () => events.push(type));
  player.on("timeupdate", (t) => events.push(`${t.currentTime}/${t.duration}`));
  post(msg("onPlayerReady"));
  post(msg("onStateChange", 1));
  post(msg("onCurrentTime", { currentTime: 3.5, duration: 20 }));
  post(msg("onMute", true));
  expect(player.muted).toBe(true);
  post(msg("onStateChange", 2));
  post(msg("onStateChange", 0));
  expect(events).toEqual(["play", "3.5/20", "pause", "ended"]);

  player.toggle();
  player.pause();
  player.seekBy(-1);
  player.unmute();
  player.mute();
  player.setVolume(0.3);
  expect(sent()).toEqual(["play", "pause", "seekTo 2.5", "unMute", "mute"]);
});

test("maps onPlayerError codes to PlayerError codes", () => {
  const { player, post } = setup();
  const errors: PlayerError[] = [];
  player.on("error", (e) => errors.push(e));
  for (const errorCode of [1001, 2001, 3001, 3002, 42]) post(msg("onPlayerError", { errorCode, errorType: "X" }));
  expect(errors.map((e) => e.code)).toEqual(["not-found", "load", "playback", "autoplay", "unknown"]);
  expect(errors[0].message).toBe(`TikTok video "${ID}" was not found (wrong id, removed or private).`);
  expect(errors[4].provider).toBe("tiktok");
});

test("destroy removes the iframe and stops listening", () => {
  const { container, player, post } = setup();
  const ready = vi.fn();
  player.on("ready", ready);
  player.destroy();
  post(msg("onPlayerReady"));
  expect(ready).not.toHaveBeenCalled();
  expect(container.childNodes.length).toBe(0);
});
