import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFocusEngine } from "@vie-stack/focus";
import { createHostEvent, createKeyBridge, installShims, REMOTE_KEYS, type HostTarget } from "@vie-stack/nativescript";
import { createFakeHost } from "./fake-host";

interface Seen {
  type: string;
  key: string;
  keyCode: number;
  repeat: boolean;
}

function setup(options = {}) {
  const host = createFakeHost();
  installShims({ host });
  const doc = host.document as unknown as HostTarget;
  const seen: Seen[] = [];
  const record = (e: unknown) => {
    const k = e as Seen;
    seen.push({ type: k.type, key: k.key, keyCode: k.keyCode, repeat: k.repeat });
  };
  doc.addEventListener("keydown", record as never);
  doc.addEventListener("keyup", record as never);
  const bridge = createKeyBridge({ target: doc, ...options });
  return { host, doc, seen, bridge };
}

describe("createKeyBridge", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("raises the key of each button, as a browser's keydown and keyup", () => {
    const { seen, bridge } = setup();
    for (const b of ["up", "down", "left", "right", "select", "menu", "playPause"] as const) bridge.tap(b);
    expect(seen.filter((s) => s.type === "keydown").map((s) => [s.key, s.keyCode])).toEqual([
      ["ArrowUp", 38],
      ["ArrowDown", 40],
      ["ArrowLeft", 37],
      ["ArrowRight", 39],
      ["Enter", 13],
      ["Backspace", 8],
      ["MediaPlayPause", 179],
    ]);
    expect(seen.map((s) => s.type)).toEqual(Array.from({ length: 14 }, (_, i) => (i % 2 ? "keyup" : "keydown")));
    expect(REMOTE_KEYS.menu.key).toBe("Backspace");
  });

  it("gives events that look trusted and carry key, code and which", () => {
    const { doc, bridge } = setup();
    let event: Record<string, unknown> | undefined;
    doc.addEventListener("keydown", (e) => (event = e as unknown as Record<string, unknown>));
    bridge.tap("select");
    expect(event).toMatchObject({ isTrusted: true, key: "Enter", code: "Enter", which: 13, bubbles: true });
  });

  it("repeats a held arrow after the delay, at the interval, until it is released", () => {
    const { seen, bridge } = setup({ repeatDelay: 400, repeatInterval: 100 });
    bridge.press("right");
    vi.advanceTimersByTime(399);
    expect(seen).toHaveLength(1);
    vi.advanceTimersByTime(1 + 300);
    expect(seen.map((s) => s.repeat)).toEqual([false, true, true, true, true]);
    expect(bridge.isDown("right")).toBe(true);
    bridge.release("right");
    vi.advanceTimersByTime(1000);
    expect(seen).toHaveLength(6);
    expect(seen[5]).toMatchObject({ type: "keyup", key: "ArrowRight", repeat: false });
    expect(bridge.isDown("right")).toBe(false);
  });

  it("does not repeat Select, Menu or Play/Pause", () => {
    const { seen, bridge } = setup();
    bridge.press("menu");
    vi.advanceTimersByTime(2000);
    expect(seen).toHaveLength(1);
  });

  it("stops a repeat that a listener released", () => {
    const { doc, seen, bridge } = setup({ repeatDelay: 100, repeatInterval: 100 });
    doc.addEventListener("keydown", (e) => {
      if ((e as unknown as Seen).repeat) bridge.release("down");
    });
    bridge.press("down");
    vi.advanceTimersByTime(1000);
    expect(seen.map((s) => s.type + (s.repeat ? "*" : ""))).toEqual(["keydown", "keydown*", "keyup"]);
  });

  it("returns whether a listener called preventDefault", () => {
    const { doc, bridge } = setup();
    expect(bridge.tap("menu")).toBe(false);
    doc.addEventListener("keydown", (e) => e.preventDefault());
    expect(bridge.tap("menu")).toBe(true);
  });

  it("releases every held button", () => {
    const { seen, bridge } = setup();
    bridge.press("up");
    bridge.press("select");
    bridge.releaseAll();
    vi.advanceTimersByTime(2000);
    expect(seen.filter((s) => s.type === "keyup").map((s) => s.key)).toEqual(["ArrowUp", "Enter"]);
  });

  it("dispatches on the global document by default", () => {
    const doc = { events: [] as string[], dispatchEvent: (e: { type: string }) => doc.events.push(e.type) > 0 };
    vi.stubGlobal("document", doc);
    createKeyBridge().tap("up");
    vi.unstubAllGlobals();
    expect(doc.events).toEqual(["keydown", "keyup"]);
    expect(() => createKeyBridge({}).tap("up")).toThrow(/installShims/);
  });

  it("drives @vie-stack/focus as a browser's key events do", () => {
    const { host, bridge } = setup();
    const focus = createFocusEngine();
    const row = focus.add({ group: { topology: "row" } });
    const a = focus.add({ parent: row });
    const b = focus.add({ parent: row });
    focus.focus(a);
    // The app's own listener, as on the web: on window, through the bubbling from document.
    (host.window as unknown as HostTarget).addEventListener("keydown", (e) => {
      if (focus.handleKey(e as never)) e.preventDefault();
    });
    expect(bridge.tap("right")).toBe(true);
    expect(focus.focused()).toBe(b);
    bridge.tap("left");
    expect(focus.focused()).toBe(a);
  });

  it("makes events with their methods as own properties, so a copy keeps them", () => {
    const e = createHostEvent("keydown", {}, { key: "Enter" });
    const copy = { ...e };
    copy.preventDefault();
    expect(e.defaultPrevented).toBe(true);
    expect(copy.key).toBe("Enter");
  });
});
