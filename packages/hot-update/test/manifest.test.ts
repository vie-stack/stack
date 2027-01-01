import { describe, expect, it } from "vitest";
import {
  HotUpdateError,
  MANIFEST_FORMAT,
  storedName,
  verifyManifest,
  webCrypto,
  type ChannelRelease,
} from "@js-stack/hot-update";
import { jsCrypto } from "@js-stack/hot-update/js-crypto";
import { signPayload } from "@js-stack/hot-update/node";
import { testKey } from "./fixtures";

const key = testKey("k1");
const crypto = webCrypto()!;

function release(over: Partial<ChannelRelease> = {}): ChannelRelease {
  return {
    app: "hello",
    version: "2.0.0",
    builtAt: "2026-12-01T00:00:00.000Z",
    entry: "mf-manifest.json",
    remoteEntry: "remoteEntry.js",
    shared: [],
    files: [
      { path: "mf-manifest.json", sha256: "a".repeat(64), size: 10, type: "application/json" },
      {
        path: "remoteEntry.js",
        sha256: "b".repeat(64),
        size: 20,
        type: "text/javascript",
        links: [["s", 0, 5, "mf-manifest.json"]],
      },
    ],
    channel: "production",
    seq: 1,
    rollout: 100,
    killSwitch: false,
    ...over,
  };
}

const signed = (r: ChannelRelease, k = key) => JSON.stringify(signPayload(JSON.stringify(r), k.privateKey, k.keyId));
const opts = { publicKeys: key.publicKeys, crypto, app: "hello", channel: "production" };

async function fails(text: string, code: string, message: RegExp, o = opts) {
  const error = await verifyManifest(text, o).catch((e) => e);
  expect(error).toBeInstanceOf(HotUpdateError);
  expect(error.code).toBe(code);
  expect(error.message).toMatch(message);
}

describe("verifyManifest", () => {
  it("returns the release of a manifest signed with a trusted key", async () => {
    const r = await verifyManifest(signed(release()), opts);
    expect(r.version).toBe("2.0.0");
    expect(r.files).toHaveLength(2);
    expect(JSON.parse(signed(release())).format).toBe(MANIFEST_FORMAT);
  });

  it("works with the JavaScript crypto too", async () => {
    expect((await verifyManifest(signed(release()), { ...opts, crypto: jsCrypto })).version).toBe("2.0.0");
  });

  it("takes the names of the files, and refuses one that is no plain file name or stands for two contents", async () => {
    const [a, b] = release().files;
    const named = (x?: string, y?: string, over = {}) =>
      signed(
        release({
          files: [
            { ...a, name: x },
            { ...b, ...over, name: y },
          ],
        }),
      );
    const r = await verifyManifest(named("mf-manifest-1f0c2a9b.json", "hls-3aY0_cgp.js"), opts);
    expect(r.files.map(storedName)).toEqual(["mf-manifest-1f0c2a9b.json", "hls-3aY0_cgp.js"]);
    expect((await verifyManifest(named("a.js"), opts)).files.map(storedName)).toEqual(["a.js", "b".repeat(64) + ".js"]);
    // The same content may have one name twice.
    expect((await verifyManifest(named("a.js", "a.js", { sha256: a.sha256 }), opts)).files).toHaveLength(2);
    const bad = [
      "",
      ".",
      "..",
      "a/b.js",
      "/a.js",
      "a\\b.js",
      "../a.js",
      "a..js",
      ".a.js",
      "a.js?x",
      "a.js#x",
      "%2e.js",
    ];
    for (const name of [...bad, "https://evil.test/a.js", "data:a", "c:a.js", "a b.js", "a.js\n", "é.js"])
      await fails(named(undefined, name), "BAD_MANIFEST", /"remoteEntry\.js" has the name/);
    for (const [x, y] of [
      ["a.js", "a.js"],
      ["A-1.js", "a-1.JS"],
      ["b".repeat(64) + ".js", undefined],
    ])
      await fails(named(x, y), "BAD_MANIFEST", /two files have the name/);
  });

  it("refuses a payload changed after signing", async () => {
    const s = JSON.parse(signed(release()));
    s.payload = s.payload.replace('"rollout":100', '"rollout":99');
    await fails(JSON.stringify(s), "BAD_SIGNATURE", /does not match its content \(key "k1"\)/);
  });

  it("refuses a key the app does not trust, and accepts either key during a rotation", async () => {
    const other = testKey("k2");
    await fails(
      signed(release(), other),
      "BAD_SIGNATURE",
      /signed with key "k2", which this app does not trust \(it knows: k1\)/,
    );
    const both = { ...opts, publicKeys: { ...key.publicKeys, ...other.publicKeys } };
    expect((await verifyManifest(signed(release(), other), both)).version).toBe("2.0.0");
    // A known key id with another key's signature.
    const forged = JSON.parse(signed(release(), other));
    forged.keyId = "k1";
    await fails(JSON.stringify(forged), "BAD_SIGNATURE", /does not match/);
  });

  it("refuses another app, another channel, another format and broken JSON", async () => {
    await fails(signed(release({ app: "news" })), "BAD_MANIFEST", /is for mini app "news"/);
    await fails(
      signed(release({ channel: "beta" })),
      "BAD_MANIFEST",
      /fetched for channel "production" .* is for channel "beta"/,
    );
    const s = JSON.parse(signed(release()));
    s.format = "other/9";
    await fails(JSON.stringify(s), "BAD_MANIFEST", /has format "other\/9"; this client reads "js-stack-hot-update\/1"/);
    await fails("<html>", "BAD_MANIFEST", /is not JSON/);
  });

  it("refuses unsafe paths, bad hashes, links outside the release and a missing entry", async () => {
    const f = release().files;
    await fails(
      signed(release({ files: [{ ...f[0], path: "../x.js" }, f[1]] })),
      "BAD_MANIFEST",
      /a file has the path "..\/x.js"/,
    );
    await fails(
      signed(release({ files: [{ ...f[0], path: "/abs.js" }, f[1]] })),
      "BAD_MANIFEST",
      /the path "\/abs.js"/,
    );
    await fails(signed(release({ files: [{ ...f[0], sha256: "xyz" }, f[1]] })), "BAD_MANIFEST", /has no SHA-256/);
    await fails(
      signed(release({ files: [f[0], { ...f[1], links: [["s", 0, 5, "other.js"]] }] })),
      "BAD_MANIFEST",
      /"remoteEntry.js" points at "other.js", which is not one of its files/,
    );
    await fails(
      signed(release({ remoteEntry: "nope.js" })),
      "BAD_MANIFEST",
      /remote entry "nope.js" is not one of its files/,
    );
    await fails(signed(release({ rollout: 150 })), "BAD_MANIFEST", /"rollout" is not 0 to 100/);
  });
});
