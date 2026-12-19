import { describe, expect, test } from "vitest";
import {
  DIRTY_ALPHA,
  DIRTY_CHILD,
  DIRTY_TRANSFORM,
  DIRTY_VISUAL,
  Node,
  layoutText,
  toRgba,
  type NodeOwner,
} from "@js-stack/renderer";

function owner() {
  const log = { frames: 0, display: 0, detached: [] as number[] };
  const o: NodeOwner = {
    requestFrame: () => void log.frames++,
    invalidateDisplay: () => void log.display++,
    attach: () => {},
    detach: (n) => void log.detached.push(n.id),
    measureText: () => undefined,
  };
  return { o, log };
}

describe("dirty flags", () => {
  test("setting a property marks the node and its ancestors, and asks for one frame", () => {
    const { o, log } = owner();
    const root = new Node();
    root.owner = o;
    const a = root.insert(new Node());
    const b = a.insert(new Node());
    for (const n of [root, a, b]) n.flags = 0;
    log.frames = 0;
    b.x = 10;
    expect(b.flags & DIRTY_TRANSFORM).toBeTruthy();
    expect(a.flags & DIRTY_CHILD).toBeTruthy();
    expect(root.flags & DIRTY_CHILD).toBeTruthy();
    b.alpha = 0.5;
    b.color = "#ff0000";
    expect(b.flags & (DIRTY_ALPHA | DIRTY_VISUAL)).toBe(DIRTY_ALPHA | DIRTY_VISUAL);
    expect(log.frames).toBe(3);
  });

  test("setting the same value does nothing", () => {
    const n = new Node({ x: 5, color: 0xff0000ff });
    n.flags = 0;
    n.x = 5;
    n.color = "#ff0000ff";
    expect(n.flags).toBe(0);
  });

  test("tree changes invalidate the draw order; removed subtrees are freed", () => {
    const { o, log } = owner();
    const root = new Node();
    root.owner = o;
    const a = new Node();
    a.insert(new Node());
    root.insert(a);
    expect(a.children[0]!.owner).toBe(o);
    const before = log.display;
    root.remove(a);
    expect(log.display).toBe(before + 1);
    expect(log.detached).toEqual([a.id, a.children[0]!.id]);
    expect(a.owner).toBeUndefined();
  });

  test("insert before a sibling keeps the draw order", () => {
    const p = new Node();
    const a = p.insert(new Node());
    const c = p.insert(new Node());
    const b = p.insert(new Node(), c);
    expect(p.children).toEqual([a, b, c]);
    // Moving a node takes it out of its old parent.
    const q = new Node();
    q.insert(b);
    expect(p.children).toEqual([a, c]);
  });

  test("colors: numbers and #rrggbb[aa]", () => {
    expect(toRgba("#ff8000")).toBe(0xff8000ff);
    expect(toRgba("#ff800080")).toBe(0xff800080);
    expect(toRgba(0x11223344)).toBe(0x11223344);
    expect(toRgba("red")).toBe(0);
  });
});

describe("text layout", () => {
  // 10 pixels per character.
  const measure = (s: string) => s.length * 10;
  const style = {
    fontSize: 20,
    fontFamily: "x",
    fontWeight: "normal",
    lineHeight: 0,
    maxLines: 0,
    maxWidth: 0,
    align: "left" as const,
  };

  test("one line without a width", () => {
    const t = layoutText("hello world", style, measure);
    expect(t.lines.map((l) => l.text)).toEqual(["hello world"]);
    expect([t.width, t.height, t.lineHeight]).toEqual([110, 24, 24]);
  });

  test("a line that fits is measured once, not once per word", () => {
    const seen: string[] = [];
    const counting = (text: string) => (seen.push(text), measure(text));
    layoutText("The Lord of the Rings", style, counting);
    expect(new Set(seen)).toEqual(new Set(["The Lord of the Rings"]));
    seen.length = 0;
    layoutText("aaa bbb\nccc", { ...style, maxWidth: 75 }, counting);
    expect(new Set(seen)).toEqual(new Set(["aaa bbb", "ccc"]));
  });

  test("wraps at spaces and keeps new lines", () => {
    const t = layoutText("aaa bbb ccc\nddd", { ...style, maxWidth: 75 }, measure);
    expect(t.lines.map((l) => l.text)).toEqual(["aaa bbb", "ccc", "ddd"]);
    expect(t.lines.map((l) => l.y)).toEqual([0, 24, 48]);
  });

  test("maxLines ends the last line with an ellipsis that fits", () => {
    const t = layoutText("aaa bbb ccc ddd", { ...style, maxWidth: 75, maxLines: 1 }, measure);
    expect(t.lines.map((l) => l.text)).toEqual(["aaa bb…"]);
    expect(t.lines[0]!.width).toBeLessThanOrEqual(75);
  });

  test("the baseline puts the cap height in the middle of each line", () => {
    const t = layoutText("Play", { ...style, lineHeight: 40 }, measure, () => 14);
    expect([t.baseline, t.capHeight]).toEqual([27, 14]);
    // The capitals run from 13 to 27: 13 above them, 13 below.
    expect(t.baseline - t.capHeight).toBe(40 - t.baseline);
  });

  test("without the font's cap height, caps are 0.7 of the size", () => {
    const t = layoutText("Play", { ...style, lineHeight: 40 }, measure);
    expect(t.capHeight).toBe(14);
    expect(t.baseline).toBe(27);
  });

  test("alignment offsets each line in the width", () => {
    const t = layoutText("ab\nabcd", { ...style, maxWidth: 100, align: "center" }, measure);
    expect(t.lines.map((l) => l.x)).toEqual([40, 30]);
    const r = layoutText("ab", { ...style, maxWidth: 100, align: "right" }, measure);
    expect(r.lines[0]!.x).toBe(80);
  });
});

describe("translate layers", () => {
  test("setting layer marks the node to be moved to its own space", () => {
    const n = new Node();
    n.flags = 0;
    n.layer = true;
    expect(n.layer).toBe(true);
    expect(n.flags & DIRTY_TRANSFORM).toBeTruthy();
  });

  test("screenRect adds the origin of the nearest active layer above the node", () => {
    const page = new Node({ w: 1920, h: 1080 });
    const rail = new Node({ w: 1920, h: 400 });
    const card = new Node({ w: 240, h: 360 });
    page.insert(rail);
    rail.insert(card);
    // As the renderer leaves them: the rail is layer 2, its children placed in its space.
    page.layerIndex = 1;
    page.ox = 0;
    page.oy = -300;
    rail.layerIndex = 2;
    rail.ox = -480;
    rail.oy = 340;
    card.wx = 64 + 264 * 3;
    card.wy = 0;
    card.ws = 1;
    expect(card.screenRect()).toEqual({ x: -480 + 856, y: 340, w: 240, h: 360 });
    // Not a layer any more (or none was free): the next one up counts.
    rail.layerIndex = 0;
    expect(card.screenRect()).toEqual({ x: 856, y: -300, w: 240, h: 360 });
  });
});

describe("draw order", () => {
  test("a focus look that comes and goes (border, shadow, fill) leaves the draw order as it is", () => {
    const { o, log } = owner();
    const root = new Node();
    root.owner = o;
    const card = root.insert(new Node());
    log.display = 0;
    log.frames = 0;
    card.border = { width: 4, color: "#ffffff" };
    card.shadow = { color: "#000000", blur: 24 };
    card.color = "#ffffff";
    card.border = null;
    card.shadow = null;
    card.color = 0;
    expect(log.display).toBe(0);
    expect(log.frames).toBeGreaterThan(0);
    expect(card.flags & DIRTY_VISUAL).toBeTruthy();
  });

  test("an insert asks for a frame (its quads join the order when written); a remove builds the order again", () => {
    const { o, log } = owner();
    const root = new Node();
    root.owner = o;
    log.display = 0;
    log.frames = 0;
    const a = root.insert(new Node());
    expect(log.display).toBe(0);
    expect(log.frames).toBe(1);
    expect(a.flags & DIRTY_VISUAL).toBeTruthy();
    root.remove(a);
    expect(log.display).toBe(1);
  });
});
