import type { PublicKeyJwk } from "./signed-types";

/**
 * The two operations hot-update needs: SHA-256 of a file, and an ECDSA P-256 (SHA-256) signature
 * check. {@link webCrypto} uses the engine's `crypto.subtle`; `jsCrypto` from
 * `@js-stack/hot-update/js-crypto` does it in JavaScript, for engines or pages without it.
 */
export interface HotCrypto {
  /** A name for logs (`"webcrypto"`, `"js"`). */
  name: string;
  /** SHA-256 of the bytes, lowercase hex. */
  sha256(data: Uint8Array): Promise<string>;
  /** Whether `signature` (`r` and `s`, 32 bytes each) signs `data` with `key`. */
  verify(key: PublicKeyJwk, signature: Uint8Array, data: Uint8Array): Promise<boolean>;
}

type Subtle = {
  digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer>;
  importKey(format: "jwk", key: object, algorithm: object, extractable: boolean, usages: string[]): Promise<unknown>;
  verify(algorithm: object, key: unknown, signature: Uint8Array, data: Uint8Array): Promise<boolean>;
};

/**
 * The engine's `crypto.subtle`, or `undefined` when there is none (Chromium has it only in secure
 * contexts: `https:`, `localhost` and `file:` pages).
 */
export function webCrypto(): HotCrypto | undefined {
  const c = typeof crypto !== "undefined" ? (crypto as unknown as { subtle?: Subtle }) : undefined;
  const subtle = c && c.subtle;
  if (!subtle) return undefined;
  const keys = new Map<string, Promise<unknown>>();
  return {
    name: "webcrypto",
    async sha256(data) {
      return toHex(new Uint8Array(await subtle.digest("SHA-256", data)));
    },
    async verify(key, signature, data) {
      const id = key.x + "." + key.y;
      let imported = keys.get(id);
      if (!imported) {
        const jwk = { kty: "EC", crv: "P-256", x: key.x, y: key.y, ext: true };
        imported = subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
        keys.set(id, imported);
      }
      return subtle.verify({ name: "ECDSA", hash: "SHA-256" }, await imported, signature, data);
    },
  };
}

/** Lowercase hex of the bytes. */
export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
  return out;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Decodes base64url (or base64) without padding rules. Throws on a character outside the alphabet. */
export function fromBase64Url(text: string): Uint8Array {
  const clean = text.replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let o = 0;
  for (let i = 0; i < clean.length; i++) {
    const v = B64.indexOf(clean[i]);
    if (v < 0) throw new Error(`Not base64url: "${clean[i]}"`);
    value = (value << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (value >> bits) & 0xff;
    }
  }
  return out.subarray(0, o);
}

/** UTF-8 bytes of a string. */
export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}
