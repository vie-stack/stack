// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createRecorder } from "@js-stack/debug";
import { eventsOf, page, press, recorders, typeText } from "./fixtures";

const { make, stopAll, failures } = recorders();

beforeEach(() => {
  failures.length = 0;
  document.body.innerHTML = "";
  for (const level of ["debug", "log", "info", "warn", "error"] as const)
    vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => {
  stopAll();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  expect(failures).toEqual([]);
});

const click = (el: Element, init: MouseEventInit = {}) =>
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 5, clientY: 6, detail: 1, ...init }));

describe("input", () => {
  test("a click names the control around what was hit, and where it is", async () => {
    const icon = page(`<main id="shop"><button><svg></svg><b>Add to  cart</b></button></main>`, "b");
    const recorder = make();
    click(icon);
    expect(await eventsOf(recorder, "pointer")).toEqual([
      {
        t: expect.any(Number),
        type: "pointer",
        action: "click",
        x: 5,
        y: 6,
        by: "script",
        target: { component: "button", label: "Add to cart", path: "main#shop > button" },
      },
    ]);
  });

  test("presses come from pointer events, with what pointed", async () => {
    const el = page(`<a href="#x" aria-label="Home">x</a>`, "a");
    const recorder = make();
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", clientX: 1, clientY: 2 }));
    el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch", clientX: 1, clientY: 2 }));
    const events = await eventsOf(recorder, "pointer");
    expect(events.map((e) => [e.action, e.pointer, e.target!.label])).toEqual([
      ["down", "touch", "Home"],
      ["up", "touch", "Home"],
    ]);
  });

  test("an old engine without pointer events: touches once, not again as a mouse", async () => {
    const el = page(`<button>Play</button>`, "button");
    vi.stubGlobal("PointerEvent", undefined);
    delete (window as { PointerEvent?: unknown }).PointerEvent;
    const recorder = make();
    const touch = new Event("touchstart", { bubbles: true });
    Object.defineProperty(touch, "changedTouches", { value: [{ clientX: 3, clientY: 4 }] });
    el.dispatchEvent(touch);
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 3, clientY: 4 }));
    const events = await eventsOf(recorder, "pointer");
    expect(events.map((e) => [e.action, e.pointer, e.x, e.y])).toEqual([["down", "touch", 3, 4]]);
  });

  test("keys and remote keys have a name and an action, repeats are counted, shortcuts are named", async () => {
    const recorder = make();
    press(document.body, "ArrowRight", { keyCode: 39 });
    press(document.body, "Unidentified", { keyCode: 461 });
    press(document.body, "MediaPlayPause", { keyCode: 10252 });
    press(document.body, "PageUp", { keyCode: 33 });
    press(document.body, "s", { ctrlKey: true, keyCode: 83 });
    press(document.body, "Shift", { keyCode: 16 });
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    for (let i = 0; i < 3; i++)
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", repeat: true, bubbles: true }));
    document.body.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowDown", bubbles: true }));
    const keys = await eventsOf(recorder, "key");
    expect(keys.map((e) => [e.key, e.action, e.modifiers, e.repeats])).toEqual([
      ["ArrowRight", undefined, undefined, undefined],
      ["keyCode 461", "back", undefined, undefined],
      ["MediaPlayPause", "playPause", undefined, undefined],
      ["PageUp", undefined, undefined, undefined],
      ["s", undefined, "Ctrl", undefined],
      ["ArrowDown", undefined, undefined, 3],
    ]);
    expect(keys[5]!.held).toBeGreaterThanOrEqual(0);
  });

  test("a focus change, a choice and a wheel over a canvas are recorded", async () => {
    page(
      `<input id="q" placeholder="Search"><label>Sort <select><option>a<option>b</select></label><canvas id="app"></canvas>`,
      "input",
    );
    const recorder = make();
    document.querySelector("input")!.focus();
    const select = document.querySelector("select")!;
    select.selectedIndex = 1;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    const canvas = document.querySelector("canvas")!;
    canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, bubbles: true }));
    canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: 50, bubbles: true }));
    expect((await eventsOf(recorder, "focus")).map((e) => e.target.label)).toEqual(["Search"]);
    expect(await eventsOf(recorder, "choice")).toMatchObject([{ index: 1, of: 2, target: { label: "Sort" } }]);
    expect(await eventsOf(recorder, "scroll")).toMatchObject([{ action: "wheel", y: 150, target: { id: "app" } }]);
  });

  test("a scroll is one event with where it ended", async () => {
    vi.useFakeTimers();
    const list = page(`<div id="list"></div>`, "div");
    const recorder = make();
    for (let i = 1; i <= 10; i++) {
      list.scrollTop = i * 10;
      list.dispatchEvent(new Event("scroll"));
      vi.advanceTimersByTime(20);
    }
    vi.advanceTimersByTime(300);
    list.scrollTop = 500;
    list.dispatchEvent(new Event("scroll"));
    recorder.stop();
    vi.useRealTimers();
    expect((await eventsOf(recorder, "scroll")).map((e) => e.y)).toEqual([100, 500]);
  });
});

describe("typed text", () => {
  test("is counted, never kept, whatever the field", async () => {
    page(
      `<label>Email <input id="mail"></label><input type="password" placeholder="Password"><div contenteditable="true" aria-label="Note">draft</div>`,
      "input",
    );
    const [mail, password] = Array.from(document.querySelectorAll("input"));
    const recorder = make();
    mail!.focus();
    typeText(mail!, "zebra");
    mail!.value = "zeb";
    mail!.dispatchEvent(new InputEvent("input", { inputType: "deleteContentBackward", bubbles: true }));
    press(mail!, "Tab");
    typeText(password!, "Hunter2!");
    press(password!, "ArrowLeft");
    press(password!, "Enter");
    const recording = await recorder.export();
    const typing = recording.events.filter((e) => e.type === "typing");
    expect(typing).toMatchObject([
      { count: 5, deleted: 1, target: { id: "mail", label: "Email", typing: "field" } },
      { count: 8, target: { label: "Password" } },
    ]);
    expect(recording.events.filter((e) => e.type === "key").map((e) => e.key)).toEqual(["Tab", "Enter"]);
    const json = JSON.stringify(recording);
    for (const secret of ["zeb", "Hunter", '"Z"', "draft"]) expect(json).not.toContain(secret);
  });

  test("letters and digits outside a field are counted too, unless the app asks for them", async () => {
    const closed = make();
    press(document.body, "7", { keyCode: 55 });
    press(document.body, "Unidentified", { keyCode: 52 });
    press(document.body, "@", { ctrlKey: true, altKey: true });
    press(document.body, "👍");
    expect(await eventsOf(closed, "key")).toEqual([]);
    expect(await eventsOf(closed, "typing")).toMatchObject([{ count: 4 }]);
    closed.stop();
    const open = make({ characterKeys: true });
    press(document.body, "k");
    expect(await eventsOf(open, "key")).toMatchObject([{ key: "k" }]);
  });

  test("an on-screen keyboard says neither the key nor its place, nor how the arrows reached it", async () => {
    const seven = page(`<div id="pad"><button id="k7">7</button><button>Done</button></div>`, "#k7");
    const recorder = make();
    seven.focus();
    click(seven);
    click(seven);
    press(seven, "ArrowLeft", { keyCode: 37 });
    press(seven, "Enter", { keyCode: 13 });
    // The click a browser makes of that Enter.
    const made = new MouseEvent("click", { bubbles: true, detail: 0 });
    Object.defineProperty(made, "isTrusted", { value: true });
    seven.dispatchEvent(made);
    press(seven, "Escape", { keyCode: 27 });
    const { events } = await recorder.export();
    expect(events).toMatchObject([
      { type: "focus", target: { component: "button", typing: "key" } },
      { type: "typing", count: 3, target: { component: "button", typing: "key" } },
      { type: "key", key: "Escape" },
    ]);
    expect(JSON.stringify(events)).not.toMatch(/k7|"7"|"x"|ArrowLeft/);
  });

  test("a private element stays out, whatever a source says about it", async () => {
    const card = page(`<div data-debug-private><p id="iban">DE44 5001</p></div>`, "p");
    const recorder = make({ sources: [{ name: "app", describeTarget: () => ({ label: "DE44 5001" }) }] });
    click(card);
    expect(JSON.stringify(await recorder.export())).not.toMatch(/DE44|iban/);
  });
});

describe("sources", () => {
  test("describe what a canvas cannot, the last added first, and give the state at a bug mark", async () => {
    const canvas = page(`<canvas id="app"></canvas>`, "canvas");
    const recorder = make({ sources: [{ name: "app", describeTarget: () => ({ component: "Screen" }) }] });
    const seen: unknown[] = [];
    const remove = recorder.addSource({
      name: "ui",
      describeTarget(request) {
        seen.push([request.kind, request.x, request.element]);
        return request.kind === "key" ? { component: "Card", label: "Dune", path: "Home > New > 3" } : undefined;
      },
      getState: () => ({ screen: "home", password: "x" }),
    });
    press(canvas, "Enter", { keyCode: 13 });
    click(canvas);
    recorder.focus({ component: "Card", label: "Alien" });
    recorder.focus({ component: "Card", label: "Alien" });
    recorder.bug("wrong price");
    remove();
    click(canvas);
    const { events } = await recorder.export();
    expect(seen).toEqual([
      ["key", undefined, canvas],
      ["pointer", 5, canvas],
    ]);
    expect(events).toMatchObject([
      { type: "key", key: "Enter", target: { component: "Card", label: "Dune" } },
      { type: "pointer", target: { component: "Screen" } },
      { type: "focus", target: { label: "Alien" } },
      { type: "bug", note: "wrong price" },
      { type: "state", reason: "bug", state: { ui: { screen: "home", password: "[masked]" } } },
      { type: "pointer" },
    ]);
  });

  test("a source that throws breaks neither the app nor the recording", async () => {
    const button = page(`<button>Buy</button>`, "button");
    const errors: unknown[] = [];
    const bad = () => {
      throw new Error("bad source");
    };
    const recorder = make({
      sources: [{ name: "bad", describeTarget: bad, getState: bad }],
      onFailure(e) {
        errors.push(e);
        throw new Error("bad handler");
      },
    });
    const pressed = vi.fn();
    button.addEventListener("click", pressed);
    click(button);
    recorder.bug();
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(await eventsOf(recorder, "pointer")).toMatchObject([{ target: { label: "Buy" } }]);
    expect(errors.length).toBeGreaterThan(1);
  });
});

describe("page", () => {
  test("records history changes, visibility and size", async () => {
    const recorder = make();
    history.pushState(null, "", "/cart?token=abc");
    history.replaceState(null, "", "/pay");
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new Event("resize"));
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    delete (document as { hidden?: boolean }).hidden;
    const moves = await eventsOf(recorder, "navigation");
    expect(moves.map((e) => [e.action, e.to.replace(/^\w+:\/\/[^/]*/, "")])).toEqual([
      ["push", expect.stringContaining("/cart?token=[masked]")],
      ["replace", expect.stringContaining("/pay")],
    ]);
    expect((await eventsOf(recorder, "page")).map((e) => e.action)).toEqual(["offline", "resize", "hidden"]);
  });
});

describe("console and errors", () => {
  test("a console line is recorded and still written; the same line again is counted", async () => {
    const written = vi.mocked(console.warn);
    const recorder = make();
    for (let i = 0; i < 3; i++) console.warn("slow", { ms: 4 });
    console.error("password=x");
    expect(written).toHaveBeenCalledTimes(3);
    expect(written).toHaveBeenLastCalledWith("slow", { ms: 4 });
    expect(await eventsOf(recorder, "console")).toMatchObject([
      { level: "warn", text: 'slow {"ms":4}', count: 3 },
      { level: "error", text: "password=[masked]" },
    ]);
  });

  test("uncaught errors, rejections and files that did not load", async () => {
    const img = page(`<img src="/no.png">`, "img");
    const recorder = make({ sources: [{ name: "app", getState: () => ({ n: 1 }) }] });
    const error = new TypeError("x is undefined");
    window.dispatchEvent(
      new ErrorEvent("error", { error, message: "Uncaught", filename: "a.js", lineno: 3, colno: 4 }),
    );
    window.dispatchEvent(new ErrorEvent("error", { error, message: "Uncaught" }));
    const rejection = new Event("unhandledrejection");
    Object.defineProperty(rejection, "reason", { value: { code: 7 } });
    window.dispatchEvent(rejection);
    img.dispatchEvent(new Event("error"));
    const errors = await eventsOf(recorder, "error");
    expect(errors).toMatchObject([
      { kind: "error", message: "TypeError: x is undefined", count: 2, at: "a.js:3:4" },
      { kind: "rejection", message: '{"code":7}' },
      { kind: "resource", message: expect.stringContaining("no.png") },
    ]);
    expect(errors[0]!.stack).toContain("recorder.test.ts");
    expect((await eventsOf(recorder, "state")).map((e) => e.reason)).toEqual(["error", "export"]);
  });
});

describe("network", () => {
  test("fetch: method, masked address, status, failure, and one still waiting", async () => {
    const answers: Record<string, () => Promise<unknown>> = {
      "/ok": () => Promise.resolve({ status: 200 }),
      "/gone": () => Promise.reject(new TypeError("Failed to fetch")),
      "/slow": () => new Promise(() => {}),
    };
    const fetched = vi.fn((url: string, _init?: RequestInit) => answers[url.split("?")[0]!]!());
    window.fetch = fetched as never;
    const recorder = make();
    const init = { method: "post", headers: { Authorization: "Bearer s3cr3tsecret" }, body: "the body" };
    expect(await fetch("/ok?token=abc", init)).toEqual({ status: 200 });
    await expect(fetch("/gone")).rejects.toThrow("Failed to fetch");
    void fetch("/slow");
    void fetch("/ok", { method: "GET" });
    expect(fetched.mock.calls[0]).toEqual(["/ok?token=abc", init]);
    const recording = await recorder.export();
    expect(recording.events).toMatchObject([
      { type: "network", via: "fetch", method: "POST", url: "/ok?token=[masked]", status: 200 },
      { method: "GET", url: "/gone", failure: "Failed to fetch" },
      { url: "/slow" },
      { url: "/ok" },
    ]);
    expect(recording.events[2]).not.toHaveProperty("status");
    expect(JSON.stringify(recording)).not.toMatch(/s3cr3t|the body/);
  });

  test("XMLHttpRequest: status and failure; requests to the receiver are left out", async () => {
    class FakeXhr extends EventTarget {
      status = 0;
      open(_method: string, _url: string) {}
      send() {}
    }
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    const recorder = make();
    const send = (url: string, status: number, type: string) => {
      const xhr = new FakeXhr();
      xhr.open("get", url);
      xhr.send();
      xhr.status = status;
      xhr.dispatchEvent(new Event(type));
    };
    send("/a", 404, "load");
    send("/b", 0, "error");
    send("http://localhost:4488/js-stack-debug/report", 201, "load");
    expect(await eventsOf(recorder, "network")).toMatchObject([
      { via: "xhr", method: "GET", url: "/a", status: 404 },
      { url: "/b", failure: "network error" },
    ]);
    recorder.stop();
    expect(Object.prototype.hasOwnProperty.call(FakeXhr.prototype, "open")).toBe(true);
    expect(FakeXhr.prototype.open.toString()).toContain("_method");
  });
});

test("long tasks and late frames", async () => {
  let report: ((list: { getEntries: () => unknown[] }) => void) | undefined;
  const disconnect = vi.fn();
  class FakeObserver {
    static supportedEntryTypes = ["longtask"];
    constructor(callback: typeof report) {
      report = callback;
    }
    observe() {}
    disconnect = disconnect;
  }
  vi.stubGlobal("PerformanceObserver", FakeObserver);
  let frame: ((time: number) => void) | undefined;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((f) => ((frame = f), 1));
  const recorder = make({ record: { frames: true } });
  report!({ getEntries: () => [{ startTime: performance.now() + 5, duration: 120.4 }] });
  frame!(1000);
  frame!(1016);
  frame!(1300);
  expect((await eventsOf(recorder, "slow")).map((e) => [e.kind, e.duration]).sort()).toEqual([
    ["late-frame", 284],
    ["long-task", 120],
  ]);
  recorder.stop();
  expect(disconnect).toHaveBeenCalled();
});

describe("start and stop", () => {
  test("stop puts back everything exactly as it was", () => {
    window.fetch = (() => Promise.resolve()) as never;
    const watched: Array<[object, string]> = [
      [window, "fetch"],
      [history, "pushState"],
      [history, "replaceState"],
      [XMLHttpRequest.prototype, "open"],
      [XMLHttpRequest.prototype, "send"],
      ...(["debug", "log", "info", "warn", "error"] as const).map((l): [object, string] => [console, l]),
    ];
    const read = () => watched.map(([o, k]) => Object.getOwnPropertyDescriptor(o, k));
    const before = read();
    const listeners: string[] = [];
    for (const target of [window, document, document.documentElement]) {
      const { addEventListener: add, removeEventListener: remove } = target;
      vi.spyOn(target, "addEventListener").mockImplementation(function (this: EventTarget, ...args) {
        listeners.push(args[0]);
        return add.apply(target, args as never);
      });
      vi.spyOn(target, "removeEventListener").mockImplementation(function (this: EventTarget, ...args) {
        listeners.splice(listeners.indexOf(args[0]), 1);
        return remove.apply(target, args as never);
      });
    }
    const recorder = createRecorder({ record: { frames: true } });
    expect(listeners).toEqual([]);
    recorder.start();
    expect(listeners.length).toBeGreaterThan(15);
    expect(read()).not.toEqual(before);
    recorder.stop();
    expect(listeners).toEqual([]);
    expect(read()).toEqual(before);
    expect(recorder.recording).toBe(false);
  });

  test("a wrapper somebody put on top stays, and records nothing more", async () => {
    const recorder = make();
    const ours = console.log;
    const theirs = (...args: unknown[]) => ours.apply(console, args);
    console.log = theirs;
    recorder.stop();
    expect(console.log).toBe(theirs);
    console.log("after");
    expect(await eventsOf(recorder, "console")).toEqual([]);
  });

  test("a new start forgets the recording before; an export after stop has it whole", async () => {
    const recorder = make();
    recorder.mark("one", { user: { email: "a@b.c" } });
    recorder.stop();
    recorder.mark("not recorded");
    const recording = await recorder.export();
    expect(recording.events).toMatchObject([{ name: "one" }]);
    recorder.start();
    expect((await recorder.export()).events).toEqual([]);
    expect(JSON.parse(JSON.stringify(recording))).toEqual(recording);
  });

  test("works without a page (Node, a worker): console, marks", async () => {
    vi.stubGlobal("window", undefined);
    const recorder = make();
    console.info("hi");
    recorder.mark("m");
    recorder.stop();
    vi.unstubAllGlobals();
    expect((await recorder.export()).events.map((e) => e.type)).toEqual(["console", "mark"]);
  });
});

describe("limits", () => {
  test("keeps the last events, and the steps before the logs", async () => {
    const recorder = make({ keepLast: { events: 10 } });
    for (let i = 0; i < 4; i++) recorder.mark(`step ${i}`);
    for (let i = 0; i < 100; i++) console.log("line", i);
    const { events, dropped } = await recorder.export();
    expect(events).toHaveLength(10);
    expect(dropped).toBe(94);
    expect(events.slice(0, 4).map((e) => e.type)).toEqual(["mark", "mark", "mark", "mark"]);
    expect(events[9]).toMatchObject({ text: "line 99" });
  });

  test("keeps the last seconds", async () => {
    vi.useFakeTimers();
    const recorder = make({ keepLast: { seconds: 10 } });
    recorder.mark("old");
    vi.advanceTimersByTime(8000);
    recorder.mark("new");
    vi.advanceTimersByTime(4000);
    recorder.stop();
    vi.useRealTimers();
    expect(await eventsOf(recorder, "mark")).toMatchObject([{ name: "new", t: 8000 }]);
  });

  test("large events are cut, and all of them stay under the memory limit", async () => {
    const recorder = make({ maxChars: 20000 });
    console.log("x".repeat(100000));
    for (let i = 0; i < 200; i++) recorder.mark("big", { text: String(i).repeat(3000) });
    const { events } = await recorder.export();
    expect(JSON.stringify(events).length).toBeLessThan(25000);
    expect(events.length).toBeGreaterThan(3);
  });
});

describe("export", () => {
  test("redact runs on everything and closes when it fails", async () => {
    const paths: string[] = [];
    const recorder = make({
      app: { name: "Shop", version: "1.0.0", store: 12 },
      redact(value, path) {
        paths.push(path);
        if (path === "mark.data.boom") throw new Error("no");
        return typeof value === "string" ? value.replace(/An Nguyen/g, "someone") : path.endsWith("age") ? 0 : value;
      },
      onFailure: () => {},
    });
    console.log("hello An Nguyen");
    recorder.mark("An Nguyen", { age: 41, boom: "x", "An Nguyen": true });
    recorder.bug("An Nguyen sees it");
    const recording = await recorder.export();
    expect(recording.events).toMatchObject([
      { text: "hello someone" },
      { name: "someone", data: { age: 0, boom: "[masked]", someone: true } },
      { type: "bug", note: "someone sees it" },
    ]);
    expect(recording.app).toEqual({ name: "Shop", version: "1.0.0", store: 12 });
    expect(paths).toEqual(
      expect.arrayContaining(["console.text", "mark.data.age", "environment.userAgent", "app.store"]),
    );
  });

  test("the picture is taken at the bug mark, and one that fails is only missing", async () => {
    const screenshot = vi.fn(() => "data:image/png;base64,AAAA");
    const recorder = make({ screenshot });
    recorder.bug();
    expect((await recorder.export()).screenshot).toMatchObject({ data: "data:image/png;base64,AAAA" });
    expect(screenshot).toHaveBeenCalledTimes(1);
    recorder.stop();
    // Without a mark, each export has a picture of its own.
    recorder.start();
    await recorder.export();
    await recorder.export();
    expect(screenshot).toHaveBeenCalledTimes(3);
    recorder.stop();
    const onFailure = vi.fn();
    const failing = make({ screenshot: () => Promise.reject(new Error("tainted")), onFailure });
    expect(await failing.export()).not.toHaveProperty("screenshot");
    expect(onFailure).toHaveBeenCalled();
  });
});
