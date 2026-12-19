import { afterEach, describe, expect, test, vi } from "vitest";
import type { RendererOptions } from "@js-stack/renderer";
import { subpixel } from "@js-stack/renderer/subpixel";
import { fakeRenderer } from "./fake-gl";

// The pixels are checked in Chrome by scripts/subpixel-check.mjs; here, what the CPU hands to the GPU.

afterEach(() => vi.unstubAllGlobals());

// A canvas whose text is 10.25 px wide per character.
const fakeText = () => {
  const ctx = {
    font: "",
    clearRect() {},
    fillText() {},
    measureText: (text: string) => ({ width: text.length * 10.25, actualBoundingBoxAscent: 14 }),
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  vi.stubGlobal("document", { createElement: () => canvas });
};

const fake = (options: RendererOptions = {}) => {
  fakeText();
  return fakeRenderer({ subpixel, ...options });
};

// The steps of `n` moves of 0.3 px of a node, from the quad's left and top edge.
const steps = (r: ReturnType<typeof fakeRenderer>, move: (at: number) => void) => {
  const at: number[][] = [];
  for (let f = 0; f < 12; f++) {
    move(10 + 0.3 * f);
    r.renderer.flush();
    const q = r.drawn()[0]!;
    at.push([q.x0, q.y0]);
  }
  return at.slice(1).flatMap((p, i) => [p[0]! - at[i]![0]!, p[1]! - at[i]![1]!]);
};

describe("exact places", () => {
  test("an empty stage is drawn", () => {
    const r = fake();
    r.renderer.flush();
    expect(r.renderer.stats.frames).toBe(1);
    expect(r.drawn()).toEqual([]);
  });

  test.each([
    ["a box", { w: 40, h: 40, color: 0xffffffff }],
    ["a text", { text: "abc", fontSize: 20 }],
  ])("%s moves by even steps", (_name, props) => {
    const r = fake();
    const n = r.renderer.createNode(props);
    r.renderer.root.insert(n);
    for (const s of steps(r, (v) => n.set({ x: v, y: v }))) expect(s).toBeCloseTo(0.3, 3);
  });

  test("without the option, a text goes on whole pixels and a box has no margin", () => {
    const r = fake({ subpixel: undefined });
    const text = r.renderer.createNode({ text: "abc", fontSize: 20, x: 10.3, y: 10.3 });
    r.renderer.root.insert(text);
    r.renderer.root.insert(r.renderer.createNode({ x: 100, y: 100, w: 40, h: 40, color: 0xffffffff }));
    r.renderer.flush();
    expect(r.drawn().map((q) => [q.x0, q.y0])).toEqual([
      [9, 10],
      [100, 100],
    ]);
    for (const s of steps(r, (v) => text.set({ x: v, y: v }))) expect(Number.isInteger(s)).toBe(true);
  });

  test("a layer that rests between pixels stays there", () => {
    const r = fake();
    const layer = r.renderer.createNode({ layer: true });
    layer.insert(r.renderer.createNode({ w: 40, h: 40, color: 0xffffffff }));
    r.renderer.root.insert(layer);
    r.renderer.flush();
    layer.x = 10.4;
    r.renderer.flush();
    const at = r.offsets()[0];
    expect(at).toBeCloseTo(10.4, 5);
    r.renderer.flush();
    r.renderer.flush();
    expect(r.offsets()[0]).toBe(at);
    expect(r.renderer.stats.idle).toBe(1);
  });

  test("a frame reached by playing has the vertices of one drawn first", () => {
    const scene = () => {
      const r = fake();
      const group = r.renderer.createNode({});
      group.insert(r.renderer.createNode({ w: 33.3, h: 20, color: 0xff0000ff }));
      group.insert(r.renderer.createNode({ x: 33.3, w: 20, h: 20, color: 0x00ff00ff }));
      group.insert(r.renderer.createNode({ y: 30, text: "abc", fontSize: 20 }));
      r.renderer.root.insert(group);
      r.renderer.flush();
      return { ...r, draw: (f: number) => ((group.x = 0.1 * f), r.renderer.flush()) };
    };
    const played = scene();
    for (let f = 0; f <= 200; f++) played.draw(f);
    const sought = scene();
    sought.draw(200);
    expect(played.drawn()).toEqual(sought.drawn());
    expect(Array.from(played.extra())).toEqual(Array.from(sought.extra()));
  });

  test("a clip between pixels has the scissor of every pixel it touches", () => {
    const r = fake();
    const clip = r.renderer.createNode({ x: 10.6, y: 20.2, w: 30, h: 30, clip: true });
    clip.insert(r.renderer.createNode({ w: 100, h: 100, color: 0xffffffff }));
    r.renderer.root.insert(clip);
    r.renderer.flush();
    expect(r.scissors()).toEqual([[10, 20, 31, 31]]);
  });
});

describe("text at rest", () => {
  const left = (r: ReturnType<typeof fakeRenderer>) => {
    r.renderer.flush();
    const q = r.drawn()[0]!;
    return [q.x0, q.y0];
  };

  test.each(["a", "abc", "abcdefg"])("centered or right aligned, %s is on whole pixels", (text) => {
    for (const textAlign of ["center", "right"] as const) {
      const r = fake();
      r.renderer.root.insert(r.renderer.createNode({ text, fontSize: 20, w: 200, textAlign }));
      expect(left(r).every(Number.isInteger)).toBe(true);
    }
  });

  test.each(["a", "abc", "abcdefg"])("in the middle of a row, %s is on whole pixels", (text) => {
    const r = fake();
    const row = r.renderer.createNode({ w: 200, h: 60, layout: "row", justify: "center", align: "center" });
    const node = r.renderer.createNode({ text, fontSize: 20, lineHeight: 25 });
    row.insert(node);
    r.renderer.root.insert(row);
    expect(left(r).every(Number.isInteger)).toBe(true);
    expect([node.w % 2, node.h % 2]).toEqual([0, 0]);
  });

  test("in a box that grows, a centered text moves with it, by even steps", () => {
    const r = fake();
    const n = r.renderer.createNode({ text: "abc", fontSize: 20, w: 200, textAlign: "center" });
    r.renderer.root.insert(n);
    let at = left(r)[0]!;
    for (let w = 200.6; w < 206; w += 0.6) {
      n.w = w;
      const x = left(r)[0]!;
      expect(x - at).toBeCloseTo(0.3, 3);
      at = x;
    }
  });
});

describe("shared edges", () => {
  // The joins of each slot: the spans of its left, right, top and bottom edge, and how opaque the
  // quads over them are.
  const joins = (r: ReturnType<typeof fakeRenderer>, slot: number) =>
    Array.from(r.extra().subarray(slot * 80 + 8, slot * 80 + 20)).map((v) => Math.round(v * 100) / 100);
  const none = Array<number>(12).fill(0);
  const scene = (...boxes: object[]) => {
    const r = fake();
    const nodes = boxes.map((props) => r.renderer.createNode({ w: 20, h: 20, color: 0xffffffff, ...props }));
    for (const n of nodes) r.renderer.root.insert(n);
    r.renderer.flush();
    return { ...r, nodes };
  };

  test("the box drawn first covers the edge it shares with the next", () => {
    const r = scene({ x: 10.3, y: 10 }, { x: 30.3, y: 15 });
    expect(joins(r, 0)).toEqual([0, 0, 5, 20, 0, 0, 0, 0, 0, 0, 1, 0]);
    expect(joins(r, 1)).toEqual(none);
  });

  test("as far as the other one is opaque", () => {
    const r = scene({ x: 10, y: 10.3 }, { x: 10, y: 30.3, alpha: 0.4 });
    expect(joins(r, 0)).toEqual([0, 0, 0, 0, 0, 0, 0, 20, 0, 0, 0, 0.4]);
  });

  test("on whole pixels, apart or rounded, boxes have nothing to share", () => {
    for (const boxes of [
      [{ x: 10 }, { x: 30 }],
      [{ x: 10.3 }, { x: 30.4 }],
      [
        { x: 10.3, radius: 4 },
        { x: 30.3, radius: 4 },
      ],
    ]) {
      const r = scene(...boxes);
      expect(joins(r, 0)).toEqual(none);
      expect(joins(r, 1)).toEqual(none);
    }
  });

  test("a box that leaves is no longer joined", () => {
    const r = scene({ x: 10.3 }, { x: 30.3 });
    expect(joins(r, 0)).not.toEqual(none);
    r.nodes[1]!.x = 50.3;
    r.renderer.flush();
    expect(joins(r, 0)).toEqual(none);
  });

  test("after a lost context, all of it is uploaded again", () => {
    const r = scene({ x: 10.3 }, { x: 30.3 });
    const before = Array.from(r.extra());
    r.gl.loseContext();
    expect(r.extra()).toHaveLength(0);
    r.gl.restoreContext();
    r.renderer.flush();
    expect(Array.from(r.extra()).slice(0, 160)).toEqual(before.slice(0, 160));
  });
});
