// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import { createPlayer, isPlayerError, PlayerError, resolveSource } from "@js-stack/player";
import type { PlayerProvider, ProviderContext } from "@js-stack/player";
import { youtube } from "@js-stack/player/youtube";
import { tiktok } from "@js-stack/player/tiktok";

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

/** A provider that records commands and lets the test drive its context. */
function fakeProvider(capabilities = { volume: true, time: true, start: true, loop: true }) {
  const calls: string[] = [];
  let ctx!: ProviderContext;
  const frame = document.createElement("iframe");
  const provider: PlayerProvider = {
    name: "fake",
    label: "Fake",
    capabilities,
    parse: (url) => /^fake:(\w+)$/.exec(url)?.[1],
    mount(context) {
      ctx = context;
      context.container.appendChild(frame);
      return {
        play: () => calls.push("play"),
        pause: () => calls.push("pause"),
        seek: (s) => calls.push(`seek ${s}`),
        mute: () => calls.push("mute"),
        unmute: () => calls.push("unmute"),
        setVolume: (v) => calls.push(`volume ${v}`),
        destroy: () => {
          calls.push("destroy");
          frame.remove();
        },
      };
    },
  };
  return { provider, calls, frame, ctx: () => ctx };
}

test("resolveSource reads YouTube and TikTok URLs and takes { provider, id }", () => {
  const providers = [youtube(), tiktok()];
  const id = (url: string) => {
    const r = resolveSource(url, providers);
    return `${r.provider.name}:${r.id}`;
  };
  expect(id("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("youtube:dQw4w9WgXcQ");
  expect(id("https://www.youtube.com/watch?feature=share&v=dQw4w9WgXcQ&t=10")).toBe("youtube:dQw4w9WgXcQ");
  expect(id("https://youtu.be/dQw4w9WgXcQ?si=abc")).toBe("youtube:dQw4w9WgXcQ");
  expect(id("https://m.youtube.com/shorts/dQw4w9WgXcQ")).toBe("youtube:dQw4w9WgXcQ");
  expect(id("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ")).toBe("youtube:dQw4w9WgXcQ");
  expect(id("https://www.tiktok.com/@scout2015/video/6718335390845095173?lang=en")).toBe("tiktok:6718335390845095173");
  expect(id("https://www.tiktok.com/player/v1/6718335390845095173")).toBe("tiktok:6718335390845095173");
  expect(id("https://www.tiktok.com/embed/v2/6718335390845095173")).toBe("tiktok:6718335390845095173");
  expect(resolveSource({ provider: "youtube", id: "abc" }, providers).id).toBe("abc");

  const error = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return e;
    }
  };
  const unknownUrl = error(() => resolveSource("https://vimeo.com/1", providers));
  expect(isPlayerError(unknownUrl, "source")).toBe(true);
  expect((unknownUrl as PlayerError).message).toBe(
    'No provider reads the URL "https://vimeo.com/1" (providers: YouTube, TikTok).',
  );
  // A provider that was not passed in is not used, even for its own URLs.
  expect(
    isPlayerError(
      error(() => resolveSource("https://youtu.be/dQw4w9WgXcQ", [tiktok()])),
      "source",
    ),
  ).toBe(true);
  expect((error(() => resolveSource({ provider: "tiktok", id: "1" }, [youtube()])) as Error).message).toBe(
    'Provider "tiktok" is not in use: add it with `player.use(tiktok())`.',
  );
  expect(isPlayerError(error(() => createPlayer(document.body).load("nope")))).toBe(true);
});

test("keeps commands until ready, then runs them in order", () => {
  const fake = fakeProvider();
  const player = createPlayer(document.createElement("div")).use(fake.provider).load("fake:a");
  expect(player.source).toEqual({ provider: "fake", id: "a" });
  expect(fake.ctx().options).toEqual({
    autoplay: false,
    muted: false,
    controls: true,
    loop: false,
    start: 0,
    returnFocus: true,
    readyTimeout: 15000,
    params: {},
  });
  player.mute();
  player.play();
  player.seek(12);
  expect(fake.calls).toEqual([]);
  expect(player.state).toBe("loading");
  const ready = vi.fn();
  player.on("ready", ready);
  fake.ctx().ready(fake.frame);
  expect(ready).toHaveBeenCalledOnce();
  expect(player.state).toBe("unstarted");
  expect(player.iframe).toBe(fake.frame);
  expect(fake.frame.tabIndex).toBe(-1);
  expect(fake.calls).toEqual(["mute", "play", "seek 12"]);
});

test("maps states to events, and toggle/seekBy work as remote keys", () => {
  const fake = fakeProvider();
  const player = createPlayer(document.createElement("div")).use(fake.provider).load({ provider: "fake", id: "a" });
  const events: string[] = [];
  for (const type of ["play", "pause", "ended"] as const) player.on(type, () => events.push(type));
  const off = player.on("timeupdate", (t) => events.push(`time ${t.currentTime}/${t.duration}`));
  fake.ctx().ready(fake.frame);

  player.toggle();
  fake.ctx().state("playing");
  fake.ctx().state("playing");
  fake.ctx().time({ currentTime: 50, duration: 100 });
  player.toggle();
  fake.ctx().state("paused");
  player.seekBy(10);
  player.seekBy(10);
  expect(player.currentTime).toBe(70);
  player.seekBy(-500);
  player.seekBy(500);
  off();
  fake.ctx().time({ currentTime: 100, duration: 100 });
  fake.ctx().state("ended");
  expect(fake.calls).toEqual(["play", "pause", "seek 60", "seek 70", "seek 0", "seek 100"]);
  expect(events).toEqual(["play", "time 50/100", "pause", "ended"]);
});

test("setVolume clamps, and does nothing when the provider cannot set it", () => {
  const withVolume = fakeProvider();
  const a = createPlayer(document.createElement("div")).use(withVolume.provider).load("fake:a");
  withVolume.ctx().ready(withVolume.frame);
  a.setVolume(2);
  a.setVolume(0.5);
  expect(withVolume.calls).toEqual(["volume 1", "volume 0.5"]);

  const noVolume = fakeProvider({ volume: false, time: true, start: true, loop: true });
  const b = createPlayer(document.createElement("div")).use(noVolume.provider).load("fake:a");
  noVolume.ctx().ready(noVolume.frame);
  b.setVolume(0.5);
  expect(noVolume.calls).toEqual([]);
});

test("gives focus back to the page when the iframe takes it, unless returnFocus is false", async () => {
  vi.useFakeTimers();
  const button = document.createElement("button");
  const container = document.createElement("div");
  document.body.append(button, container);
  button.focus();
  const fake = fakeProvider();
  const player = createPlayer(container).use(fake.provider).load("fake:a");
  fake.ctx().ready(fake.frame);
  fake.frame.focus();
  window.dispatchEvent(new Event("blur"));
  vi.runAllTimers();
  expect(document.activeElement).toBe(button);
  player.destroy();

  const kept = fakeProvider();
  createPlayer(container, { returnFocus: false }).use(kept.provider).load("fake:a");
  kept.ctx().ready(kept.frame);
  kept.frame.focus();
  window.dispatchEvent(new Event("blur"));
  vi.runAllTimers();
  expect(document.activeElement).toBe(kept.frame);
});

test("destroy tears down the provider, drops queued commands and stops events", () => {
  const fake = fakeProvider();
  const container = document.createElement("div");
  const player = createPlayer(container).use(fake.provider).load("fake:a");
  const ready = vi.fn();
  player.on("ready", ready);
  player.play();
  player.destroy();
  player.destroy();
  fake.ctx().ready(fake.frame);
  player.play();
  expect(fake.calls).toEqual(["destroy"]);
  expect(ready).not.toHaveBeenCalled();
  expect(container.childNodes.length).toBe(0);
});

test("emits a timeout error when the player is not ready in time, and readyTimeout 0 turns it off", () => {
  vi.useFakeTimers();
  const late = fakeProvider();
  const player = createPlayer(document.createElement("div")).use(late.provider).load("fake:a");
  const errors: PlayerError[] = [];
  player.on("error", (e) => errors.push(e));
  vi.advanceTimersByTime(14999);
  expect(errors).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(errors.map((e) => [e.code, e.provider, e.message])).toEqual([
    ["timeout", "fake", 'Fake video "a" was not ready after 15000 ms. Check the connection.'],
  ]);
  // A late ready still works.
  const ready = vi.fn();
  player.on("ready", ready);
  late.ctx().ready(late.frame);
  expect(ready).toHaveBeenCalledOnce();

  for (const options of [{ readyTimeout: 0 }, { readyTimeout: 500 }]) {
    const fake = fakeProvider();
    const p = createPlayer(document.createElement("div"), { ...options })
      .use(fake.provider)
      .load("fake:a");
    const onError = vi.fn();
    p.on("error", onError);
    if (options.readyTimeout) fake.ctx().ready(fake.frame);
    vi.advanceTimersByTime(60000);
    expect(onError).not.toHaveBeenCalled();
  }
  expect(vi.getTimerCount()).toBe(0);
});

test("use is chainable, a plugin of the same name replaces the earlier one, and load needs a plugin", () => {
  const first = fakeProvider();
  const second = fakeProvider();
  const player = createPlayer(document.createElement("div"));
  expect(player.source).toBeUndefined();
  expect(player.capabilities).toBeUndefined();
  expect(() => player.load("fake:a")).toThrow(/No provider reads/);
  player.play();
  expect(player.use(first.provider).use(second.provider)).toBe(player);
  // Commands given before the first load wait for it.
  expect(player.load("fake:a")).toBe(player);
  second.ctx().ready(second.frame);
  expect(second.calls).toEqual(["play"]);
  expect(first.calls).toEqual([]);
  player.destroy();
});

test("load again replaces the playing source: the old one is destroyed and its reports are dropped", () => {
  const fake = fakeProvider();
  const container = document.createElement("div");
  const player = createPlayer(container).use(fake.provider).load("fake:a");
  const old = fake.ctx();
  old.ready(fake.frame);
  old.state("playing");
  player.pause();
  const ended = vi.fn();
  player.on("ended", ended);
  player.load("fake:b");
  expect(fake.calls).toEqual(["pause", "destroy"]);
  expect(player.source).toEqual({ provider: "fake", id: "b" });
  expect(player.state).toBe("loading");
  old.state("ended");
  expect(player.state).toBe("loading");
  player.play();
  fake.ctx().ready(fake.frame);
  expect(fake.calls).toEqual(["pause", "destroy", "play"]);
  expect(ended).not.toHaveBeenCalled();
  player.destroy();
});
