// The boot of an Apple TV app, for its NativeScript project's app/app.ts:
// import { runTvApp } from "@vie-stack/nativescript/app";
// runTvApp({ entry: () => import("../../src/main") });
import "@nativescript/canvas-polyfill";
import { Application, Color, GridLayout } from "@nativescript/core";
import { Canvas } from "@nativescript/canvas";
import { bindCanvas, type CanvasBinding } from "./canvas";
import { createKeyBridge, type KeyBridge } from "./keys";
import { bindLifecycle, createFrameGate, type FrameGate, type LifecycleBinding } from "./lifecycle";
import { bindRemote, type MenuMode, type RemoteBinding, type RemotePress } from "./remote";
import { installShims } from "./shims";

/** Options of {@link runTvApp}. */
export interface TvAppOptions {
  /** Imports the app's web entry, unchanged: `() => import("../../src/main")`. */
  entry(): Promise<unknown>;
  /** `location.search` the app starts with (`"?stats"`). Default `""`. */
  search?: string;
  /** `location.hash` the app starts with. Default `""`. */
  hash?: string;
  /** Mount ids the app looks up (see `bindCanvas`). Default `["app", "root"]`. */
  ids?: string[];
  /** What Menu does (see `MenuMode`). Default `"unhandled"`. */
  menu?: MenuMode;
  /** Milliseconds a held arrow waits before it repeats. Default 400. */
  repeatDelay?: number;
  /** Milliseconds between repeats of a held arrow. Default 100. */
  repeatInterval?: number;
  /** The color behind the canvas. Default `"#000000"`. */
  background?: string;
  /** Called after every remote press, for logs. */
  onPress?(press: RemotePress): void;
  /** Called when the boot or the entry fails. Default: `console.error`. */
  onError?(error: unknown): void;
}

/** What {@link runTvApp} sets up, filled in once the canvas is ready. */
export interface TvApp {
  /** Resolves when the app's entry has loaded. */
  readonly ready: Promise<void>;
  readonly gate: FrameGate;
  readonly canvas: CanvasBinding | undefined;
  readonly bridge: KeyBridge | undefined;
  /** Undefined where there is no Siri Remote to read (iOS). */
  readonly remote: RemoteBinding | undefined;
  readonly lifecycle: LifecycleBinding | undefined;
}

/**
 * Runs an app written for the browser on Apple TV: installs the shims and the frame gate, starts
 * NativeScript with one full-screen `Canvas` view, and once the view is ready binds it as the
 * renderer's canvas, reads the Siri Remote into key events on `document`, pauses the frames in
 * the background, and then imports the app's entry.
 */
export function runTvApp(options: TvAppOptions): TvApp {
  const fail =
    options.onError ||
    ((error: unknown) => {
      console.error("The app failed to start:", error);
    });
  installShims({ search: options.search, hash: options.hash });
  const gate = createFrameGate();
  const app = {
    gate,
    canvas: undefined as CanvasBinding | undefined,
    bridge: undefined as KeyBridge | undefined,
    remote: undefined as RemoteBinding | undefined,
    lifecycle: undefined as LifecycleBinding | undefined,
    ready: undefined as unknown as Promise<void>,
  };
  let done!: () => void;
  app.ready = new Promise<void>((resolve) => (done = resolve));

  const boot = (view: Canvas) => {
    app.canvas = bindCanvas(view as never, { ids: options.ids });
    const bridge = (app.bridge = createKeyBridge({
      repeatDelay: options.repeatDelay,
      repeatInterval: options.repeatInterval,
    }));
    const ios = (Application as unknown as { ios?: { window?: unknown } }).ios;
    if (
      ios &&
      ios.window &&
      typeof (globalThis as { UIGestureRecognizer?: unknown }).UIGestureRecognizer === "function"
    )
      app.remote = bindRemote(bridge, ios.window as never, { menu: options.menu, onPress: options.onPress });
    app.lifecycle = bindLifecycle(Application as never, { gate, bridge });
    return options.entry().then(() => done());
  };

  Application.run({
    create() {
      const root = new GridLayout();
      root.backgroundColor = new Color(options.background || "#000000");
      const view = new Canvas();
      view.width = "100%" as never;
      view.height = "100%" as never;
      // The whole screen, under the title-safe insets too: the app keeps its own safe area.
      (view as unknown as { iosOverflowSafeArea: boolean }).iosOverflowSafeArea = true;
      view.on("ready", () => {
        // The view's ready callback swallows what it throws: report it, or it is a black screen.
        try {
          boot(view).catch(fail);
        } catch (error) {
          fail(error);
        }
      });
      root.addChild(view);
      return root;
    },
  });
  return app;
}
