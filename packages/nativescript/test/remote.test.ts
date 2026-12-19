import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bindRemote,
  createKeyBridge,
  installShims,
  PRESS_TYPES,
  type HostTarget,
  type RemoteButton,
  type RemoteOptions,
  type RemotePress,
} from "@vie-stack/nativescript";
import { createFakeHost } from "./fake-host";

// UIGestureRecognizerState
const POSSIBLE = 0;
const BEGAN = 1;
const ENDED = 3;
const CANCELLED = 4;
const FAILED = 5;

interface FakeRecognizer {
  state: number;
  enabled: boolean;
  allowedPressTypes: number[];
  delegate: object | null;
  pressesBeganWithEvent(presses: object, event: object): void;
  pressesEndedWithEvent(presses: object, event: object): void;
  pressesCancelledWithEvent(presses: object, event: object): void;
}

/** The NativeScript runtime's `extend`: a subclass with the methods given, and the options kept. */
function nativeClass(name: string) {
  class Base {
    static made: { methods: object; options: object }[] = [];
    state = POSSIBLE;
    enabled = true;
    static extend(methods: object, options: object) {
      Base.made.push({ methods, options });
      class Sub extends Base {}
      Object.assign(Sub.prototype, methods);
      return Sub;
    }
  }
  Object.defineProperty(Base, "name", { value: name });
  return Base;
}

function presses(...types: number[]) {
  return { allObjects: { count: types.length, objectAtIndex: (i: number) => ({ type: types[i] }) } };
}

function setup(options: RemoteOptions = {}) {
  const host = createFakeHost();
  installShims({ host });
  const doc = host.document as unknown as HostTarget;
  const keys: string[] = [];
  doc.addEventListener("keydown", (e) => keys.push("down " + (e as unknown as { key: string }).key));
  doc.addEventListener("keyup", (e) => keys.push("up " + (e as unknown as { key: string }).key));
  const bridge = createKeyBridge({ target: doc });
  const runtime = {
    NSObject: nativeClass("NSObject"),
    UIGestureRecognizer: nativeClass("UIGestureRecognizer"),
    UIGestureRecognizerDelegate: { protocol: true },
  };
  const added: FakeRecognizer[] = [];
  const view = {
    addGestureRecognizer: (r: FakeRecognizer) => added.push(r),
    removeGestureRecognizer: (r: FakeRecognizer) => added.splice(added.indexOf(r), 1),
  };
  const window = { addGestureRecognizer: vi.fn(), removeGestureRecognizer: vi.fn(), rootViewController: { view } };
  const reported: RemotePress[] = [];
  const binding = bindRemote(bridge, window, { runtime, onPress: (p) => reported.push(p), ...options });
  const of = (button: RemoteButton) => added.find((r) => r.allowedPressTypes[0] === PRESS_TYPES[button])!;
  const press = (button: RemoteButton) => {
    const r = of(button);
    r.pressesBeganWithEvent(presses(PRESS_TYPES[button]), {});
    return r.state;
  };
  const release = (button: RemoteButton, cancel = false) => {
    const r = of(button);
    if (cancel) r.pressesCancelledWithEvent(presses(PRESS_TYPES[button]), {});
    else r.pressesEndedWithEvent(presses(PRESS_TYPES[button]), {});
    return r.state;
  };
  return { doc, keys, bridge, binding, added, window, of, press, release, reported, runtime };
}

describe("bindRemote", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("puts one recognizer per button on the root view controller's view", () => {
    const { added, window, runtime } = setup();
    expect(added.map((r) => r.allowedPressTypes)).toEqual([[0], [1], [2], [3], [4], [5], [6]]);
    expect(window.addGestureRecognizer).not.toHaveBeenCalled();
    expect(added.every((r) => r.delegate && r.delegate === added[0]!.delegate)).toBe(true);
    const delegate = runtime.NSObject.made[0]!;
    expect(delegate.options).toMatchObject({ protocols: [runtime.UIGestureRecognizerDelegate] });
    // Two of our buttons are read together.
    const simultaneous = (
      delegate.methods as {
        gestureRecognizerShouldRecognizeSimultaneouslyWithGestureRecognizer(a: object, b: object): boolean;
      }
    ).gestureRecognizerShouldRecognizeSimultaneouslyWithGestureRecognizer;
    expect(simultaneous(added[0]!, added[1]!)).toBe(true);
    expect(simultaneous(added[0]!, {})).toBe(false);
  });

  it("turns a press into keydown and its end into keyup, and takes the press from the system", () => {
    const { keys, press, release } = setup();
    expect(press("select")).toBe(BEGAN);
    expect(release("select")).toBe(ENDED);
    expect(press("left")).toBe(BEGAN);
    expect(release("left", true)).toBe(CANCELLED);
    expect(keys).toEqual(["down Enter", "up Enter", "down ArrowLeft", "up ArrowLeft"]);
  });

  it("repeats a held arrow through the bridge", () => {
    const { keys, press, release } = setup();
    press("down");
    vi.advanceTimersByTime(650);
    release("down");
    expect(keys).toEqual(["down ArrowDown", "down ArrowDown", "down ArrowDown", "down ArrowDown", "up ArrowDown"]);
  });

  it("lets an unhandled Menu go to the system, and keeps a handled one", () => {
    const { doc, keys, press, release, reported } = setup();
    expect(press("menu")).toBe(FAILED);
    // The app got the key, down and up, before the system took it.
    expect(keys).toEqual(["down Backspace", "up Backspace"]);
    expect(reported[0]).toMatchObject({ button: "menu", handled: false, toSystem: true });
    doc.addEventListener("keydown", (e) => e.preventDefault());
    expect(press("menu")).toBe(BEGAN);
    expect(release("menu")).toBe(ENDED);
    expect(reported.slice(1).map((p) => [p.phase, p.handled, p.toSystem])).toEqual([
      ["down", true, false],
      // Its keyup had no listener to prevent it.
      ["up", false, false],
    ]);
  });

  it("sends Menu to the system always with menu: system, and never with menu: app", () => {
    const always = setup({ menu: "system" });
    always.doc.addEventListener("keydown", (e) => e.preventDefault());
    expect(always.press("menu")).toBe(FAILED);
    const never = setup({ menu: "app" });
    expect(never.press("menu")).toBe(BEGAN);
  });

  it("never lets the other buttons go to the system", () => {
    const { press } = setup();
    for (const b of ["up", "down", "left", "right", "select", "playPause"] as const) expect(press(b)).toBe(BEGAN);
  });

  it("ignores presses of other types", () => {
    const { keys, of } = setup();
    of("select").pressesBeganWithEvent(presses(PRESS_TYPES.up), {});
    expect(keys).toEqual([]);
  });

  it("pauses every button but the ones kept, and resumes them", () => {
    const { binding, of } = setup();
    binding.pause(["menu"]);
    expect(of("menu").enabled).toBe(true);
    expect(of("select").enabled).toBe(false);
    binding.resume();
    expect(of("select").enabled).toBe(true);
  });

  it("removes the recognizers and releases held buttons on unbind", () => {
    const { binding, added, press, keys, bridge } = setup();
    press("up");
    const first = added[0]!;
    binding.unbind();
    expect(added).toHaveLength(0);
    expect(first.delegate).toBe(null);
    expect(keys).toEqual(["down ArrowUp", "up ArrowUp"]);
    expect(bridge.isDown("up")).toBe(false);
    binding.unbind();
  });

  it("makes its native classes once per runtime", () => {
    const a = setup();
    bindRemote(a.bridge, a.window, { runtime: a.runtime });
    expect(a.runtime.UIGestureRecognizer.made).toHaveLength(1);
    expect(a.runtime.UIGestureRecognizer.made[0]!.options).toEqual({ name: "VieStackRemoteRecognizer" });
  });

  it("throws without UIKit", () => {
    expect(() =>
      bindRemote(createKeyBridge(), { addGestureRecognizer() {}, removeGestureRecognizer() {} }, { runtime: {} }),
    ).toThrow(/tvOS/);
  });
});
