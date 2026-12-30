// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { copyReport, downloadRecording, sendRecording, shareReport } from "@js-stack/debug/export";
import { mountOverlay } from "@js-stack/debug/overlay";
import type { Overlay } from "@js-stack/debug/overlay";
import { eventsOf, page, press, recorders, recording } from "./fixtures";

const sample = recording([{ t: 1, type: "bug", note: "here" }]);
const { make, stopAll } = recorders();

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: any;
}

/** A receiver behind XMLHttpRequest: `code` is the one it wants, or nothing. */
function fakeReceiver(code?: string) {
  const sent: Sent[] = [];
  let down = false;
  class FakeXhr {
    status = 0;
    responseText = "";
    timeout = 0;
    headers: Record<string, string> = {};
    url = "";
    onload = () => {};
    onerror = () => {};
    open(_method: string, url: string) {
      this.url = url;
    }
    setRequestHeader(name: string, value: string) {
      this.headers[name] = value;
    }
    send(text: string) {
      const body = JSON.parse(text);
      sent.push({ url: this.url, headers: this.headers, body });
      const answer = (status: number, out: unknown) => {
        this.status = status;
        this.responseText = JSON.stringify(out);
      };
      if (this.url.endsWith("pair")) {
        if (!code) answer(404, { code: "REFUSED", message: "no code" });
        else if (body.code === code) answer(201, { token: "tok" });
        else answer(403, { code: "BAD_CODE", message: "The code is wrong." });
      } else if (code && this.headers["x-debug-token"] !== "tok") answer(401, { code: "NEEDS_CODE", message: "code" });
      else answer(201, { folder: "/tmp/r" });
      setTimeout(() => (down ? this.onerror() : this.onload()));
    }
  }
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  return { sent, stop: () => (down = true) };
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  stopAll();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("sendRecording", () => {
  test("sends only the recording, to the address given", async () => {
    const { sent } = fakeReceiver();
    expect(await sendRecording(sample, { url: "http://localhost:4488/" })).toEqual({ folder: "/tmp/r" });
    expect(sent).toEqual([
      {
        url: "http://localhost:4488/js-stack-debug/report",
        headers: { "content-type": "application/json" },
        body: sample,
      },
    ]);
  });

  test("gives the code once, and keeps the token for the next time", async () => {
    const { sent } = fakeReceiver("123456");
    const url = "http://10.0.0.2:4488";
    await expect(sendRecording(sample, { url })).rejects.toMatchObject({ code: "NEEDS_CODE" });
    await expect(sendRecording(sample, { url, code: "000000" })).rejects.toMatchObject({ code: "BAD_CODE" });
    await sendRecording(sample, { url, code: "123456" });
    await sendRecording(sample, { url });
    expect(sent.map((s) => s.url.replace(/.*\//, ""))).toEqual(["report", "pair", "pair", "report", "report"]);
  });

  test("a code for a receiver that wants none does no harm", async () => {
    fakeReceiver();
    await expect(sendRecording(sample, { url: "http://localhost:1", code: "1" })).resolves.toBeTruthy();
  });

  test("says why it could not", async () => {
    fakeReceiver().stop();
    await expect(sendRecording(sample, { url: "http://localhost:4488" })).rejects.toMatchObject({
      code: "NETWORK",
      message: expect.stringContaining("could not be reached"),
    });
    for (const url of ["", "localhost:4488", "javascript:alert(1)"])
      await expect(sendRecording(sample, { url })).rejects.toMatchObject({ code: "BAD_ADDRESS" });
  });
});

describe("copy, download, share", () => {
  test("copies with the clipboard, else the older way, else says it cannot", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await copyReport(sample);
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("# Bug report"));
    vi.stubGlobal("navigator", {});
    let copied = "";
    document.execCommand = vi.fn(() => {
      copied = document.querySelector("textarea")!.value;
      return true;
    });
    await copyReport(sample);
    expect(copied).toContain("# Bug report");
    expect(document.querySelector("textarea")).toBeNull();
    delete (document as { execCommand?: unknown }).execCommand;
    await expect(copyReport(sample)).rejects.toMatchObject({ code: "UNSUPPORTED" });
  });

  test("downloads the report or the JSON", () => {
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    downloadRecording(sample);
    downloadRecording(sample, "json");
    expect(names).toEqual(["debug-2026-01-02-03-04-05.md", "debug-2026-01-02-03-04-05.json"]);
  });

  test("shares the report; closing the sheet is no error", async () => {
    const share = vi.fn(() => Promise.reject(Object.assign(new Error(), { name: "AbortError" })));
    vi.stubGlobal("navigator", { share });
    await shareReport(sample);
    expect(share).toHaveBeenCalledWith({ title: "Bug report", text: expect.stringContaining("# Bug report") });
    vi.stubGlobal("navigator", {});
    await expect(shareReport(sample)).rejects.toMatchObject({ code: "UNSUPPORTED" });
  });
});

describe("the overlay", () => {
  let overlay: Overlay | undefined;
  afterEach(() => overlay && overlay.destroy());
  const buttons = () => Array.from(overlay!.element.querySelectorAll('[role="dialog"] button')) as HTMLElement[];
  const named = (label: string) => buttons().find((b) => b.textContent === label)!;
  const status = () => overlay!.element.querySelector('[role="status"]')!.textContent!;

  test("a remote opens it, marks the bug and sends it with a code; the app sees no key", async () => {
    const app = page(`<button>App</button>`, "button");
    app.focus();
    const { sent } = fakeReceiver("120456");
    const recorder = make();
    const appKeys = vi.fn();
    window.addEventListener("keydown", appKeys);
    overlay = mountOverlay(recorder, { send: { url: "http://10.0.0.9:4488" } });
    const blue = () => press(document.activeElement!, "ColorF3Blue", { keyCode: 406 });
    const pressFocused = () => {
      press(document.activeElement!, "Enter", { keyCode: 13 });
      (document.activeElement as HTMLElement).click();
    };
    blue();
    expect(document.activeElement!.textContent).toBe("Mark bug");
    pressFocused();
    expect(status()).toContain("Bug marked");
    named("Send to developer").focus();
    pressFocused();
    await vi.waitFor(() => expect(overlay!.element.textContent).toContain("6-digit code"));
    for (const digit of "12") press(document.activeElement!, digit);
    for (const digit of "0456") named(digit).click();
    await vi.waitFor(() => expect(status()).toBe("Sent. /tmp/r"));
    press(document.activeElement!, "GoBack", { keyCode: 10009 });
    expect(buttons()).toEqual([]);
    expect(document.activeElement).toBe(app);
    expect(appKeys).not.toHaveBeenCalled();
    window.removeEventListener("keydown", appKeys);
    // Nothing of the overlay is a step to the bug.
    const { events } = await recorder.export();
    expect(events.filter((e) => e.type !== "bug")).toEqual([]);
    expect(sent[sent.length - 1]!.body.events).toMatchObject([{ type: "bug" }]);
  });

  test("the note goes with the mark; Record and Stop drive the recorder", async () => {
    const recorder = make();
    overlay = mountOverlay(recorder);
    overlay.open();
    const input = overlay.element.querySelector("input")!;
    input.value = "wrong price";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    named("Mark bug").click();
    expect(await eventsOf(recorder, "bug")).toMatchObject([{ note: "wrong price" }]);
    named("Stop").click();
    expect(recorder.recording).toBe(false);
    expect(named("Mark bug")).toBeUndefined();
    named("Record").click();
    expect(recorder.recording).toBe(true);
  });

  test("offers no way to send without an address, and no clipboard or files on a TV", () => {
    overlay = mountOverlay(make());
    overlay.open();
    expect(named("Send to developer")).toBeUndefined();
    expect(named("Copy report")).toBeTruthy();
    overlay.destroy();
    expect(document.body.children).toHaveLength(0);
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Web0S; Linux/SmartTV) Chrome/68" });
    overlay = mountOverlay(make(), { send: { url: "http://10.0.0.9:4488" } });
    overlay.open();
    expect(named("Copy report")).toBeUndefined();
    expect(named("Send to developer")).toBeTruthy();
  });

  test("arrows move between the buttons by place", () => {
    overlay = mountOverlay(make());
    overlay.open();
    const list = Array.from(overlay.element.querySelectorAll('[role="dialog"] button,input')) as HTMLElement[];
    list.forEach((el, i) => (el.getBoundingClientRect = () => new DOMRect(0, i * 50, 200, 40)));
    list[0]!.focus();
    press(list[0]!, "ArrowDown", { keyCode: 40 });
    expect(document.activeElement).toBe(list[1]);
    press(list[1]!, "ArrowUp", { keyCode: 38 });
    expect(document.activeElement).toBe(list[0]);
  });
});
