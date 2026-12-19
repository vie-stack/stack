import { describe, expect, test } from "vitest";
import { Node, type Renderer } from "@js-stack/renderer";
import { createAnimator, easings } from "@js-stack/renderer/animation";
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

describe("tweens", () => {
  test("move from the current value to the target over the duration, with the easing", async () => {
    const { r, at, tickers } = fakeRenderer();
    const a = createAnimator(r);
    const n = new Node({ x: 0 });
    const anim = a.tween(n, { x: 100 }, { duration: 100, easing: easings.linear });
    at(1000); // the first frame starts it
    expect(n.x).toBe(0);
    at(1050);
    expect(n.x).toBe(50);
    expect(a.target(n, "x")).toBe(100);
    at(1100);
    expect(n.x).toBe(100);
    await anim.finished;
    expect(a.running).toBe(0);
    // No animation left: the ticker is gone, so the loop can stop.
    expect(tickers).toHaveLength(0);
  });

  test("a new tween of the same property replaces the old one from where it is", () => {
    const { r, at } = fakeRenderer();
    const a = createAnimator(r);
    const n = new Node();
    a.tween(n, { x: 100 }, { duration: 100, easing: easings.linear });
    at(0);
    at(50);
    a.tween(n, { x: 0 }, { duration: 100, easing: easings.linear });
    expect(a.running).toBe(1);
    at(60);
    at(110);
    expect(n.x).toBe(25);
  });

  test("a tween to the value a running tween goes to, or the value the property has, changes nothing", async () => {
    const { r, at } = fakeRenderer();
    const a = createAnimator(r);
    const n = new Node({ x: 0 });
    const first = a.tween(n, { x: 100 }, { duration: 100, easing: easings.linear });
    at(1000);
    at(1050);
    const again = a.tween(n, { x: 100 }, { duration: 100, easing: easings.linear });
    at(1100);
    // Still the first tween: it ends at its own time.
    expect(n.x).toBe(100);
    expect(a.running).toBe(0);
    await Promise.all([first.finished, again.finished]);
    await a.tween(n, { x: 100 }, { duration: 100 }).finished;
    expect(a.running).toBe(0);
  });

  test("delay and stop", () => {
    const { r, at } = fakeRenderer();
    const a = createAnimator(r);
    const n = new Node({ alpha: 1 });
    const anim = a.tween(n, { alpha: 0 }, { duration: 100, delay: 100, easing: easings.linear });
    at(0);
    at(50);
    expect(n.alpha).toBe(1);
    at(150);
    expect(n.alpha).toBe(0.5);
    anim.stop();
    at(300);
    expect(n.alpha).toBe(0.5);
  });
});

describe("springs", () => {
  test("a target that is not a number is not animated, and a spring from NaN ends on its target", async () => {
    const { r, at, tickers } = fakeRenderer();
    const a = createAnimator(r);
    const n = new Node({ x: 10 });
    await a.spring(n, { x: NaN }).finished;
    expect(tickers).toHaveLength(0);
    expect(n.x).toBe(10);
    // The node's own value is NaN (a size divided by 0 set it): the spring ends at once, on its target.
    n.x = NaN;
    const anim = a.spring(n, { x: 50 });
    for (let t = 0; t < 5 && tickers.length; t++) at(1000 + t * 16);
    expect(tickers).toHaveLength(0);
    expect(n.x).toBe(50);
    await anim.finished;
  });

  test("settle at the target", () => {
    const { r, at } = fakeRenderer();
    const a = createAnimator(r);
    const n = new Node({ scale: 1 });
    a.spring(n, { scale: 1.2 }, { stiffness: 300, damping: 30 });
    let t = 0;
    for (; t < 3000 && a.running; t += 16) at(t);
    expect(n.scale).toBe(1.2);
    expect(t).toBeLessThan(1500);
  });
});

describe("maxStep", () => {
  test("a tween after a long frame moves as far as maxStep would, and ends that much later", () => {
    const { r, at } = fakeRenderer();
    const a = createAnimator(r);
    const n = new Node({ x: 0 });
    a.tween(n, { x: 100 }, { duration: 100, easing: easings.linear, maxStep: 20 });
    at(1000);
    at(1010);
    expect(n.x).toBe(10);
    at(1110); // a 100 ms frame counts as 20
    expect(n.x).toBe(30);
    at(1120);
    expect(n.x).toBe(40);
    for (let t = 1140; t <= 1180; t += 20) at(t);
    expect(n.x).toBe(100);
    expect(a.running).toBe(0);
  });

  test("without maxStep a tween keeps to the clock", () => {
    const { r, at } = fakeRenderer();
    const a = createAnimator(r);
    const n = new Node({ x: 0 });
    a.tween(n, { x: 100 }, { duration: 100, easing: easings.linear });
    at(1000);
    at(1010);
    at(1090);
    expect(n.x).toBe(90);
  });

  test("a spring after a long frame moves as far as maxStep would", () => {
    const run = (maxStep?: number) => {
      const { r, at } = fakeRenderer();
      const a = createAnimator(r);
      const n = new Node({ y: 0 });
      a.spring(n, { y: -500 }, { stiffness: 400, damping: 40, maxStep });
      at(1000);
      at(1016);
      at(1216); // a 200 ms frame
      return n.y;
    };
    const capped = run(34);
    const { r, at } = fakeRenderer();
    const a = createAnimator(r);
    const n = new Node({ y: 0 });
    a.spring(n, { y: -500 }, { stiffness: 400, damping: 40 });
    at(1000);
    at(1016);
    at(1050); // 34 ms
    expect(capped).toBeCloseTo(n.y, 5);
    expect(run()).toBeLessThan(capped); // the default 100 ms cap lets it go further
  });
});

describe("maxStep on a slow device", () => {
  test("when every frame is long, the cap follows the frames and the tween keeps to the clock after the first", () => {
    const { r, at } = fakeRenderer();
    const a = createAnimator(r);
    const n = new Node({ x: 0 });
    a.tween(n, { x: 300 }, { duration: 300, easing: easings.linear, maxStep: 34 });
    // The first frame after the start has no average yet and moves 34 ms; every later one keeps to the clock.
    for (let t = 1000; t <= 1300; t += 100) at(t);
    expect(n.x).toBe(234);
    at(1400);
    expect(n.x).toBe(300);
  });

  test("a spring with maxStep keeps to the clock on 100 ms frames, and is still capped after one long frame on 16 ms frames", () => {
    const run = (frames: number[]) => {
      const { r, at } = fakeRenderer();
      const a = createAnimator(r);
      const n = new Node({ y: 0 });
      a.spring(n, { y: -500 }, { stiffness: 400, damping: 40, maxStep: 34, overshoot: false });
      let t = 1000;
      at(t);
      for (const f of frames) at((t += f));
      return n.y;
    };
    // 100 ms frames move it about as far as 16 ms frames over the same time.
    const slow = run([100, 100, 100]);
    const fast = run(Array(19).fill(16) as number[]);
    expect(Math.abs(slow - fast)).toBeLessThan(25);
    // One 200 ms frame after 16 ms frames moves it as a 34 ms one would.
    expect(run([16, 16, 16, 200])).toBeCloseTo(run([16, 16, 16, 34]), 5);
  });

  test("a spring sent on before every frame (a key each frame) moves by the time between frames, as one sent once does", () => {
    const run = (again: boolean) => {
      const { r, at } = fakeRenderer();
      const a = createAnimator(r);
      const n = new Node({ y: 0 });
      const options = { stiffness: 400, damping: 40, maxStep: 34, overshoot: false };
      a.spring(n, { y: -2000 }, options);
      for (let t = 1000; t <= 1500; t += 100) {
        if (again) a.spring(n, { y: -2000 }, options);
        at(t);
      }
      return n.y;
    };
    expect(run(true)).toBeCloseTo(run(false), 5);
  });
});

describe("overshoot", () => {
  const fast = (overshoot?: boolean) => {
    const { r, at } = fakeRenderer();
    const a = createAnimator(r);
    const n = new Node({ y: 0 });
    // Going fast to -2000, then a near target: the velocity it keeps carries it past.
    a.spring(n, { y: -2000 }, { stiffness: 400, damping: 40 });
    let t = 1000;
    for (; t < 1200; t += 16) at(t);
    a.spring(n, { y: n.y - 20 }, { stiffness: 400, damping: 40, overshoot });
    const target = a.target(n, "y");
    let low = n.y;
    for (; t < 4000 && a.running; t += 16) {
      at(t);
      low = Math.min(low, n.y);
    }
    return { low, target, y: n.y };
  };

  test("a spring may pass its target by default", () => {
    const { low, target, y } = fast();
    expect(low).toBeLessThan(target - 1);
    expect(y).toBe(target);
  });

  test("with overshoot false it stops on its target instead", () => {
    const { low, target, y } = fast(false);
    expect(low).toBe(target);
    expect(y).toBe(target);
  });
});

describe("tween tails", () => {
  test("a tween ends as soon as what is left moves less than a quarter pixel", async () => {
    const { r, at, tickers } = fakeRenderer();
    const a = createAnimator(r);
    const n = new Node({ x: 0, w: 100, h: 100 });
    const anim = a.tween(n, { x: 100 }, { duration: 100, easing: easings.easeOut });
    at(1000);
    at(1080); // 100 * 0.2^3 = 0.8 px left: goes on
    expect(n.x).toBeCloseTo(99.2, 5);
    expect(a.running).toBe(1);
    at(1090); // 0.1 px left: ends at the target
    expect(n.x).toBe(100);
    expect(a.running).toBe(0);
    expect(tickers).toHaveLength(0);
    await anim.finished;
  });

  test("scale counts in pixels of the node's size", () => {
    const { r, at } = fakeRenderer();
    const a = createAnimator(r);
    const n = new Node({ w: 400, h: 100 });
    a.tween(n, { scale: 1.1 }, { duration: 100, easing: easings.easeOut });
    at(1000);
    at(1090); // 0.1 * 0.001 * 400 = 0.04 px left
    expect(n.scale).toBe(1.1);
    expect(a.running).toBe(0);
  });
});

describe("virtual list", () => {
  const make = (count = 100) => {
    const parent = new Node({ w: 1000, h: 300 });
    const made: number[] = [];
    const gone: number[] = [];
    const list = createVirtualList({
      parent,
      count,
      itemSize: 100,
      gap: 0,
      margin: 1,
      create: (i) => {
        made.push(i);
        return new Node({ w: 100, h: 100 });
      },
      destroy: (i) => void gone.push(i),
    });
    return { parent, list, made, gone };
  };

  test("only the visible items and the margin exist", () => {
    const { list } = make();
    expect(list.range()).toEqual([0, 11]);
    expect(list.content.children).toHaveLength(12);
    expect(list.item(5)!.x).toBe(500);
  });

  test("scrolling by focus creates the items on the way and drops the ones left behind", () => {
    const { list, gone } = make();
    list.scrollTo(30, false);
    expect(list.content.x).toBe(-3000);
    expect(list.range()).toEqual([29, 41]);
    expect(list.content.children).toHaveLength(13);
    expect(gone).toContain(0);
  });

  test("preload: the made items and the ones beyond are preloaded, and cancelled when they leave the range", () => {
    const parent = new Node({ w: 1000, h: 300 });
    const live = new Set<number>();
    const list = createVirtualList({
      parent,
      count: 100,
      itemSize: 100,
      margin: 1,
      preload: 3,
      create: () => new Node({ w: 100, h: 100 }),
      preloadItem: (i) => {
        live.add(i);
        return () => live.delete(i);
      },
    });
    const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    expect(list.range()).toEqual([0, 11]);
    expect([...live].sort((a, b) => a - b)).toEqual(range(0, 14));
    list.scrollTo(1, false);
    expect(list.range()).toEqual([0, 12]);
    expect([...live].sort((a, b) => a - b)).toEqual(range(0, 15));
    list.scrollTo(30, false);
    expect(list.range()).toEqual([29, 41]);
    expect([...live].sort((a, b) => a - b)).toEqual(range(26, 44));
    list.destroy();
    expect(live.size).toBe(0);
  });

  test("the end clamps the scroll", () => {
    const { list } = make(15);
    list.scrollTo(14, false);
    expect(list.scroll()).toBe(500);
    expect(list.range()).toEqual([4, 14]);
  });

  test("animated: the items of the whole path exist during the scroll, then only the target's", async () => {
    const { r, at } = fakeRenderer();
    const animator = createAnimator(r);
    const parent = new Node({ w: 1000, h: 300 });
    const list = createVirtualList({
      parent,
      count: 100,
      itemSize: 100,
      margin: 0,
      animator,
      create: () => new Node({ w: 100 }),
      duration: 100,
    });
    list.scrollTo(20);
    expect(list.range()).toEqual([0, 30]);
    at(0);
    at(50);
    expect(list.content.x).toBeLessThan(0);
    expect(list.content.x).toBeGreaterThan(-2000);
    at(100);
    await new Promise((r) => setTimeout(r, 0));
    expect(list.content.x).toBe(-2000);
    expect(list.range()).toEqual([20, 30]);
  });
});
