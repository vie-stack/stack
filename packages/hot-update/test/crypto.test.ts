import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
} from "node:crypto";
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
    for (let i = 0; i < 40; i++) {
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

  it("agrees with Node on the cases the curve's formulas have exceptions for", () => {
    const hex = (text: string) => new Uint8Array(Buffer.from(text, "hex"));
    const b64 = (text: string) => Buffer.from(text, "hex").toString("base64url");
    const node = (jwk: PublicKeyJwk, sig: Uint8Array, data: Uint8Array) =>
      verify("sha256", data, { key: createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" }, sig);
    const gx = "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296";
    const gy = "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5";
    const minusGy = "b01cbd1c01e58065711814b583f061e9d431cca994cea1313449bf97c840ae0a";
    const n = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");
    // The key is G itself (G + Q doubles) or -G (G + Q is the point at infinity).
    for (const [d, y] of [
      [BigInt(1), gy],
      [n - BigInt(1), minusGy],
    ] as const) {
      const jwk: PublicKeyJwk = { kty: "EC", crv: "P-256", x: b64(gx), y: b64(y) };
      const key = createPrivateKey({ key: { ...jwk, d: b64(d.toString(16).padStart(64, "0")) }, format: "jwk" });
      for (let i = 0; i < 20; i++) {
        const data = new Uint8Array(randomBytes(40));
        const sig = new Uint8Array(sign("sha256", data, { key, dsaEncoding: "ieee-p1363" }));
        expect(node(jwk, sig, data)).toBe(true);
        expect(verifyP256(jwk, sig, data)).toBe(true);
        sig[63] ^= 1;
        expect(verifyP256(jwk, sig, data)).toBe(false);
      }
    }
    // The point's x is over the group order: r is x - n (a vector of Project Wycheproof).
    const jwk: PublicKeyJwk = {
      kty: "EC",
      crv: "P-256",
      x: b64("0ad99500288d466940031d72a9f5445a4d43784640855bf0a69874d2de5fe103"),
      y: b64("c5011e6ef2c42dcd50d5d3d29f99ae6eba2c80c9244f4c5422f0979ff0c3ba5e"),
    };
    const s = "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc63254e";
    const data = hex("313233343030");
    const small = hex("000000000000000000000000000000004319055358e8617b0c46353d039cdaab" + s);
    expect(node(jwk, small, data)).toBe(true);
    expect(verifyP256(jwk, small, data)).toBe(true);
    // The same x not reduced: out of range.
    const large = hex("ffffffff00000001000000000000000000000000fffffffffffffffffffffffc" + s);
    expect(node(jwk, large, data)).toBe(false);
    expect(verifyP256(jwk, large, data)).toBe(false);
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
