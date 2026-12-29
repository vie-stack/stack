// The JavaScript crypto fallback, for engines or pages without crypto.subtle:
// import { jsCrypto } from "@js-stack/hot-update/js-crypto". The signature check needs BigInt (Chromium
// 67 and newer); importing this file does not, so an older engine with crypto.subtle may import it.
import type { HotCrypto } from "./crypto";
import { fromBase64Url, toHex } from "./crypto";
import { HotUpdateError } from "./errors";
import type { PublicKeyJwk } from "./signed-types";

const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
];

/** SHA-256 of the bytes, in JavaScript. */
export function sha256(data: Uint8Array): Uint8Array {
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const length = data.length;
  const blocks = Math.ceil((length + 9) / 64);
  const msg = new Uint8Array(blocks * 64);
  msg.set(data);
  msg[length] = 0x80;
  const bits = length * 8;
  const view = new DataView(msg.buffer);
  view.setUint32(msg.length - 8, Math.floor(bits / 0x100000000));
  view.setUint32(msg.length - 4, bits >>> 0);
  const w = new Int32Array(64);
  for (let b = 0; b < blocks; b++) {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(b * 64 + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15];
      const c = w[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((c >>> 17) | (c << 15)) ^ ((c >>> 19) | (c << 13)) ^ (c >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, bb, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & bb) ^ (a & c) ^ (bb & c);
      const t2 = (S0 + maj) | 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = bb;
      bb = a;
      a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0;
    h[1] = (h[1] + bb) | 0;
    h[2] = (h[2] + c) | 0;
    h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0;
    h[5] = (h[5] + f) | 0;
    h[6] = (h[6] + g) | 0;
    h[7] = (h[7] + hh) | 0;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, h[i] >>> 0);
  return out;
}

// P-256 (secp256r1): y^2 = x^3 - 3x + b over the prime field P, group order N, base point G.
// Set by `constants()` at the first check, not when the module is read: an engine without BigInt
// (Chrome 53) must be able to import it.
let P: bigint;
let N: bigint;
let B: bigint;
let GX: bigint;
let GY: bigint;
let ZERO: bigint;
let ONE: bigint;
let TWO: bigint;
let THREE: bigint;
let FOUR: bigint;
let EIGHT: bigint;

/** Makes the constants above once. Throws `NO_CRYPTO` where the engine has no `BigInt`. */
function constants(): void {
  if (P) return;
  if (typeof BigInt === "undefined") {
    throw new HotUpdateError(
      "NO_CRYPTO",
      "The signature cannot be checked: this engine has no BigInt, which jsCrypto needs (Chromium 67 and newer). " +
        "Pass crypto: webCrypto() || jsCrypto, so that crypto.subtle is used where there is one.",
    );
  }
  N = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");
  B = BigInt("0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b");
  GX = BigInt("0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296");
  GY = BigInt("0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5");
  ZERO = BigInt(0);
  ONE = BigInt(1);
  TWO = BigInt(2);
  THREE = BigInt(3);
  FOUR = BigInt(4);
  EIGHT = BigInt(8);
  P = BigInt("0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff");
}

// A point in Jacobian coordinates (X/Z^2, Y/Z^3); Z = 0 is the point at infinity.
type Point = [bigint, bigint, bigint];

const mod = (a: bigint, m: bigint) => {
  const r = a % m;
  return r < ZERO ? r + m : r;
};

// a^-1 mod m, by the extended Euclidean algorithm.
function inverse(a: bigint, m: bigint): bigint {
  let r0 = mod(a, m);
  let r1 = m;
  let x0 = ONE;
  let x1 = ZERO;
  while (r1 !== ZERO) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [x0, x1] = [x1, x0 - q * x1];
  }
  return mod(x0, m);
}

function double([x, y, z]: Point): Point {
  if (y === ZERO || z === ZERO) return [ZERO, ONE, ZERO];
  const yy = mod(y * y, P);
  const s = mod(FOUR * x * yy, P);
  const zz = mod(z * z, P);
  const m = mod(THREE * (x - zz) * (x + zz), P);
  const x3 = mod(m * m - TWO * s, P);
  const y3 = mod(m * (s - x3) - EIGHT * yy * yy, P);
  const z3 = mod(TWO * y * z, P);
  return [x3, y3, z3];
}

function add(p: Point, q: Point): Point {
  if (p[2] === ZERO) return q;
  if (q[2] === ZERO) return p;
  const z1z1 = mod(p[2] * p[2], P);
  const z2z2 = mod(q[2] * q[2], P);
  const u1 = mod(p[0] * z2z2, P);
  const u2 = mod(q[0] * z1z1, P);
  const s1 = mod(p[1] * q[2] * z2z2, P);
  const s2 = mod(q[1] * p[2] * z1z1, P);
  if (u1 === u2) return s1 === s2 ? double(p) : [ZERO, ONE, ZERO];
  const h = mod(u2 - u1, P);
  const r = mod(s2 - s1, P);
  const hh = mod(h * h, P);
  const hhh = mod(h * hh, P);
  const v = mod(u1 * hh, P);
  const x3 = mod(r * r - hhh - TWO * v, P);
  const y3 = mod(r * (v - x3) - s1 * hhh, P);
  const z3 = mod(p[2] * q[2] * h, P);
  return [x3, y3, z3];
}

// u1*G + u2*Q in one pass (Shamir's trick).
function twoMul(u1: bigint, g: Point, u2: bigint, q: Point): Point {
  const gq = add(g, q);
  let r: Point = [ZERO, ONE, ZERO];
  const bits = Math.max(u1.toString(2).length, u2.toString(2).length);
  for (let i = bits - 1; i >= 0; i--) {
    r = double(r);
    const bit = BigInt(i);
    const a = (u1 >> bit) & ONE;
    const b = (u2 >> bit) & ONE;
    if (a && b) r = add(r, gq);
    else if (a) r = add(r, g);
    else if (b) r = add(r, q);
  }
  return r;
}

function toBig(bytes: Uint8Array): bigint {
  return bytes.length ? BigInt("0x" + toHex(bytes)) : ZERO;
}

/**
 * Checks an ECDSA P-256 / SHA-256 signature (`r` and `s`, 32 bytes each) in JavaScript. Public
 * data only, so it does not need to run in constant time. Throws a {@link HotUpdateError}
 * (`NO_CRYPTO`) where the engine has no `BigInt`: it never takes a signature it cannot check.
 */
export function verifyP256(key: PublicKeyJwk, signature: Uint8Array, data: Uint8Array): boolean {
  constants();
  if (key.kty !== "EC" || key.crv !== "P-256" || signature.length !== 64) return false;
  const qx = toBig(fromBase64Url(key.x));
  const qy = toBig(fromBase64Url(key.y));
  if (qx >= P || qy >= P) return false;
  // The key must be on the curve.
  if (mod(qy * qy - (qx * qx * qx - THREE * qx + B), P) !== ZERO) return false;
  const r = toBig(signature.subarray(0, 32));
  const s = toBig(signature.subarray(32));
  if (r <= ZERO || r >= N || s <= ZERO || s >= N) return false;
  const e = toBig(sha256(data));
  const w = inverse(s, N);
  const u1 = mod(e * w, N);
  const u2 = mod(r * w, N);
  const [x, , z] = twoMul(u1, [GX, GY, ONE], u2, [qx, qy, ONE]);
  if (z === ZERO) return false;
  const zi = inverse(z, P);
  const ax = mod(x * zi * zi, P);
  return mod(ax, N) === r;
}

/**
 * A {@link HotCrypto} in JavaScript: SHA-256 and ECDSA P-256 verification without `crypto.subtle`.
 * `verify` rejects with `NO_CRYPTO` where the engine has no `BigInt`; updates are then off.
 */
export const jsCrypto: HotCrypto = {
  name: "js",
  sha256: (data) => Promise.resolve(toHex(sha256(data))),
  verify: async (key, signature, data) => verifyP256(key, signature, data),
};
