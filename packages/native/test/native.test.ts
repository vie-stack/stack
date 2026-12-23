import { afterEach, describe, expect, it } from "vitest";
import { isNativeApp, isNativeError, NativeError } from "@vie-stack/native";
import { saveToPhotos } from "@vie-stack/native/photos";
import { clearPicked, pickedUrl, pickFiles, pickMedia, readPicked } from "@vie-stack/native/pick";
import { share } from "@vie-stack/native/share";
import { isWebAddress, openUrl } from "@vie-stack/native/open";

interface Call {
  command: string;
  args: unknown;
  headers?: Record<string, string>;
}

/** A stand-in for the IPC of a Tauri webview: records the calls, answers with `answer`. */
function fakeTauri(answer: (call: Call) => unknown = () => ({})): Call[] {
  const calls: Call[] = [];
  (globalThis as { window?: unknown }).window = {
    __TAURI_INTERNALS__: {
      invoke(command: string, args?: unknown, options?: { headers?: Record<string, string> }) {
        const call = { command, args, headers: options?.headers };
        calls.push(call);
        try {
          const value = answer(call);
          return value instanceof Error ? Promise.reject(value.message) : Promise.resolve(value);
        } catch (e) {
          return Promise.reject(e);
        }
      },
    },
  };
  return calls;
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

describe("outside a tvs app", () => {
  it("says it is not native, and every call rejects with NOT_NATIVE", async () => {
    expect(isNativeApp()).toBe(false);
    const e = await share({ text: "hi" }).catch((x: unknown) => x);
    expect(isNativeError(e, "NOT_NATIVE")).toBe(true);
    expect((e as Error).message).toContain("check isNativeApp() first");
  });
});

describe("errors", () => {
  it("keeps the code of a plugin's error, and names a plugin the app was built without", async () => {
    fakeTauri(
      (c) =>
        new Error(
          c.command.includes("photos") ? "DENIED: the photo library is not allowed" : "plugin tvs-share not found",
        ),
    );
    const denied = await saveToPhotos(new Uint8Array([1])).catch((x: unknown) => x);
    expect(denied).toBeInstanceOf(NativeError);
    expect(denied).toMatchObject({ code: "DENIED", message: "the photo library is not allowed" });
    const missing = await share({ text: "x" }).catch((x: unknown) => x);
    expect(missing).toMatchObject({ code: "NOT_INCLUDED" });
    expect((missing as Error).message).toContain('add "share" to plugins in tvs.config.ts');
  });

  it("a message without a code is FAILED", async () => {
    fakeTauri(() => new Error("disk full"));
    expect(await pickFiles().catch((x: unknown) => x)).toMatchObject({ code: "FAILED", message: "disk full" });
  });
});

describe("saveToPhotos", () => {
  it("sends the bytes with the name, the kind and the album in headers", async () => {
    const calls = fakeTauri(() => ({ uri: "content://media/1" }));
    expect(isNativeApp()).toBe(true);
    const saved = await saveToPhotos(new Blob([new Uint8Array([1, 2, 3])], { type: "video/mp4" }), {
      album: "Clips & Co",
    });
    expect(saved).toEqual({ uri: "content://media/1" });
    expect(calls[0].command).toBe("plugin:tvs-photos|save");
    expect(Array.from(calls[0].args as Uint8Array)).toEqual([1, 2, 3]);
    expect(calls[0].headers).toEqual({
      "x-tvs-name": "video.mp4",
      "x-tvs-kind": "video",
      "x-tvs-album": "Clips%20%26%20Co",
    });
  });

  it("takes a typed array, a picked file by path, and an address it downloads", async () => {
    const calls = fakeTauri(() => ({}));
    await saveToPhotos(new Uint16Array([1]).subarray(0, 1), { name: "café.png" });
    expect(calls[0].headers).toEqual({ "x-tvs-name": "caf%C3%A9.png", "x-tvs-kind": "image" });
    await saveToPhotos({ path: "/cache/tvs-pick/1/0/clip.mov" });
    expect(calls[1].args).toEqual({ path: "/cache/tvs-pick/1/0/clip.mov", kind: "video", name: null, album: null });
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(new Blob([new Uint8Array([9])], { type: "image/webp" }))) as typeof fetch;
    try {
      await saveToPhotos("https://example.test/a.webp");
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(calls[2].headers).toEqual({ "x-tvs-name": "image.webp", "x-tvs-kind": "image" });
    expect(Array.from(calls[2].args as Uint8Array)).toEqual([9]);
  });
});

describe("share", () => {
  it("writes data files to the app's cache first, then shares them with the text", async () => {
    const calls = fakeTauri((c) =>
      c.command.endsWith("|stage") ? { path: "/cache/tvs-share/1/report.pdf" } : { completed: true },
    );
    const r = await share({
      title: "Report",
      text: "This week",
      files: [
        { data: new Uint8Array([7]), name: "report.pdf", type: "application/pdf" },
        { path: "/cache/tvs-pick/1/0/a.jpg" },
      ],
    });
    expect(r).toEqual({ completed: true });
    expect(calls.map((c) => c.command)).toEqual(["plugin:tvs-share|stage", "plugin:tvs-share|share"]);
    expect(calls[0].headers).toEqual({ "x-tvs-name": "report.pdf" });
    expect(calls[1].args).toEqual({
      title: "Report",
      text: "This week",
      url: null,
      files: [
        { path: "/cache/tvs-share/1/report.pdf", type: "application/pdf" },
        { path: "/cache/tvs-pick/1/0/a.jpg", type: null },
      ],
    });
  });

  it("needs something to share", async () => {
    fakeTauri();
    expect(await share({}).catch((x: unknown) => x)).toMatchObject({ code: "BAD_INPUT" });
  });
});

describe("open", () => {
  it("sends an http or https address to the plugin", async () => {
    const calls = fakeTauri(() => ({}));
    await openUrl("https://example.test/a?b=c&d=e");
    await openUrl("HTTP://example.test");
    expect(calls).toEqual([
      { command: "plugin:tvs-open|open_url", args: { url: "https://example.test/a?b=c&d=e" }, headers: undefined },
      { command: "plugin:tvs-open|open_url", args: { url: "HTTP://example.test" }, headers: undefined },
    ]);
  });

  it("refuses any other address before it reaches the app", async () => {
    const calls = fakeTauri(() => ({}));
    for (const url of [
      "file:///etc/hosts",
      "javascript:alert(1)",
      "intent://x#Intent;end",
      "https://",
      "https:///a",
      "https://a.test/ b",
      "",
    ]) {
      expect(isWebAddress(url)).toBe(false);
      expect(await openUrl(url).catch((x: unknown) => x)).toMatchObject({ code: "BAD_INPUT" });
    }
    expect(calls).toEqual([]);
  });

  it("names the plugin when the app was built without it", async () => {
    fakeTauri(() => new Error("plugin tvs-open not found"));
    const e = await openUrl("https://example.test").catch((x: unknown) => x);
    expect(e).toMatchObject({ code: "NOT_INCLUDED" });
    expect((e as Error).message).toContain('add "open" to plugins in tvs.config.ts');
  });
});

describe("pick", () => {
  const picked = [{ path: "/cache/tvs-pick/1/0/a.png", name: "a.png", type: "image/png", size: 3 }];

  it("passes the picker's options and returns the copies", async () => {
    const calls = fakeTauri(() => picked);
    expect(await pickFiles({ multiple: true, types: ["application/pdf", ".csv"] })).toEqual(picked);
    expect(await pickMedia({ kind: "video" })).toEqual(picked);
    expect(calls.map((c) => [c.command, c.args])).toEqual([
      ["plugin:tvs-pick|pick_files", { multiple: true, types: ["application/pdf", ".csv"] }],
      ["plugin:tvs-pick|pick_media", { kind: "video", multiple: false }],
    ]);
  });

  it("reads a picked file's bytes, as an ArrayBuffer or a list of numbers", async () => {
    const calls = fakeTauri((c) => (c.command.endsWith("|read") ? new Uint8Array([1, 2, 3]).buffer : null));
    expect(Array.from(await readPicked(picked[0]))).toEqual([1, 2, 3]);
    expect(calls[0].args).toEqual({ path: "/cache/tvs-pick/1/0/a.png" });
    fakeTauri(() => [4, 5]);
    expect(Array.from(await readPicked("/cache/tvs-pick/1/0/a.png"))).toEqual([4, 5]);
    const url = await pickedUrl(picked[0]);
    expect(url).toMatch(/^blob:/);
    URL.revokeObjectURL(url);
    const clear = fakeTauri(() => null);
    await clearPicked();
    expect(clear[0].command).toBe("plugin:tvs-pick|clear");
  });
});
