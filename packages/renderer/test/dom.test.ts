// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vitest";
import { DOM_CSS, createDomRenderer, type DomRenderer } from "@js-stack/renderer/dom";
import { createBackdrop, type BackdropFallback } from "@js-stack/renderer/backdrop";
import { resize } from "@js-stack/renderer/resize";
import type { Node } from "../src/node";

// Half the font size a character, as the other text tests measure: no canvas needed.
const measure = (text: string, font: string) =>
  text.length * (parseFloat(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? "24") / 2);

const made: DomRenderer[] = [];
afterEach(() => {
  for (const r of made.splice(0)) r.destroy();
  vi.restoreAllMocks();
});

// A renderer whose frames run only when the test flushes.
function dom(options: Parameters<typeof createDomRenderer>[0] = {}) {
  const renderer = createDomRenderer({ width: 800, height: 480, measure, schedule: () => {}, ...options });
  made.push(renderer);
  return renderer;
}

// The browser writes a color back with spaces after its commas.
const rgba = (value: string) => value.replace(/\s+/g, "");

const translate = (el: HTMLElement) => {
  const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(el.style.transform);
  return m ? [Number(m[1]), Number(m[2])] : [0, 0];
};

describe("dom renderer", () => {
  test("each node is an element in its parent's, placed and sized as the node", () => {
    const r = dom();
    const row = r.createNode({ x: 10, y: 20, w: 400, h: 100, layout: "row", gap: 8 });
    const a = r.createNode({ w: 100, h: 100, color: 0xff0000ff, radius: 12 });
    const b = r.createNode({ w: 50, h: 100, color: 0x00ff0080 });
    row.insert(a);
    row.insert(b);
    r.root.insert(row);
    r.flush();
    const rowEl = r.elementOf(row)!;
    const aEl = r.elementOf(a)!;
    const bEl = r.elementOf(b)!;
    expect(aEl.parentElement).toBe(rowEl);
    expect(Array.from(rowEl.children)).toEqual([aEl, bEl]);
    expect(translate(rowEl)).toEqual([10, 20]);
    expect(translate(bEl)).toEqual([108, 0]);
    expect(bEl.style.width).toBe("50px");
    expect(aEl.style.borderRadius).toBe("12px");
    expect(rgba(aEl.style.background)).toContain("rgba(255,0,0,1)");
    expect(rgba(bEl.style.background)).toContain("rgba(0,255,0,0.50");
    expect(r.canvas.tagName).toBe("DIV");
  });

  test("only the nodes that changed are written again", () => {
    const r = dom();
    const nodes = Array.from({ length: 10 }, (_, i) => r.createNode({ x: i * 20, w: 10, h: 10, color: 0xffffffff }));
    for (const n of nodes) r.root.insert(n);
    r.flush();
    expect(r.stats.written).toBeGreaterThanOrEqual(10);
    nodes[3]!.x = 500;
    r.flush();
    expect(r.stats.written).toBe(1);
    expect(translate(r.elementOf(nodes[3]!)!)).toEqual([500, 0]);
    r.flush();
    expect(r.stats.written).toBe(0);
  });

  test("a text node's lines are spans in its element, in its color", () => {
    const r = dom();
    const t = r.createNode({ text: "One two three", fontSize: 20, w: 80, maxLines: 2, color: 0x112233ff });
    r.root.insert(t);
    r.flush();
    const el = r.elementOf(t)!;
    const spans = Array.from(el.querySelectorAll("span")).map((s) => s.textContent);
    expect(spans).toEqual(t.textLayout!.lines.map((l) => l.text));
    expect(spans.length).toBe(2);
    expect(rgba(el.style.color)).toContain("rgba(17,34,51,1)");
  });

  test("a picture shows once loaded and tells its load once", async () => {
    const r = dom();
    const loads: Node[] = [];
    const n = r.createNode({ w: 200, h: 100, src: "poster.png", onLoad: (node) => loads.push(node) });
    r.root.insert(n);
    r.flush();
    const img = r.elementOf(n)!.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("poster.png");
    expect(img.style.visibility).toBe("hidden");
    img.onload!(new Event("load"));
    img.onload!(new Event("load"));
    await Promise.resolve();
    await Promise.resolve();
    expect(img.style.visibility).toBe("");
    expect(loads).toEqual([n]);
  });

  test("a node taken out and put back is one element moved, with its subtree", () => {
    const r = dom();
    const a = r.createNode({ w: 100, h: 100 });
    const b = r.createNode({ x: 200, w: 100, h: 100 });
    const card = r.createNode({ w: 50, h: 50 });
    card.insert(r.createNode({ w: 10, h: 10 }));
    a.insert(card);
    r.root.insert(a);
    r.root.insert(b);
    r.flush();
    const el = r.elementOf(card)!;
    const inner = el.firstElementChild;
    a.remove(card);
    b.insert(card);
    r.flush();
    expect(r.elementOf(card)).toBe(el);
    expect(el.parentElement).toBe(r.elementOf(b));
    expect(el.firstElementChild).toBe(inner);
  });

  test("onLayout is told after the frame when the box changes", () => {
    const r = dom();
    const boxes: { x: number; w: number }[] = [];
    const n = r.createNode({ w: 100, h: 10, onLayout: (_, box) => boxes.push({ x: box.x, w: box.w }) });
    r.root.insert(n);
    r.flush();
    n.w = 120;
    r.flush();
    r.flush();
    expect(boxes).toEqual([
      { x: 0, w: 100 },
      { x: 0, w: 120 },
    ]);
  });

  test("its CSS is put in the head once, with no @layer (Chrome 53 reads it)", () => {
    dom();
    dom();
    const styles = Array.from(document.head.querySelectorAll("style")).filter((s) => s.textContent === DOM_CSS);
    expect(styles.length).toBe(1);
    expect(DOM_CSS).not.toContain("@layer");
    expect(DOM_CSS).toContain("position:absolute");
    // Every element carries the compiled class names, never a StyleX call at run time.
    const r = dom();
    expect(r.canvas.className).toMatch(/^jsr/);
  });

  test("resize gives the stage its new size", () => {
    const r = dom();
    resize(r, 1280, 720);
    r.flush();
    expect(r.width).toBe(1280);
    expect(r.root.w).toBe(1280);
    const stage = r.canvas.firstElementChild as HTMLElement;
    expect(stage.style.width).toBe("1280px");
  });

  test("a backdrop is backdrop-filter where the browser has it, and follows a new blur", () => {
    vi.stubGlobal("CSS", { supports: (prop: string) => prop === "backdrop-filter" });
    const r = dom();
    const panel = r.createNode({ w: 300, h: 300, color: 0xff00ffff });
    const backdrop = createBackdrop({ blur: 12, tint: "#00000080" });
    panel.texture = backdrop;
    r.root.insert(panel);
    r.flush();
    const style = r.elementOf(panel)!.style as unknown as Record<string, string>;
    expect(style.backdropFilter).toBe("blur(12px)");
    expect(rgba(style.background!)).toContain("rgba(0,0,0,0.50");
    backdrop.blur = 20;
    r.flush();
    expect(style.backdropFilter).toBe("blur(20px)");
    vi.unstubAllGlobals();
  });

  test("a backdrop falls back to the node's fill where the browser has no backdrop-filter", () => {
    vi.stubGlobal("CSS", { supports: () => false });
    const fallbacks: BackdropFallback[] = [];
    const r = dom();
    const panel = r.createNode({ w: 300, h: 300, color: 0xff00ffff });
    panel.texture = createBackdrop({ onFallback: (reason) => fallbacks.push(reason) });
    r.root.insert(panel);
    r.flush();
    r.flush();
    expect(fallbacks).toEqual(["unsupported"]);
    expect(rgba(r.elementOf(panel)!.style.background)).toContain("rgba(255,0,255,1)");
    vi.unstubAllGlobals();
  });
});
