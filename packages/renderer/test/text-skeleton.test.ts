import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Node } from "@js-stack/renderer";
import { createTextSkeleton, type TextSkeletonOptions } from "@js-stack/renderer/text-skeleton";
import { fakeRenderer } from "./fake-gl";

const BAR = 0x3e4042ff;

beforeEach(() => {
  const ctx = {
    font: "",
    fillStyle: "",
    measureText: (text: string) => ({ width: text.length * 10, actualBoundingBoxAscent: 14 }),
    clearRect() {},
    fillText() {},
  };
  vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A renderer past its first frame (which draws everything), and `slow`: a frame with time for one line only. */
function scene(options: Partial<TextSkeletonOptions> | null = {}) {
  const r = fakeRenderer();
  const R = r.renderer;
  R.flush();
  const skeleton = options && createTextSkeleton(R, { color: () => BAR, ...options });
  const slow = () => {
    let t = performance.now();
    const spy = vi.spyOn(performance, "now").mockImplementation(() => (t += 5000));
    R.flush();
    spy.mockRestore();
  };
  const text = (text: string, y: number, more: object = {}): Node => {
    const n = R.createNode({ x: 100, y, text, fontSize: 20, lineHeight: 30, ...more });
    R.root.insert(n);
    return n;
  };
  // The one line a slow frame always draws: what follows it waits.
  const first = () => text("first " + Math.random(), 0);
  /** What is drawn from `y` down: bars sample no texture. */
  const from = (y: number) =>
    r
      .drawn()
      .filter((q) => q.y0 >= y - 2)
      .map((q) => ({ x: q.x0, y: q.y0, w: q.x1 - q.x0, h: q.y1 - q.y0, bar: q.u1 === 0 }));
  return { ...r, R, skeleton, slow, text, first, from };
}

describe("text skeleton", () => {
  test("a line that waits shows a bar as wide as it, then the line in the same place", () => {
    const { R, slow, text, first, from } = scene();
    first();
    const n = text("Kamen Rider", 200);
    slow();
    expect(from(200)).toEqual([{ x: 100, y: 205, w: 110, h: 20, bar: true }]);
    const size = [n.w, n.h];
    R.flush();
    const [line, ...others] = from(200);
    expect(others).toEqual([]);
    expect(line!.bar).toBe(false);
    // The line's canvas is a pixel wider on each side.
    expect(line!.x).toBe(99);
    expect(line!.w).toBe(112);
    expect([n.w, n.h]).toEqual(size);
  });

  test("without it the place is empty", () => {
    const { slow, text, first, from } = scene(null);
    first();
    text("Kamen Rider", 200);
    slow();
    expect(from(200)).toEqual([]);
  });

  test("one bar per line of the layout, wrapped and clamped, each as wide as its line", () => {
    const { slow, text, first, from } = scene();
    first();
    text("one two three four five six", 200, { w: 100, maxLines: 2 });
    slow();
    const bars = from(200);
    expect(bars.map((b) => [b.y, b.h, b.bar])).toEqual([
      [205, 20, true],
      [235, 20, true],
    ]);
    for (const b of bars) expect(b.w).toBeLessThanOrEqual(100);
    expect(bars[0]!.w).toBe(70);
  });

  test("a text group shows bars for all its lines until every one is drawn", () => {
    const { R, slow, text, first, from } = scene();
    text("2005", 100);
    R.flush();
    first();
    const card = R.createNode({ x: 100, y: 300, w: 300, h: 100 });
    card.textGroup = true;
    card.insert(R.createNode({ text: "Kamen Rider", fontSize: 20 }));
    card.insert(R.createNode({ y: 40, text: "2005", fontSize: 20 }));
    R.root.insert(card);
    slow();
    expect(from(300).map((q) => q.bar)).toEqual([true, true]);
    R.flush();
    expect(from(300).map((q) => q.bar)).toEqual([false, false]);
  });

  test("the sheen runs while a bar shows, and the renderer rests once the text is drawn", () => {
    const sheens: number[] = [];
    const { R, slow, text, first } = scene({ highlight: () => (sheens.push(1), 0xffffffff) });
    first();
    for (let i = 0; i < 4; i++) text("Kamen Rider " + i, 200 + i * 40);
    slow();
    // Each frame draws a line and moves the sheen on over the bars left.
    let last = sheens.length;
    expect(last).toBe(4);
    for (const left of [3, 2, 1]) {
      slow();
      expect(sheens.length - last).toBe(left);
      last = sheens.length;
    }
    slow();
    R.flush();
    const { idle } = R.stats;
    R.flush();
    expect(R.stats.idle).toBe(idle + 1);
    expect(sheens).toHaveLength(last);
  });

  test("reduced motion: bars that hold still, recolored in place by refresh", () => {
    let color = BAR;
    const colors: number[] = [];
    const { slow, text, first, from, skeleton } = scene({
      color: () => (colors.push(color), color),
      highlight: () => 0xffffffff,
      animate: () => false,
    });
    first();
    text("Kamen Rider", 200);
    text("Kamen Rider Black", 240);
    slow();
    expect(from(200).map((q) => q.bar)).toEqual([true, true]);
    // Nothing asks for another write of them.
    const written = colors.length;
    skeleton!.refresh();
    expect(colors).toHaveLength(written);
    color = 0xe4e6ebff;
    skeleton!.refresh();
    slow();
    // One line was drawn, the other's bar took the new color.
    expect(from(200).map((q) => q.bar)).toEqual([false, true]);
    expect(colors.at(-1)).toBe(0xe4e6ebff);
  });

  test("no bar for a hidden node, one at alpha 0 or one far off the screen; destroy takes them away", () => {
    const { R, slow, text, first, from, skeleton } = scene();
    first();
    text("hidden one", 200).hidden = true;
    text("clear one", 240).alpha = 0;
    text("far away", 5000);
    text("shown one", 300);
    slow();
    expect(from(200)).toEqual([{ x: 100, y: 305, w: 90, h: 20, bar: true }]);
    skeleton!.destroy();
    first();
    slow();
    expect(from(200)).toEqual([]);
    R.flush();
    expect(from(200).map((q) => q.bar)).toEqual([false]);
  });
});

describe("the text budget", () => {
  test("a frame whose pictures and tickers took the upload budget still draws text on the screen", () => {
    const { R, text, from } = scene(null);
    let t = 0;
    vi.spyOn(performance, "now").mockImplementation(() => t);
    const stop = R.addTicker(() => ((t += 50), true));
    for (let i = 0; i < 5; i++) text("line " + i, 200 + i * 40);
    R.flush();
    expect(from(200)).toHaveLength(5);
    stop();
  });
});
