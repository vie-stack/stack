import { afterEach, describe, expect, test, vi } from "vitest";
import { CanvasText } from "../src/text";

// A Canvas2D context that records what is drawn; `ascent` is what its measureText reports as the
// top of `H` (undefined: a browser before Chrome 77, which has no actualBoundingBoxAscent).
function stubCanvas(ascent: number | undefined, measured: string[] = []) {
  const drawn: { text: string; x: number; y: number; baseline: string }[] = [];
  const ctx = {
    font: "",
    fillStyle: "",
    textBaseline: "alphabetic",
    measureText: (text: string) => (measured.push(text), { width: text.length * 10, actualBoundingBoxAscent: ascent }),
    clearRect() {},
    fillText(text: string, x: number, y: number) {
      drawn.push({ text, x, y, baseline: ctx.textBaseline });
    },
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  vi.stubGlobal("document", { createElement: () => canvas });
  return drawn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CanvasText", () => {
  test("the cap height is the top of H, once per font", () => {
    const measured: string[] = [];
    stubCanvas(21, measured);
    const text = new CanvasText();
    expect(text.capHeight("normal 30px Roboto", 30)).toBe(21);
    expect(text.capHeight("normal 30px Roboto", 30)).toBe(21);
    expect(measured).toEqual(["H"]);
  });

  test("a browser without actualBoundingBoxAscent takes 0.7 of the size", () => {
    stubCanvas(undefined);
    expect(new CanvasText().capHeight("normal 30px Roboto", 30)).toBe(21);
  });

  test("a line is drawn on its alphabetic baseline, at the canvas's ratio", () => {
    const drawn = stubCanvas(21);
    new CanvasText().raster("Play", "normal 30px Roboto", 30, 40, 30.5, 2);
    expect(drawn).toEqual([{ text: "Play", x: 1, y: 61, baseline: "alphabetic" }]);
  });

  test("a line is measured at the size it is drawn at, then scaled back to the stage", () => {
    // A font whose spacing tightens as it grows (a system font's tracking): 10 per character at
    // 30px, 18 (9 per stage pixel) at 60px.
    const fonts: string[] = [];
    const ctx = {
      font: "",
      measureText: (text: string) => (
        fonts.push(ctx.font),
        { width: text.length * (ctx.font.includes(" 60px ") ? 18 : 10) }
      ),
    };
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
    const text = new CanvasText();
    expect(text.measure("Play", "normal 30px Roboto")).toBe(40);
    text.ratio = 2;
    text.widths.clear();
    expect(text.measure("Play", "normal 30px Roboto")).toBe(36);
    expect(fonts).toEqual(["normal 30px Roboto", "normal 60px Roboto"]);
  });

  test("its canvas is kept in memory (willReadFrequently) only when asked", () => {
    const asked: unknown[] = [];
    const ctx = {
      font: "",
      measureText: (t: string) => ({ width: t.length * 10 }),
      fillText: () => {},
      clearRect: () => {},
    };
    vi.stubGlobal("document", {
      createElement: () => ({ width: 0, height: 0, getContext: (...a: unknown[]) => (asked.push(a), ctx) }),
    });
    new CanvasText().raster("Play", "normal 30px Roboto", 30, 36, 28, 1);
    new CanvasText(true).raster("Play", "normal 30px Roboto", 30, 36, 28, 1);
    expect(asked).toEqual([
      ["2d", undefined],
      ["2d", { willReadFrequently: true }],
    ]);
  });
});
