import { describe, expect, test } from "vitest";
import { isSensitive, maskText } from "../src/mask";
import { formatArgs, toPlain } from "../src/serialize";

describe("maskText", () => {
  test.each([
    // Query values: by name, and random-looking ones under any name.
    ["https://a.test/x?token=abc&page=2", "https://a.test/x?token=[masked]&page=2"],
    ["https://a.test/#access_token=abc&x=1", "https://a.test/#access_token=[masked]&x=1"],
    ["https://a.test/cb?code=4xY&next=%2Fhome", "https://a.test/cb?code=[masked]&next=%2Fhome"],
    ["https://a.test/x?api%5Fkey=abc", "https://a.test/x?api%5Fkey=[masked]"],
    ["https://a.test/x?q=a1b2c3d4e5f6a1b2c3d4e5f6", "https://a.test/x?q=[masked]"],
    ["https://an:hunter2@a.test/x", "https://[masked]@a.test/x"],
    // Named values in a text, JSON, and JSON inside JSON.
    ["password: hunter2", "password: [masked]"],
    ["login userPassword=hunter2, id=4", "login userPassword=[masked], id=4"],
    ['{"token":"abc def","id":4}', '{"token":"[masked]","id":4}'],
    ['{"a":{"password":"x"},"b":1}', '{"a":{"password":"[masked]"},"b":1}'],
    ['{\\"secret\\":\\"abc\\"}', '{\\"secret\\":\\"[masked]\\"}'],
    // Headers.
    ["Authorization: Bearer abc.def-ghi", "Authorization: [masked]"],
    ["sent Bearer abcdefghij", "sent Bearer [masked]"],
    ["Cookie: a=1; sid=2", "Cookie: [masked]"],
    ["got eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc_def here", "got [masked] here"],
  ])("masks %s", (text, masked) => expect(maskText(text)).toBe(masked));

  test.each([
    // A missing secret is often the bug: that it was missing stays.
    "token: undefined",
    "password=",
    "Unexpected token: }",
    "Unexpected token < in JSON at position 0",
    "code: 404, key: ArrowLeft",
    "author: An",
    "TokenExpiredError: jwt expired",
    "at loadUser (https://a.test/assets/index-Bx91.js:12:5)",
    "https://a.test/items?page=2&sort=price",
    "https://a.test/?back=http%3A%2F%2Flocalhost%3A4488%2Fa&slug=2026-the-best-movies-of-the-year",
  ])("keeps %s", (text) => expect(maskText(text)).toBe(text));

  test("masks names the app adds", () => {
    expect(maskText("phone: 0901234567", /^phone$/)).toBe("phone: [masked]");
    expect(isSensitive("phone")).toBe(false);
  });

  test("a long text without a name takes no long time", () => {
    const start = performance.now();
    maskText("a".repeat(200000) + " " + "x-".repeat(50000));
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("toPlain", () => {
  test("masks sensitive names, and names what it does not follow", () => {
    const value: Record<string, unknown> = {
      password: "x",
      token: null,
      nested: { apiKey: "y", n: 1 },
      fn: function go() {},
      map: new Map([["k", 1]]),
      set: new Set([1]),
      big: 10n,
      nan: NaN,
    };
    value.self = value;
    Object.defineProperty(value, "lazy", {
      enumerable: true,
      get() {
        throw new Error("must not run");
      },
    });
    expect(toPlain(value, 1000)).toEqual({
      password: "[masked]",
      token: null,
      nested: { apiKey: "[masked]", n: 1 },
      fn: "[function go]",
      map: { k: 1 },
      set: [1],
      big: "10",
      nan: "NaN",
      self: "[circular]",
      lazy: "[getter]",
    });
  });

  test("stops at its size", () => {
    const list = Array.from({ length: 5000 }, (_, i) => ({ title: "x".repeat(100), i }));
    expect(JSON.stringify(toPlain(list, 1000)).length).toBeLessThan(2500);
  });
});

test("formatArgs applies the format of the first argument and shows an error with its cause", () => {
  expect(formatArgs(["%cHi %s, %d of %o", "color:red", "An", 2, { a: 1 }, "end"])).toBe('Hi An, 2 of {"a":1} end');
  expect(formatArgs(["100%", 1])).toBe("100% 1");
  const text = formatArgs(["failed", new Error("outer", { cause: new TypeError("inner") })]);
  expect(text).toMatch(/^failed Error: outer\n[\s\S]*Caused by: TypeError: inner/);
});
