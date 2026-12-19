import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createFocusEngine, type FocusEngine } from "@vie-stack/focus";
import { createKeyRepeat, type KeyRepeatOptions } from "@vie-stack/focus/repeat";

const RIGHT = { keyCode: 39 };
const ENTER = { keyCode: 13 };

function setup(n: number, options: KeyRepeatOptions = {}) {
  const f: FocusEngine = createFocusEngine();
  const row = f.add({ group: { topology: "row" } });
  const items = Array.from({ length: n }, () => f.add({ parent: row }));
  f.focus(items[0]!);
  let t = 0;
  const actions: string[] = [];
  f.root.onAction = (a) => void actions.push(a);
  const keys = createKeyRepeat(f, { now: () => t, ...options });
  const index = () => items.indexOf(f.focused()!);
  return { f, items, keys, index, actions, at: (ms: number) => (t = ms) };
}

describe("held arrows", () => {
  test("a tap always moves; repeats wait for the frame of the previous move", () => {
    const { keys, index, at } = setup(10);
    expect(keys.keydown(RIGHT)).toBe(true);
    expect(index()).toBe(1);
    // Repeats every 30 ms, faster than the frames: dropped until drawn() says the move is on screen.
    at(30);
    keys.keydown({ ...RIGHT, repeat: true });
    at(60);
    keys.keydown({ ...RIGHT, repeat: true });
    expect(index()).toBe(1);
    keys.drawn();
    at(90);
    keys.keydown({ ...RIGHT, repeat: true });
    expect(index()).toBe(2);
    // Two taps in a row both move, drawn or not.
    keys.keyup(RIGHT);
    at(300);
    keys.keydown(RIGHT);
    keys.keyup(RIGHT);
    at(310);
    keys.keydown(RIGHT);
    expect(index()).toBe(4);
  });

  test("a repeat with no frame moves after maxWait", () => {
    const { keys, index, at } = setup(10, { maxWait: 100 });
    keys.keydown(RIGHT);
    at(50);
    keys.keydown({ ...RIGHT, repeat: true });
    expect(index()).toBe(1);
    at(120);
    keys.keydown({ ...RIGHT, repeat: true });
    expect(index()).toBe(2);
  });

  test("a key-down of the same key without key-up is a repeat (no repeat flag)", () => {
    const { keys, index, at } = setup(10);
    keys.keydown(RIGHT);
    at(40);
    keys.keydown(RIGHT);
    expect(index()).toBe(1);
  });

  test("interval throttles, and acceleration steps further once held long", () => {
    const { keys, index, at } = setup(20, { waitForFrame: false, interval: 100, accelerate: { after: 1000, step: 3 } });
    keys.keydown(RIGHT);
    at(50);
    keys.keydown({ ...RIGHT, repeat: true });
    expect(index()).toBe(1);
    at(100);
    keys.keydown({ ...RIGHT, repeat: true });
    expect(index()).toBe(2);
    at(1000);
    keys.keydown({ ...RIGHT, repeat: true });
    expect(index()).toBe(5);
    // Stops at the end of the row.
    at(1100);
    keys.keydown({ ...RIGHT, repeat: true });
    at(1200);
    keys.keydown({ ...RIGHT, repeat: true });
    at(1300);
    keys.keydown({ ...RIGHT, repeat: true });
    at(1400);
    keys.keydown({ ...RIGHT, repeat: true });
    at(1500);
    keys.keydown({ ...RIGHT, repeat: true });
    expect(index()).toBe(19);
  });

  test("unknown keys are not taken", () => {
    const { keys } = setup(2);
    expect(keys.keydown({ keyCode: 1234 })).toBe(false);
    expect(keys.keyup({ keyCode: 1234 })).toBe(false);
  });
});

describe("long press", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  test("a tap dispatches its own action on key-up", () => {
    const { keys, actions } = setup(2, { longPress: { enter: "menu" } });
    keys.keydown(ENTER);
    expect(actions).toEqual([]);
    keys.keyup(ENTER);
    expect(actions).toEqual(["enter"]);
    vi.advanceTimersByTime(1000);
    expect(actions).toEqual(["enter"]);
  });

  test("held past longPressMs with repeats: the long action once, and nothing on release", () => {
    const { keys, actions } = setup(2, { longPress: { enter: "menu" }, longPressMs: 400 });
    keys.keydown(ENTER);
    keys.keydown({ ...ENTER, repeat: true });
    vi.advanceTimersByTime(400);
    expect(actions).toEqual(["menu"]);
    keys.keydown({ ...ENTER, repeat: true });
    keys.keyup(ENTER);
    expect(actions).toEqual(["menu"]);
  });

  test("no key-up and no repeat (a remote that drops key-up): a tap after longPressMs", () => {
    const { keys, actions } = setup(2, { longPress: { enter: "menu" } });
    keys.keydown(ENTER);
    vi.advanceTimersByTime(500);
    expect(actions).toEqual(["enter"]);
    // A late repeat does not start a press of its own.
    keys.keydown({ ...ENTER, repeat: true });
    vi.advanceTimersByTime(1000);
    expect(actions).toEqual(["enter"]);
  });
});
