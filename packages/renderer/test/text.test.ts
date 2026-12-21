import { afterEach, describe, expect, test, vi } from "vitest";
import { CanvasText } from "../src/text";

// A Canvas2D context that records what is drawn; `ascent` is what its measureText reports as the
// top of `H` (undefined: a browser before Chrome 77, which has no actualBoundingBoxAscent).
let stubbed = { width: 0, height: 0 };

function stubCanvas(ascent: number | undefined, measured: string[] = [], descent?: number) {
  const drawn: { text: string; x: number; y: number; baseline: string }[] = [];
  const ctx = {
    font: "",
    fillStyle: "",
    textBaseline: "alphabetic",
    measureText: (text: string) => (
      measured.push(text),
      {
        width: text.length * 10,
        actualBoundingBoxAscent: ascent,
        actualBoundingBoxDescent: descent,
      }
    ),
    clearRect() {},
    fillText(text: string, x: number, y: number) {
      drawn.push({ text, x, y, baseline: ctx.textBaseline });
    },
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  vi.stubGlobal("document", { createElement: () => canvas });
  stubbed = canvas;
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

  test("ink above or below the line box makes the canvas taller and moves the baseline down", () => {
    // Stacked marks (Ấ) 74 canvas pixels above the baseline, which is 61 from the line's top; 20
    // below it, 1 past the line's 80.
    const drawn = stubCanvas(74, [], 20);
    const r = new CanvasText().raster("Ấn", "normal 30px Roboto", 30, 40, 30.5, 2);
    expect(r.top).toBe(14);
    expect(r.h).toBe(14 + 80 + 2);
    expect(stubbed.height).toBe(96);
    expect(drawn).toEqual([{ text: "Ấn", x: 1, y: 75, baseline: "alphabetic" }]);
  });

  test("without ink measures, a line of ASCII keeps its box and any other line gets room", () => {
    stubCanvas(undefined);
    const text = new CanvasText();
    expect(text.raster("Play", "normal 30px Roboto", 30, 40, 30.5, 2)).toMatchObject({ top: 0, h: 80 });
    // 1.15 x 60 = 69 above a baseline at 61, 0.35 x 60 = 21 below it.
    expect(text.raster("Biển", "normal 30px Roboto", 30, 40, 30.5, 2)).toMatchObject({ top: 9, h: 9 + 80 + 3 });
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
