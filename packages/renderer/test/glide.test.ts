import { describe, expect, test } from "vitest";
import { Node, type Renderer } from "@js-stack/renderer";
import { createGlide } from "@js-stack/renderer/glide";
import { createVirtualList } from "@js-stack/renderer/virtual";

// A renderer that only runs tickers, at the times the test gives.
function fakeRenderer() {
  const tickers: ((t: number) => boolean)[] = [];
  const r = {
    addTicker(t: (n: number) => boolean) {
      tickers.push(t);
      return () => {};
    },
  } as unknown as Renderer;
  const at = (t: number) => {
    for (let i = 0; i < tickers.length; i++) if (!tickers[i]!(t)) tickers.splice(i--, 1);
  };
  return { r, at, tickers };
}

describe("glide", () => {
  test("moves at a constant speed and lands on the target", async () => {
    const { r, at, tickers } = fakeRenderer();
    const g = createGlide(r, { speed: 1000 });
    const n = new Node({ x: 0 });
    const anim = g.tween(n, { x: -333 }, { duration: 250 });
    expect(g.target(n, "x")).toBe(-333);
    at(1000); // the first frame moves one 60 Hz frame
    expect(n.x).toBe(-16);
    const xs = [n.x];
    for (let t = 1020; n.x !== -333; t += 20) {
      at(t);
      xs.push(n.x);
    }
    // 20 px every 20 ms until the last step, which is shorter and lands on the target.
    for (let i = 1; i < xs.length - 1; i++) expect(xs[i]! - xs[i - 1]!).toBeCloseTo(-20, 9);
    const last = xs[xs.length - 2]! - xs[xs.length - 1]!;
    expect(last).toBeGreaterThan(0);
    expect(last).toBeLessThanOrEqual(20);
    expect(Number.isInteger(n.x)).toBe(true);
    await anim.finished;
    expect(g.running).toBe(0);
    // Nothing moves: the ticker is gone, so the loop can stop.
    expect(tickers).toHaveLength(0);
  });

  test("the speed follows the frame time, not the frame count", () => {
    const { r, at } = fakeRenderer();
    const g = createGlide(r, { speed: 600 });
    const n = new Node({ x: 0 });
    g.tween(n, { x: 1000 }, { duration: 0 });
    at(0);
    at(50); // a slow frame moves further
    expect(n.x).toBeCloseTo(9.6 + 30, 9);
    at(60);
    expect(n.x).toBeCloseTo(9.6 + 36, 9);
    at(5000); // a stall moves 100 ms at most
    expect(n.x).toBeCloseTo(9.6 + 36 + 60, 9);
  });

  test("a new target while it moves goes on from where it is, at the same speed, without starting again", () => {
    const { r, at } = fakeRenderer();
    const g = createGlide(r, { speed: 1000 });
    const n = new Node({ x: 0 });
    g.tween(n, { x: 100 }, { duration: 0 });
    at(0);
    at(20);
    at(40);
    expect(n.x).toBeCloseTo(56, 9);
    // A held key: the next item. No jump, no slower first frame, no ease.
    g.tween(n, { x: 200 }, { duration: 0 });
    expect(g.running).toBe(1);
    expect(n.x).toBeCloseTo(56, 9);
    at(60);
    expect(n.x).toBeCloseTo(76, 9);
    at(80);
    expect(n.x).toBeCloseTo(96, 9);
    at(100);
    expect(n.x).toBeCloseTo(116, 9); // past the first target, same speed
    // Back the other way: the same speed toward the new target.
    g.tween(n, { x: 0 }, { duration: 0 });
    at(120);
    expect(n.x).toBeCloseTo(96, 9);
    for (let t = 140; g.running; t += 20) at(t);
    expect(n.x).toBe(0);
  });

  test("a tween replaced by a new target resolves; the last one resolves when it lands", async () => {
    const { r, at } = fakeRenderer();
    const g = createGlide(r, { speed: 1000 });
    const n = new Node({ x: 0 });
    const order: string[] = [];
    const first = g.tween(n, { x: 100 }, { duration: 0 });
    first.finished.then(() => order.push("first"));
    at(0);
    const second = g.tween(n, { x: 200 }, { duration: 0 });
    second.finished.then(() => order.push("second"));
    await new Promise((r) => setTimeout(r));
    expect(order).toEqual(["first"]);
    // The first tween's stop no longer stops the motion the second one took over.
    first.stop();
    expect(g.running).toBe(1);
    for (let t = 20; g.running; t += 20) at(t);
    await second.finished;
    expect(order).toEqual(["first", "second"]);
    expect(n.x).toBe(200);
  });

  test("a property at its target does not move; stop and a speed change apply at once", () => {
    const { r, at } = fakeRenderer();
    const g = createGlide(r, { speed: 1000 });
    const n = new Node({ x: 10, y: 0 });
    g.tween(n, { x: 10 }, { duration: 0 });
    expect(g.running).toBe(0);
    g.tween(n, { x: 1000, y: 1000 }, { duration: 0 });
    at(0);
    g.speed = 500;
    at(20);
    expect(n.x).toBeCloseTo(10 + 16 + 10, 9);
    g.stop(n, "x");
    expect(g.running).toBe(1);
    at(40);
    expect(n.x).toBeCloseTo(36, 9);
    expect(n.y).toBeCloseTo(16 + 10 + 10, 9);
    g.stop(n);
    expect(g.running).toBe(0);
  });

  test("a virtual list scrolls with it: retargeted by each scrollTo, landing on the item, whole pixels", async () => {
    const { r, at } = fakeRenderer();
    const g = createGlide(r, { speed: 2000 });
    const parent = new Node({ w: 1000, h: 300 });
    const list = createVirtualList({
      parent,
      count: 100,
      itemSize: 250,
      gap: 10,
      margin: 1,
      animator: g,
      create: () => new Node({ w: 250, h: 100 }),
    });
    list.scrollTo(1);
    at(0);
    at(20);
    const x = list.content.x;
    expect(x).toBeCloseTo(-72, 9); // 32 px, then 40 px a 20 ms frame
    // Repeats of a held Right while it moves.
    list.scrollTo(2);
    list.scrollTo(3);
    expect(list.content.x).toBe(x);
    at(40);
    expect(list.content.x).toBeCloseTo(-112, 9);
    let t = 40;
    while (g.running) at((t += 20));
    // 3 * 260 = 780 px at 40 px a frame.
    expect(t).toBe(40 + Math.ceil((780 - 112) / 40) * 20);
    expect(list.content.x).toBe(-780);
    expect(list.scroll()).toBe(780);
    await new Promise((r) => setTimeout(r));
    // Settled: only what the screen shows at the target (lines 3 to 6) and the margin are made.
    expect(list.range()).toEqual([2, 7]);
  });
});
