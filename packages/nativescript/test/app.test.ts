import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeHost, type FakeHost } from "./fake-host";

// NativeScript, mocked: Application.run calls `create` at once, and a Canvas view's "ready" fires
// when the test says so.
const ns = vi.hoisted(() => ({
  root: undefined as unknown,
  handlers: new Map<string, (() => void)[]>(),
  canvases: [] as { ready(): void; width: unknown; height: unknown; iosOverflowSafeArea?: boolean }[],
  ios: undefined as unknown,
}));

vi.mock("@nativescript/canvas-polyfill", () => ({}));
vi.mock("@nativescript/core", () => {
  class View {
    width: unknown;
    height: unknown;
    backgroundColor: unknown;
    children: unknown[] = [];
    listeners = new Map<string, () => void>();
    on(event: string, handler: () => void) {
      this.listeners.set(event, handler);
    }
  }
  class GridLayout extends View {
    addChild(view: unknown) {
      this.children.push(view);
    }
  }
  class Color {
    declare hex: string;
    constructor(hex: string) {
      this.hex = hex;
    }
  }
  const Application = {
    run(entry: { create(): unknown }) {
      ns.root = entry.create();
    },
    on: (e: string, h: () => void) => ns.handlers.set(e, (ns.handlers.get(e) || []).concat([h])),
    off() {},
    get ios() {
      return ns.ios;
    },
  };
  return { Application, Color, GridLayout, View };
});
vi.mock("@nativescript/canvas", async () => {
  const { View } = (await import("@nativescript/core")) as unknown as { View: new () => object };
  class Canvas extends (View as new () => { listeners: Map<string, () => void> }) {
    constructor() {
      super();
      ns.canvases.push(this as never);
      (this as unknown as { ready(): void }).ready = () => this.listeners.get("ready")!();
    }
    getContext() {
      return null;
    }
  }
  return { Canvas };
});

function useHost(): FakeHost {
  const host = createFakeHost();
  for (const k of [
    "window",
    "document",
    "XMLHttpRequest",
    "Worker",
    "HTMLCanvasElement",
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ])
    vi.stubGlobal(k, host[k]);
  return host;
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as Record<string, unknown>).__vieStackShims;
  ns.canvases.length = 0;
  ns.handlers.clear();
  ns.ios = undefined;
});

describe("runTvApp", () => {
  it("makes a full-screen canvas, and on ready binds it and imports the entry", async () => {
    const host = useHost();
    const { runTvApp } = await import("@vie-stack/nativescript/app");
    const entry = vi.fn(async () => {
      // The app's own code, as on the web.
      const canvas = (host.document as unknown as Document).createElement("canvas");
      expect(canvas).toBe(app.canvas!.element);
      expect((globalThis as unknown as { location: Location }).location.search).toBe("?stats");
    });
    const app = runTvApp({ entry, search: "?stats" });
    const root = ns.root as { children: unknown[]; backgroundColor: { hex: string } };
    expect(root.backgroundColor.hex).toBe("#000000");
    expect(root.children).toEqual([ns.canvases[0]]);
    expect(ns.canvases[0]).toMatchObject({ width: "100%", height: "100%", iosOverflowSafeArea: true });
    expect(entry).not.toHaveBeenCalled();
    ns.canvases[0]!.ready();
    await app.ready;
    expect(entry).toHaveBeenCalledOnce();
    expect(app.bridge).toBeDefined();
    // No UIKit here (iOS-less test): no remote.
    expect(app.remote).toBeUndefined();
    expect(ns.handlers.get("suspend")).toHaveLength(1);
    ns.handlers.get("suspend")![0]!();
    expect(app.gate.paused).toBe(true);
  });

  it("reads the remote where UIKit is", async () => {
    useHost();
    const added: object[] = [];
    ns.ios = { window: { rootViewController: { view: { addGestureRecognizer: (r: object) => added.push(r) } } } };
    // A native class of the runtime: a constructor whose `extend` makes one with the methods given.
    const make = () =>
      Object.assign(function Native() {}, {
        extend(methods: object) {
          function Sub() {}
          Object.assign(Sub.prototype, methods);
          return Sub;
        },
      });
    vi.stubGlobal("UIGestureRecognizer", make());
    vi.stubGlobal("NSObject", make());
    vi.stubGlobal("UIGestureRecognizerDelegate", {});
    const { runTvApp } = await import("@vie-stack/nativescript/app");
    const app = runTvApp({ entry: async () => {} });
    ns.canvases[0]!.ready();
    await app.ready;
    expect(app.remote).toBeDefined();
    expect(added).toHaveLength(7);
  });

  it("reports a failed entry instead of a black screen", async () => {
    useHost();
    const { runTvApp } = await import("@vie-stack/nativescript/app");
    const onError = vi.fn();
    runTvApp({ entry: () => Promise.reject(new Error("no entry")), onError });
    ns.canvases[0]!.ready();
    await new Promise((r) => setTimeout(r, 0));
    expect(onError).toHaveBeenCalledWith(new Error("no entry"));
  });
});
