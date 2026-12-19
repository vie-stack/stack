import { describe, expect, it, vi } from "vitest";
import {
  bindCanvas,
  bindLifecycle,
  createFrameGate,
  createKeyBridge,
  installShims,
  type HostTarget,
} from "@vie-stack/nativescript";
import { createFakeHost, FakeCanvasElement } from "./fake-host";

/** NativeScript's `Application`, as far as `on` and `off` and the two events go. */
function fakeApplication() {
  const handlers = new Map<string, (() => void)[]>();
  return {
    on: (e: string, h: () => void) => handlers.set(e, (handlers.get(e) || []).concat([h])),
    off: (e: string, h: () => void) =>
      handlers.set(
        e,
        (handlers.get(e) || []).filter((x) => x !== h),
      ),
    emit: (e: string) => (handlers.get(e) || []).forEach((h) => h()),
    count: (e: string) => (handlers.get(e) || []).length,
  };
}

describe("createFrameGate", () => {
  it("passes frames through, holds them while paused, and runs the held ones after resume", () => {
    const host = createFakeHost();
    const gate = createFrameGate(host);
    const raf = host.requestAnimationFrame as (cb: (t: number) => void) => number;
    expect((host.window as { requestAnimationFrame: unknown }).requestAnimationFrame).toBe(raf);
    const ran: string[] = [];
    raf(() => ran.push("a"));
    host.frame();
    expect(ran).toEqual(["a"]);
    // A loop: each frame asks for the next.
    const loop = () => {
      ran.push("loop");
      raf(loop);
    };
    raf(loop);
    host.frame();
    gate.pause();
    expect(gate.paused).toBe(true);
    // The request made before the pause comes to its frame and is held there.
    host.frame();
    host.frame();
    raf(() => ran.push("b"));
    host.frame();
    expect(ran).toEqual(["a", "loop"]);
    gate.resume();
    host.frame();
    expect(ran).toEqual(["a", "loop", "loop", "b"]);
    host.frame();
    expect(ran).toEqual(["a", "loop", "loop", "b", "loop"]);
  });

  it("cancels a frame waiting or held", () => {
    const host = createFakeHost();
    const gate = createFrameGate(host);
    const raf = host.requestAnimationFrame as (cb: () => void) => number;
    const cancel = host.cancelAnimationFrame as (id: number) => void;
    const ran: number[] = [];
    cancel(raf(() => ran.push(1)));
    expect(host.frames.size).toBe(0);
    gate.pause();
    cancel(raf(() => ran.push(2)));
    gate.resume();
    host.frame();
    expect(ran).toEqual([]);
  });

  it("uninstalls", () => {
    const host = createFakeHost();
    const raf = host.requestAnimationFrame;
    createFrameGate(host).uninstall();
    expect(host.requestAnimationFrame).toBe(raf);
    expect(() => createFrameGate({})).toThrow(/requestAnimationFrame/);
  });
});

describe("bindLifecycle", () => {
  it("pauses frames on suspend, releases held buttons and hides the document; resume undoes it", () => {
    vi.useFakeTimers();
    const host = createFakeHost();
    installShims({ host });
    const doc = host.document as unknown as HostTarget & { hidden?: boolean; visibilityState?: string };
    const gate = createFrameGate(host);
    const bridge = createKeyBridge({ target: doc });
    const app = fakeApplication();
    const events: string[] = [];
    doc.addEventListener("keyup", () => events.push("keyup"));
    doc.addEventListener("visibilitychange", () => events.push("visibility " + doc.visibilityState));
    const onSuspend = vi.fn();
    const onResume = vi.fn();
    const life = bindLifecycle(app, { gate, bridge, document: doc, onSuspend, onResume });
    bridge.press("right");
    app.emit("suspend");
    expect(life.suspended).toBe(true);
    expect(gate.paused).toBe(true);
    expect(doc.hidden).toBe(true);
    expect(bridge.isDown("right")).toBe(false);
    // No repeat comes while away.
    vi.advanceTimersByTime(2000);
    app.emit("suspend");
    expect(onSuspend).toHaveBeenCalledOnce();
    app.emit("resume");
    expect(gate.paused).toBe(false);
    expect(doc.visibilityState).toBe("visible");
    expect(onResume).toHaveBeenCalledOnce();
    expect(events).toEqual(["keyup", "visibility hidden", "visibility visible"]);
    life.unbind();
    expect(app.count("suspend") + app.count("resume")).toBe(0);
    vi.useRealTimers();
  });

  it("keeps the renderer from drawing in the background: its frame never runs", () => {
    const host = createFakeHost();
    installShims({ host });
    const gate = createFrameGate(host);
    const app = fakeApplication();
    bindLifecycle(app, { gate, document: host.document });
    const draws: number[] = [];
    const raf = host.requestAnimationFrame as (cb: (t: number) => void) => number;
    raf((t) => draws.push(t));
    app.emit("suspend");
    host.frame(100);
    expect(draws).toEqual([]);
    app.emit("resume");
    host.frame(200);
    expect(draws).toEqual([200]);
  });
});

describe("bindCanvas", () => {
  it("gives the app's first canvas as the view, and the later ones as the polyfill's", () => {
    const host = createFakeHost();
    const view = { getContext: (type: string) => ({ type, on: "view" }) };
    const binding = bindCanvas(view, { host });
    const doc = host.document as unknown as Document;
    expect(doc.createElement("div")).toEqual({ tagName: "DIV" });
    expect(binding.claimed).toBe(false);
    const first = doc.createElement("canvas") as unknown as FakeCanvasElement;
    expect(first).toBe(binding.element);
    expect(first.view).toBe(view);
    expect(binding.claimed).toBe(true);
    const text = doc.createElement("canvas") as unknown as FakeCanvasElement;
    expect(text.view).toBe("offscreen");
    binding.unbind();
    expect((doc.createElement("canvas") as unknown as FakeCanvasElement).view).toBe("offscreen");
  });

  it("uses the view's own toHTMLCanvas when the polyfill gave it one", () => {
    const host = createFakeHost();
    const element = {};
    const binding = bindCanvas({ getContext: () => null, toHTMLCanvas: () => element as HTMLCanvasElement }, { host });
    expect(binding.element).toBe(element);
  });

  it("answers the mount ids the layout has no view for with a stand-in that keeps nothing", () => {
    const host = createFakeHost();
    bindCanvas({ getContext: () => null }, { host });
    const doc = host.document as unknown as Document;
    const app = doc.getElementById("app")!;
    expect(app).not.toBe(null);
    expect(doc.getElementById("app")).toBe(app);
    const canvas = doc.createElement("canvas");
    expect(app.appendChild(canvas)).toBe(canvas);
    expect(doc.getElementById("other")).toBe(null);
  });

  it("keeps what the polyfill finds by id", () => {
    const host = createFakeHost();
    const found = { id: "app" };
    (host.document as { getElementById: unknown }).getElementById = () => found;
    bindCanvas({ getContext: () => null }, { host, ids: ["app"] });
    expect((host.document as unknown as Document).getElementById("app")).toBe(found);
  });

  it("needs the polyfill", () => {
    expect(() => bindCanvas({ getContext: () => null }, { host: {} })).toThrow(/canvas-polyfill/);
    const host = createFakeHost();
    delete host.HTMLCanvasElement;
    expect(() => bindCanvas({ getContext: () => null }, { host })).toThrow(/HTMLCanvasElement/);
  });

  it("is the canvas createRenderer() makes and draws on", async () => {
    const { createRenderer } = await import("@js-stack/renderer");
    const host = createFakeHost();
    const contexts: string[] = [];
    const view = {
      getContext(type: string) {
        contexts.push(type);
        return null;
      },
    };
    const binding = bindCanvas(view, { host });
    vi.stubGlobal("document", host.document);
    try {
      // No GL in Node: the renderer stops at the context, which it asked of the view.
      expect(() => createRenderer({ target: (host.document as unknown as Document).getElementById("app")! })).toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(binding.claimed).toBe(true);
    expect(contexts[0]).toBe("webgl");
    expect((binding.element as unknown as FakeCanvasElement).width).toBe(1920);
  });
});
