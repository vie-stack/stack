import { describe, expect, test } from "vitest";
import { createFocusEngine, type FocusNode } from "@vie-stack/focus";
import { Node, type Renderer } from "@js-stack/renderer";
import { createAnimator, easings } from "@js-stack/renderer/animation";
import { createVirtualList, type VirtualListOptions } from "@js-stack/renderer/virtual";

// A grid of 1000 posters, 6 per line, in a 1080 high viewport: lines of 300 + 20.
const grid = (more: Partial<VirtualListOptions> = {}) => {
  const parent = new Node({ w: 1920, h: 1080 });
  let created = 0;
  const list = createVirtualList({
    parent,
    count: 1000,
    direction: "column",
    lanes: 6,
    laneSize: 200,
    laneGap: 40,
    itemSize: 300,
    gap: 20,
    margin: 1,
    create: () => {
      created++;
      return new Node({ w: 200, h: 300 });
    },
    ...more,
  });
  return { parent, list, created: () => created };
};

describe("virtual grid", () => {
  test("only the visible lines and the margin exist, placed by line and lane", () => {
    const { list } = grid();
    // Lines 0-3 show (0 to 1080), plus one line of margin: 5 lines of 6.
    expect(list.range()).toEqual([0, 29]);
    expect(list.content.children).toHaveLength(30);
    expect([list.item(7)!.x, list.item(7)!.y]).toEqual([240, 320]);
  });

  test("scrolling to an item scrolls to its line and keeps the item count bounded", () => {
    const { list } = grid();
    list.scrollTo(600, false);
    expect(list.content.y).toBe(-100 * 320);
    // Lines 100-103 show, and one more on each side.
    expect(list.range()).toEqual([594, 629]);
    expect(list.content.children).toHaveLength(36);
    // The last line is short (1000 = 166 * 6 + 4): the end clamps.
    list.scrollTo(999, false);
    expect(list.range()[1]).toBe(999);
    expect(-list.content.y).toBe(167 * 320 - 20 - 1080);
  });

  test("neighbor: along by a line, across by a lane, a short last line", () => {
    const { list } = grid();
    expect(list.neighbor(7, "down")).toBe(13);
    expect(list.neighbor(7, "up")).toBe(1);
    expect(list.neighbor(1, "up")).toBe(-1);
    expect(list.neighbor(7, "left")).toBe(6);
    expect(list.neighbor(6, "left")).toBe(-1);
    expect(list.neighbor(11, "right")).toBe(-1);
    // Line 165 (990-995) to the short last line (996-999): item 995 goes to 999.
    expect(list.neighbor(995, "down")).toBe(999);
    expect(list.neighbor(999, "down")).toBe(-1);
    expect(list.neighbor(999, "right")).toBe(-1);
  });

  test("reuse: a node that leaves shows the item that comes, and no new node is made", () => {
    const shown = new Map<Node, number>();
    const events: string[] = [];
    const { list, created } = grid({
      reuse: (node, i) => void shown.set(node, i),
      mounted: (i) => void events.push(`+${i}`),
      destroy: (i) => void events.push(`-${i}`),
    });
    list.scrollTo(6, false); // one line down: line 5 comes, line 0 is still in the margin
    const before = created();
    const nodes = new Set(list.content.children);
    events.length = 0;
    list.scrollTo(12, false); // one more: line 0 leaves, line 6 comes
    expect(created()).toBe(before);
    expect(new Set(list.content.children)).toEqual(nodes);
    expect(list.range()).toEqual([6, 41]);
    expect(shown.get(list.item(36)!)).toBe(36);
    expect(list.item(36)!.y).toBe(6 * 320);
    // Each item that left was destroyed before its node was handed to the one that came.
    expect(events.filter((e) => e[0] === "-")).toHaveLength(6);
    expect(events.indexOf("-0")).toBeLessThan(events.indexOf("+36"));
  });

  test("D-pad focus through a 1000-item grid with the focus engine: the next item always exists", () => {
    const engine = createFocusEngine();
    const group = engine.add({ group: { topology: "grid", columns: 6 } });
    const focus = new Map<number, FocusNode>();
    let peak = 0;
    const holder: { list?: ReturnType<typeof createVirtualList> } = {};
    const { list } = grid({
      mounted(i) {
        focus.set(
          i,
          engine.add({
            parent: group,
            order: i,
            data: i,
            onFocusChange: (on) => on && holder.list && holder.list.scrollTo(i, false),
          }),
        );
      },
      destroy(i) {
        engine.remove(focus.get(i)!);
        focus.delete(i);
      },
    });
    holder.list = list;
    engine.focus(focus.get(3)!);
    // Down to the end, then right along the last line, then back up to the top.
    let moves = 0;
    while (engine.move("down").rule === "grid") {
      moves++;
      peak = Math.max(peak, list.content.children.length);
    }
    expect(moves).toBe(166);
    expect(engine.focused()!.data).toBe(999);
    while (engine.move("up").rule === "grid") peak = Math.max(peak, list.content.children.length);
    expect(engine.focused()!.data).toBe(3);
    expect(list.scroll()).toBe(0);
    // Never more than the visible lines and the margins: at most 6 lines of 6.
    expect(peak).toBeLessThanOrEqual(36);
  });

  test("an animated scroll makes the lines on the way and drops them at the end", async () => {
    const tickers: ((t: number) => boolean)[] = [];
    const r = { addTicker: (t: (n: number) => boolean) => (tickers.push(t), () => {}) } as unknown as Renderer;
    const at = (t: number) => {
      for (let i = 0; i < tickers.length; i++) if (!tickers[i]!(t)) tickers.splice(i--, 1);
    };
    const { list } = grid({ animator: createAnimator(r), duration: 100, easing: easings.linear });
    list.scrollTo(60);
    // Lines 0 to 13 plus the margin exist while it moves.
    expect(list.range()).toEqual([0, 6 * 15 - 1]);
    at(1000);
    at(1100);
    await new Promise((r) => setTimeout(r, 0));
    expect(list.content.y).toBe(-10 * 320);
    expect(list.range()).toEqual([54, 6 * 15 - 1]);
  });

  test("animated steps line by line reuse the nodes of the lines that left", async () => {
    const tickers: ((t: number) => boolean)[] = [];
    const r = { addTicker: (t: (n: number) => boolean) => (tickers.push(t), () => {}) } as unknown as Renderer;
    let t = 1000;
    const { list, created } = grid({
      animator: createAnimator(r),
      duration: 100,
      reuse: () => {},
    });
    const step = async (index: number) => {
      list.scrollTo(index);
      for (let k = 0; k < 2; k++)
        for (let i = 0; i < tickers.length; i++) if (!tickers[i]!((t += 100))) tickers.splice(i--, 1);
      await new Promise((r) => setTimeout(r, 0));
    };
    for (let line = 1; line <= 4; line++) await step(line * 6);
    const before = created();
    for (let line = 5; line <= 40; line++) await step(line * 6);
    expect(created()).toBe(before);
    expect(list.range()).toEqual([39 * 6, 45 * 6 - 1]);
    // The pool holds at most the margins and a line: the content stays bounded.
    expect(list.content.children.length).toBeLessThanOrEqual(36 + 18);
  });
});

describe("virtual list without item sizes", () => {
  // Cards of different widths: each one's width is known once it is made.
  const widths = (i: number) => (i % 3 === 0 ? 400 : 200);
  const rail = (count = 100) => {
    const parent = new Node({ w: 1000, h: 300 });
    const list = createVirtualList({
      parent,
      count,
      gap: 10,
      margin: 1,
      estimatedSize: 300,
      create: (i) => new Node({ w: widths(i), h: 300 }),
    });
    return { list };
  };

  test("measures the made items and places them by their sizes", () => {
    const { list } = rail();
    const [a, b] = list.range();
    expect(a).toBe(0);
    let x = 0;
    for (let i = a; i <= b; i++) {
      expect(list.item(i)!.x).toBe(x);
      x += widths(i) + 10;
    }
    // Made until the screen and one more are covered.
    expect(list.item(b)!.x).toBeGreaterThanOrEqual(1000);
  });

  test("items laid out by their own row are measured after their layout", () => {
    const parent = new Node({ w: 1000, h: 300 });
    const list = createVirtualList({
      parent,
      count: 10,
      margin: 0,
      create: (i) => {
        const card = new Node({ layout: "row", gap: 10 });
        for (let k = 0; k <= i % 2; k++) card.insert(new Node({ w: 150, h: 100 }));
        return card;
      },
    });
    expect([list.item(0)!.x, list.item(1)!.x, list.item(2)!.x]).toEqual([0, 150, 460]);
  });

  test("scrollTo an item far away lands it at the start, whatever the estimates said", () => {
    const { list } = rail();
    list.scrollTo(60, false);
    const item = list.item(60)!;
    expect(item.x + list.content.x).toBe(0);
    list.scrollTo(30, false);
    expect(list.item(30)!.x + list.content.x).toBe(0);
  });

  test("the item on the screen stays put when items before it are measured", () => {
    const { list } = rail();
    list.scrollTo(60, false);
    // Back by one: item 59 is measured (its estimate was 300); 60 does not move on the screen.
    const at = list.item(60)!.x + list.content.x;
    list.scrollTo(59, false);
    expect(list.item(59)!.x + list.content.x).toBe(0);
    expect(list.item(60)!.x + list.content.x).toBe(at + widths(59) + 10);
  });

  test("remeasure: an item that grew moves the ones after it", () => {
    const { list } = rail(10);
    list.item(0)!.w = 600;
    list.remeasure();
    expect(list.item(1)!.x).toBe(610);
  });
});

describe("virtual list with a size function", () => {
  test("places items by the sizes it gives", () => {
    const parent = new Node({ w: 1000, h: 300 });
    const list = createVirtualList({
      parent,
      count: 1000,
      margin: 0,
      itemSize: (i) => (i % 2 ? 100 : 300),
      create: () => new Node({ w: 10, h: 10 }),
    });
    expect([list.item(1)!.x, list.item(2)!.x, list.item(3)!.x]).toEqual([300, 400, 700]);
    list.scrollTo(501, false);
    expect(list.content.x).toBe(-(250 * 400 + 300));
  });
});
