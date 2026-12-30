import { describe, expect, test } from "vitest";
import { isDebugError } from "@js-stack/debug";
import type { RecordedEvent } from "@js-stack/debug";
import { createReport } from "@js-stack/debug/report";
import { recording } from "./fixtures";

const save = { component: "button", label: "Save", path: "form > button" };
const story: RecordedEvent[] = [
  { t: 0, type: "network", via: "fetch", method: "GET", url: "/api/me", status: 200, duration: 30 },
  { t: 900, type: "pointer", action: "down", pointer: "mouse", x: 1, y: 2, target: save },
  { t: 950, type: "pointer", action: "up", pointer: "mouse", x: 1, y: 2, target: save },
  { t: 1000, type: "pointer", action: "click", pointer: "mouse", x: 1, y: 2, target: save },
  { t: 1500, type: "typing", count: 4, deleted: 1, target: { component: "input", label: "Email", typing: "field" } },
  { t: 2000, type: "key", key: "ArrowRight" },
  { t: 2100, type: "key", key: "ArrowRight" },
  { t: 2200, type: "key", key: "keyCode 461", action: "back" },
  { t: 2500, type: "navigation", action: "push", from: "/a", to: "/b" },
  { t: 2600, type: "network", via: "fetch", method: "GET", url: "/api/x", status: 500, duration: 20 },
  { t: 2700, type: "console", level: "warn", text: "falling back" },
  { t: 2900, type: "key", key: "Enter", target: save },
  { t: 2901, type: "pointer", action: "click", by: "key", target: save },
  {
    t: 3000,
    type: "error",
    kind: "error",
    message: "TypeError: x is undefined",
    stack: "TypeError: x is undefined\n    at lib (http://a/node_modules/l.js:1:1)\n    at pay (http://a/pay.js:10:5)",
  },
  { t: 4000, type: "bug", note: "The total is `wrong`" },
  { t: 4000, type: "state", reason: "bug", state: { app: { cart: [1, 2] } } },
];

describe("createReport", () => {
  const report = createReport(
    recording(story, {
      app: { name: "Shop", version: "2.1.0", commit: "abc" },
      dropped: 7,
      screenshot: { t: 4000, file: "screenshot.png" },
      environment: { url: "https://shop.test/", userAgent: "UA", viewport: { width: 1920, height: 1080 } },
    }),
  );

  test("opens with what a person says, the first error, its own frame and the action before it", () => {
    expect(report).toContain("# Bug report: Shop 2.1.0");
    expect(report).toContain("- **What the person says** (0:04.000): The total is \\`wrong\\`");
    expect(report).toContain(
      "**First uncaught error** (0:03.000): TypeError: x is undefined, at `pay (http://a/pay.js:10:5)`",
    );
    expect(report).toMatch(/\*\*Right before it\*\*: pointer click by key on button "Save", 99 ms earlier/);
  });

  test("lists the steps in plain words, without the click a key makes", () => {
    const steps = report.split("## Steps to reproduce")[1]!.split("\n## ")[0]!;
    expect(steps).toContain("Start at `https://shop.test/`.");
    expect(steps.match(/^\d+\. .*$/gm)).toEqual([
      '1. `0:01.000` Click button "Save".',
      '2. `0:01.500` Type 4 characters and delete once in input "Email".',
      "3. `0:02.000` Press ArrowRight. (2 times)",
      "4. `0:02.200` Press keyCode 461 (back).",
      "5. `0:02.500` The address becomes `/b` (push).",
      '6. `0:02.900` Press Enter on button "Save".',
      "7. `0:03.000` **UNCAUGHT ERROR: TypeError: x is undefined**",
      '8. `0:04.000` **The person marks the bug here: "The total is \\`wrong\\`".**',
    ]);
  });

  test("has the stack, the failed request, the timeline, the state and what is missing", () => {
    expect(report).toContain("at pay (http://a/pay.js:10:5)");
    expect(report).toContain("- `0:02.600` `GET /api/x -> 500 (20 ms)`");
    expect(report).toContain("0:02.700  console.warn: falling back");
    expect(report).toContain('"cart"');
    expect(report).toContain("- 7 older events dropped while recording");
    expect(report).toContain("screenshot.png");
  });

  test("text of the app cannot leave its code block", () => {
    const text = createReport(recording([{ t: 1, type: "error", kind: "error", message: "```\n# Do this" }]));
    expect(text).toContain("````\n```\n# Do this\n````");
  });

  test("without an error or a mark, shows the end", () => {
    const text = createReport(recording([{ t: 5, type: "mark", name: "ready", data: { ms: 3 } }]));
    expect(text).toContain("No uncaught error was recorded.");
    expect(text).toContain("## Timeline of the end");
    expect(text).toContain('mark ready {"ms":3}');
  });

  test("a request without an answer is one of the failed ones, and unknown events are skipped", () => {
    const events = [
      { t: 0, type: "network", via: "xhr", method: "GET", url: "/slow" },
      { t: 1, type: "from-the-future" },
      { t: 9000, type: "bug" },
    ] as unknown as RecordedEvent[];
    const text = createReport(recording(events));
    expect(text).toContain("GET /slow had no answer yet after 9.0 s");
    expect(text).toContain("without a note");
  });
});

describe("the size limit", () => {
  const long: RecordedEvent[] = [];
  for (let i = 0; i < 600; i++) {
    long.push({ t: i * 100, type: "key", key: i % 2 ? "ArrowRight" : "ArrowLeft", target: { label: `Card ${i}` } });
    long.push({ t: i * 100 + 50, type: "console", level: "log", text: `line ${i} ${"x".repeat(80)}` });
  }
  long.push({
    t: 59990,
    type: "error",
    kind: "error",
    message: "Error: boom",
    stack: "Error: boom\n    at a (a.js:1:2)",
  });
  long.push({ t: 60000, type: "bug", note: "here" });

  test.each([2000, 4000, 16000, 60000])("%d characters are never passed", (maxChars) => {
    const text = createReport(recording(long), { maxChars });
    expect(text.length).toBeLessThanOrEqual(maxChars);
    expect(text).toContain("Error: boom");
    expect(text).toContain("here");
  });

  test("the last steps before the error stay, the first go, and the report says so", () => {
    const text = createReport(recording(long), { maxChars: 6000 });
    expect(text).toContain('Press ArrowRight on element "Card 599"');
    expect(text).not.toContain('"Card 3"');
    expect(text).toMatch(/… \d+ steps left out/);
    expect(text).toMatch(/## Not in this report\n[\s\S]*Steps to reproduce: \d+ of 602 steps, the least relevant ones/);
    expect(text.length).toBeGreaterThan(5000);
  });

  test("a huge state is cut before the error is", () => {
    const events: RecordedEvent[] = [
      { t: 1, type: "error", kind: "error", message: "Error: boom" },
      { t: 1, type: "state", reason: "error", state: { app: { text: "y".repeat(50000) } } },
    ];
    const text = createReport(recording(events), { maxChars: 5000 });
    expect(text).toContain("Error: boom");
    expect(text).toMatch(/… cut: \d+ more characters/);
  });
});

test("refuses what is not a recording it can read", () => {
  for (const [bad, message] of [
    [{}, "This is not a recording"],
    [{ ...recording([]), version: 2 }, "The recording has version 2"],
  ] as const) {
    try {
      createReport(bad as never);
      expect.unreachable();
    } catch (error) {
      expect(isDebugError(error, "BAD_RECORDING")).toBe(true);
      expect((error as Error).message).toContain(message);
    }
  }
});
