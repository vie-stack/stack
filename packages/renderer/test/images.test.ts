import { describe, expect, test } from "vitest";
import { deflateSync } from "node:zlib";
import { keepFiles, opaqueFile } from "../src/images";

// A PNG of one pixel of a color type, with the chunks given between IHDR and IDAT.
function png(colorType: number, extra: [string, number[]][] = []): Uint8Array {
  const chunk = (type: string, data: number[]) => {
    const len = [24, 16, 8, 0].map((s) => (data.length >>> s) & 255);
    return [...len, ...Buffer.from(type), ...data, 0, 0, 0, 0];
  };
  return new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...chunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, colorType, 0, 0, 0]),
    ...extra.flatMap(([t, d]) => chunk(t, d)),
    ...chunk("IDAT", [...deflateSync(Buffer.from([0, 1, 2, 3, 4]))]),
  ]);
}

describe("opaqueFile", () => {
  test("a JPEG and a PNG without alpha are opaque", () => {
    expect(opaqueFile(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(opaqueFile(png(2))).toBe(true);
    expect(opaqueFile(png(0))).toBe(true);
    expect(opaqueFile(png(2, [["sRGB", [0]]]))).toBe(true);
  });

  test("a PNG with alpha or tRNS, and other files, are not", () => {
    expect(opaqueFile(png(6))).toBe(false);
    expect(opaqueFile(png(4))).toBe(false);
    expect(opaqueFile(png(3, [["tRNS", [0]]]))).toBe(false);
    expect(opaqueFile(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBe(false);
    expect(opaqueFile(new Uint8Array(0))).toBe(false);
  });
});

describe("keepFiles", () => {
  // A loader of files of `n` bytes (the number after the last "-" of the URL), counting its loads.
  const loader = (fail: string[] = []) => {
    const loads: string[] = [];
    const load = (url: string) => {
      loads.push(url);
      return fail.indexOf(url) >= 0
        ? Promise.reject(new Error("network error"))
        : Promise.resolve(new ArrayBuffer(Number(url.split("-").pop())));
    };
    return { loads, load };
  };

  test("a file asked for again, or while it is on its way, is loaded once", async () => {
    const { loads, load } = loader();
    const get = keepFiles(load, 1000);
    const [a, b] = await Promise.all([get("a-100"), get("a-100")]);
    expect(a).toBe(b);
    expect(await get("a-100")).toBe(a);
    expect(loads).toEqual(["a-100"]);
  });

  test("past its bytes the least recently asked for goes first", async () => {
    const { loads, load } = loader();
    const get = keepFiles(load, 300);
    await get("a-100");
    await get("b-100");
    await get("c-100");
    // a is asked for again: b is now the oldest.
    await get("a-100");
    await get("d-100");
    expect(loads).toEqual(["a-100", "b-100", "c-100", "d-100"]);
    await get("a-100");
    await get("c-100");
    await get("d-100");
    expect(loads).toHaveLength(4);
    await get("b-100");
    expect(loads).toEqual(["a-100", "b-100", "c-100", "d-100", "b-100"]);
  });

  test("a failed load is tried again; a file larger than the bytes, and every file with 0, is not kept", async () => {
    const { loads, load } = loader(["x-10"]);
    const get = keepFiles(load, 100);
    await expect(get("x-10")).rejects.toThrow();
    await expect(get("x-10")).rejects.toThrow();
    await get("big-500");
    await get("big-500");
    const none = keepFiles(load, 0);
    await none("a-10");
    await none("a-10");
    expect(loads).toEqual(["x-10", "x-10", "big-500", "big-500", "a-10", "a-10"]);
  });
});
