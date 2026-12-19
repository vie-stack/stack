import { describe, expect, it, vi } from "vitest";
import { createHostEvent, installShims, resolveAppUrl, type HostTarget } from "@vie-stack/nativescript";
import { createFakeHost } from "./fake-host";

const APP = "/var/containers/Bundle/Application/X/App.app/app";

describe("installShims: events", () => {
  it("gives document listeners that hear what is dispatched there, and bubbles on to window", () => {
    const host = createFakeHost();
    installShims({ host });
    const doc = host.document as unknown as HostTarget;
    const win = host.window as unknown as HostTarget;
    const calls: string[] = [];
    doc.addEventListener("keydown", (e) => calls.push("document " + (e.currentTarget === doc)));
    win.addEventListener("keydown", (e) => {
      calls.push("window " + (e.target === doc));
      e.preventDefault();
    });
    const event = createHostEvent("keydown");
    expect(doc.dispatchEvent(event)).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    expect(calls).toEqual(["document true", "window true"]);
  });

  it("stops at document on stopPropagation, and at the listener on stopImmediatePropagation", () => {
    const host = createFakeHost();
    installShims({ host });
    const doc = host.document as unknown as HostTarget;
    const win = host.window as unknown as HostTarget;
    const calls: string[] = [];
    doc.addEventListener("keydown", (e) => {
      calls.push("a");
      e.stopImmediatePropagation();
    });
    doc.addEventListener("keydown", () => calls.push("b"));
    win.addEventListener("keydown", () => calls.push("window"));
    doc.dispatchEvent(createHostEvent("keydown"));
    expect(calls).toEqual(["a"]);
  });

  it("keeps running listeners after one throws, and removes once listeners", () => {
    const host = createFakeHost();
    installShims({ host });
    const doc = host.document as unknown as HostTarget;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let count = 0;
    doc.addEventListener("x", () => {
      throw new Error("boom");
    });
    doc.addEventListener("x", () => count++, { once: true });
    doc.dispatchEvent(createHostEvent("x"));
    doc.dispatchEvent(createHostEvent("x"));
    expect(count).toBe(1);
    expect(error).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });

  it("still registers window listeners with the polyfill, for the events it raises", () => {
    const host = createFakeHost();
    installShims({ host });
    const win = host.window as unknown as HostTarget;
    const sizes: unknown[] = [];
    const onResize = (e: unknown) => sizes.push((e as { width: number }).width);
    win.addEventListener("resize", onResize as never);
    host.emit("resize", { width: 1920 });
    // Ours do not reach it twice.
    win.dispatchEvent(createHostEvent("resize", {}, { width: 1280 }));
    expect(sizes).toEqual([1920, 1280]);
    win.removeEventListener("resize", onResize as never);
    host.emit("resize", { width: 1 });
    expect(sizes).toEqual([1920, 1280]);
  });

  it("installs once", () => {
    const host = createFakeHost();
    const a = installShims({ host, search: "?a" });
    const b = installShims({ host, search: "?b" });
    expect(b).toBe(a);
    expect(a.location.search).toBe("?a");
  });
});

describe("installShims: location and history", () => {
  it("is a file: URL of index.html in the app folder, with the search and hash given", () => {
    const host = createFakeHost();
    const { location, appPath } = installShims({ host, search: "stats", hash: "/home" });
    expect(appPath).toBe(APP);
    expect(location.protocol).toBe("file:");
    expect(location.href).toBe(`file://${APP}/index.html?stats#/home`);
    expect(new URLSearchParams(location.search).has("stats")).toBe(true);
    expect((host.window as { location: unknown }).location).toBe(location);
    expect(host.location).toBe(location);
  });

  it("raises hashchange when the hash is set, and ignores another page", () => {
    const host = createFakeHost();
    const { location } = installShims({ host });
    const changes: string[] = [];
    (host.window as unknown as HostTarget).addEventListener("hashchange", (e) =>
      changes.push((e as unknown as { newURL: string }).newURL),
    );
    location.hash = "details";
    expect(location.hash).toBe("#details");
    expect(changes).toEqual([`file://${APP}/index.html#details`]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    location.href = "./index.html";
    expect(warn).toHaveBeenCalledOnce();
    expect(location.hash).toBe("#details");
    warn.mockRestore();
  });

  it("moves back and forth over pushState with popstate", () => {
    const host = createFakeHost();
    const { location } = installShims({ host });
    const history = host.history as {
      pushState(s: unknown, t: string, u?: string): void;
      back(): void;
      forward(): void;
      state: unknown;
      length: number;
    };
    const pops: unknown[] = [];
    (host.window as unknown as HostTarget).addEventListener("popstate", (e) =>
      pops.push((e as unknown as { state: unknown }).state),
    );
    history.pushState({ page: 2 }, "", "#/two");
    history.pushState({ page: 3 }, "", "?q=1#/three");
    expect(location.search).toBe("?q=1");
    expect(history.length).toBe(3);
    history.back();
    expect(location.hash).toBe("#/two");
    expect(location.search).toBe("");
    expect(history.state).toEqual({ page: 2 });
    history.forward();
    expect(pops).toEqual([{ page: 2 }, { page: 3 }]);
  });
});

describe("installShims: files and workers", () => {
  it("opens page-relative, root and file:///app/ URLs in the app folder", () => {
    const host = createFakeHost();
    installShims({ host });
    const Xhr = host.XMLHttpRequest as new () => { open(m: string, u: string): void };
    for (const url of ["./img/a.png", "img/b.png?v=2", "/fonts/c.woff", "file:///app/d.json", "https://x.tv/e.png"])
      new Xhr().open("GET", url);
    expect(host.opened).toEqual([
      `file://${APP}/img/a.png`,
      `file://${APP}/img/b.png`,
      `file://${APP}/fonts/c.woff`,
      `file://${APP}/d.json`,
      "https://x.tv/e.png",
    ]);
  });

  it("resolves .. inside the app folder, and leaves ~/ and data: to the polyfill", () => {
    expect(resolveAppUrl("../x/../y.png", "/app", { pathname: "/app/pages/index.html" })).toBe("file:///app/y.png");
    expect(resolveAppUrl("~/a.png", "/app")).toBe("~/a.png");
    expect(resolveAppUrl("data:image/png;base64,AA", "/app")).toBe("data:image/png;base64,AA");
    expect(resolveAppUrl(`${APP}/a.png`, APP)).toBe(`file://${APP}/a.png`);
  });

  it("refuses workers from blob: URLs and makes the others", () => {
    const host = createFakeHost();
    installShims({ host });
    const W = host.Worker as new (url: string) => { url: string };
    expect(() => new W("blob:nativescript/1")).toThrow(/blob: URL/);
    expect(new W("~/worker.js").url).toBe("~/worker.js");
    expect((host.window as { Worker: unknown }).Worker).toBe(W);
  });

  it("keeps blob: workers when asked", () => {
    const host = createFakeHost();
    installShims({ host, refuseBlobWorkers: false });
    const W = host.Worker as new (url: string) => { url: string };
    expect(new W("blob:nativescript/1").url).toBe("blob:nativescript/1");
  });
});
