import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { webCrypto, type PublicKeyJwk } from "@js-stack/hot-update";
import { jsCrypto, sha256, verifyP256 } from "@js-stack/hot-update/js-crypto";

function nodeKey() {
  const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = pair.publicKey.export({ format: "jwk" }) as PublicKeyJwk;
  const signRaw = (data: Uint8Array) =>
    new Uint8Array(sign("sha256", data, { key: pair.privateKey, dsaEncoding: "ieee-p1363" }));
  return { jwk: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y } as PublicKeyJwk, sign: signRaw };
}

describe("SHA-256 in JavaScript", () => {
  it("matches Node for empty, block-edge and large inputs", () => {
    for (const size of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 100_000]) {
      const data = new Uint8Array(randomBytes(size));
      const expected = createHash("sha256").update(data).digest("hex");
      expect(Buffer.from(sha256(data)).toString("hex"), `size ${size}`).toBe(expected);
    }
  });
});

describe("ECDSA P-256 verification", () => {
  it("jsCrypto accepts signatures made by Node and refuses changed data or signatures", async () => {
    for (let i = 0; i < 12; i++) {
      const key = nodeKey();
      const data = new Uint8Array(randomBytes(1 + i * 37));
      const sig = key.sign(data);
      expect(verifyP256(key.jwk, sig, data)).toBe(true);
      const changed = data.slice();
      changed[0] ^= 1;
      expect(verifyP256(key.jwk, sig, changed)).toBe(false);
      const badSig = sig.slice();
      badSig[40] ^= 1;
      expect(verifyP256(key.jwk, badSig, data)).toBe(false);
      expect(verifyP256(nodeKey().jwk, sig, data)).toBe(false);
    }
  });

  it("refuses out-of-range signatures and keys off the curve", () => {
    const key = nodeKey();
    const data = new Uint8Array([1, 2, 3]);
    expect(verifyP256(key.jwk, new Uint8Array(64), data)).toBe(false);
    expect(verifyP256(key.jwk, new Uint8Array(64).fill(255), data)).toBe(false);
    expect(verifyP256({ ...key.jwk, y: key.jwk.x }, key.sign(data), data)).toBe(false);
    expect(verifyP256(key.jwk, key.sign(data).subarray(0, 63), data)).toBe(false);
  });

  it("webCrypto and jsCrypto agree", async () => {
    const web = webCrypto()!;
    expect(web.name).toBe("webcrypto");
    const key = nodeKey();
    const data = new TextEncoder().encode('{"app":"hello"}');
    const sig = key.sign(data);
    expect(await web.verify(key.jwk, sig, data)).toBe(true);
    expect(await jsCrypto.verify(key.jwk, sig, data)).toBe(true);
    expect(await web.sha256(data)).toBe(await jsCrypto.sha256(data));
  });
});
