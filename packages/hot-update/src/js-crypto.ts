// The JavaScript crypto fallback, for engines or pages without crypto.subtle:
// import { jsCrypto } from "@js-stack/hot-update/js-crypto". It needs no BigInt, so it runs on Chrome 53 too.
import type { HotCrypto } from "./crypto";
import { fromBase64Url, toHex } from "./crypto";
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

// 256-bit numbers are 11 limbs of 24 bits, the lowest first: a product of two limbs and what is added to it
// stays below 2^53, so plain numbers hold it exactly, on every engine (no BigInt, which Chrome 53 lacks).
type Num = number[];
const L = 11;
const BASE = 0x1000000;
const LOW = 0xffffff;

/** The number in up to 32 bytes, the highest first. */
function fromBytes(b: Uint8Array): Num {
  const out: Num = [];
  for (let i = 0; i < L; i++) {
    const at = b.length - 1 - 3 * i;
    out.push(b[at] | (b[at - 1] << 8) | (b[at - 2] << 16));
  }
  return out;
}

const fromHex = (hex: string): Num => fromBytes(new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16))));

function isLess(a: Num, b: Num): boolean {
  for (let i = L - 1; i >= 0; i--) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

const isZero = (a: Num) => a.every((limb) => !limb);
const equal = (a: Num, b: Num) => a.every((limb, i) => limb === b[i]);

/** `a + sign * b`, with what is left over the highest limb dropped. */
function combine(a: Num, b: Num, sign: number): Num {
  const out: Num = [];
  let carry = 0;
  for (let i = 0; i < L; i++) {
    const v = a[i] + sign * b[i] + carry;
    out.push(v & LOW);
    carry = v >> 24;
  }
  return out;
}

/**
 * `a * b / 2^264 mod m` (Montgomery), with `k` = -1/m modulo 2^24. One of the two may be any number of 256
 * bits. A function of its own, not one per field: nearly all of the time goes here, and old engines compile it once.
 */
function multiply(a: Num, b: Num, m: Num, k: number): Num {
  const t: Num = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < L; i++) {
    const x = a[i];
    let v = t[0] + x * b[0];
    const u = Math.imul(v - ((v / BASE) | 0) * BASE, k) & LOW;
    let carry = (v + u * m[0]) / BASE;
    for (let j = 1; j < L; j++) {
      v = t[j] + x * b[j] + u * m[j] + carry;
      carry = (v / BASE) | 0; // below 2^26
      t[j - 1] = v - carry * BASE;
    }
    t[L - 1] = carry;
  }
  return isLess(t, m) ? t : combine(t, m, -1);
}

/**
 * Arithmetic modulo an odd `m` of 256 bits, in Montgomery form (`a` is kept as `a * 2^264 mod m`): a product
 * needs no division. Every number in and out is below `m`.
 */
function field(m: Num) {
  // -1/m modulo 2^24, by Newton's method (each step doubles the bits that are right).
  let inv = 1;
  for (let i = 0; i < 5; i++) inv = Math.imul(inv, 2 - Math.imul(m[0], inv));
  const k = -inv & LOW;

  const add = (a: Num, b: Num) => {
    const sum = combine(a, b, 1);
    return isLess(sum, m) ? sum : combine(sum, m, -1);
  };
  const sub = (a: Num, b: Num) => (isLess(a, b) ? combine(combine(a, m, 1), b, -1) : combine(a, b, -1));
  const mul = (a: Num, b: Num) => multiply(a, b, m, k);
  // 2^264 mod m (1 in Montgomery form), then 2^528 mod m, which brings a number into the form.
  let one: Num = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 264; i++) one = add(one, one);
  let square = one;
  for (let i = 0; i < 264; i++) square = add(square, square);
  return {
    m,
    one,
    add,
    sub,
    mul,
    /** Into Montgomery form. */
    into: (a: Num) => mul(a, square),
    /** `1 / a`, both in Montgomery form: `a^(m - 2)` (Fermat; `m` is a prime). */
    inverse(a: Num): Num {
      const e = combine(m, [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], -1);
      let r = one;
      for (let i = 255; i >= 0; i--) {
        r = mul(r, r);
        if (bit(e, i)) r = mul(r, a);
      }
      return r;
    },
  };
}

const bit = (a: Num, i: number) => (a[(i / 24) | 0] >> (i % 24)) & 1;

// P-256 (secp256r1): y^2 = x^3 - 3x + b over the prime field p, group order n, base point G.
function makeCurve() {
  const p = field(fromHex("ffffffff00000001000000000000000000000000ffffffffffffffffffffffff"));
  return {
    p,
    n: field(fromHex("ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551")),
    b: p.into(fromHex("5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b")),
    gx: p.into(fromHex("6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296")),
    gy: p.into(fromHex("4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5")),
  };
}
let curve: ReturnType<typeof makeCurve> | undefined;
type Field = ReturnType<typeof field>;

// A point in Jacobian coordinates (X/Z^2, Y/Z^3), in Montgomery form; Z = 0 is the point at infinity.
type Point = [Num, Num, Num];

function double({ add, sub, mul }: Field, [x, y, z]: Point): Point {
  const twice = (a: Num) => add(a, a);
  const yy = mul(y, y);
  const s = twice(twice(mul(x, yy)));
  const zz = mul(z, z);
  const t = mul(sub(x, zz), add(x, zz));
  const m = add(twice(t), t);
  const x3 = sub(mul(m, m), twice(s));
  const y3 = sub(mul(m, sub(s, x3)), twice(twice(twice(mul(yy, yy)))));
  return [x3, y3, twice(mul(y, z))];
}

function addPoints(f: Field, p: Point, q: Point): Point {
  if (isZero(p[2])) return q;
  if (isZero(q[2])) return p;
  const { sub, mul } = f;
  const z1z1 = mul(p[2], p[2]);
  const z2z2 = mul(q[2], q[2]);
  const u1 = mul(p[0], z2z2);
  const s1 = mul(mul(p[1], q[2]), z2z2);
  const h = sub(mul(q[0], z1z1), u1);
  const r = sub(mul(mul(q[1], p[2]), z1z1), s1);
  // The same x: the same point, or its opposite (h = 0 then makes Z = 0 below).
  if (isZero(h) && isZero(r)) return double(f, p);
  const hh = mul(h, h);
  const hhh = mul(h, hh);
  const v = mul(u1, hh);
  const x3 = sub(sub(mul(r, r), hhh), f.add(v, v));
  return [x3, sub(mul(r, sub(v, x3)), mul(s1, hhh)), mul(mul(p[2], q[2]), h)];
}

/**
 * Checks an ECDSA P-256 / SHA-256 signature (`r` and `s`, 32 bytes each) in JavaScript. Public
 * data only, so it does not need to run in constant time.
 */
export function verifyP256(key: PublicKeyJwk, signature: Uint8Array, data: Uint8Array): boolean {
  if (key.kty !== "EC" || key.crv !== "P-256" || signature.length !== 64) return false;
  const { p, n, b, gx, gy } = (curve ||= makeCurve());
  const kx = fromBase64Url(key.x);
  const ky = fromBase64Url(key.y);
  if (kx.length !== 32 || ky.length !== 32) return false;
  let qx = fromBytes(kx);
  let qy = fromBytes(ky);
  if (!isLess(qx, p.m) || !isLess(qy, p.m)) return false;
  qx = p.into(qx);
  qy = p.into(qy);
  // The key must be on the curve: y^2 = (x^2 - 3)x + b.
  const three = p.add(p.add(p.one, p.one), p.one);
  if (!equal(p.mul(qy, qy), p.add(p.mul(p.sub(p.mul(qx, qx), three), qx), b))) return false;
  const r = fromBytes(signature.subarray(0, 32));
  const s = fromBytes(signature.subarray(32));
  if (isZero(r) || !isLess(r, n.m) || isZero(s) || !isLess(s, n.m)) return false;
  // One factor in Montgomery form and one not: the product is the plain number.
  const w = n.inverse(n.into(s));
  const u1 = n.mul(fromBytes(sha256(data)), w);
  const u2 = n.mul(r, w);
  // u1*G + u2*Q in one pass (Shamir's trick).
  const g: Point = [gx, gy, p.one];
  const q: Point = [qx, qy, p.one];
  const points = [undefined, g, q, addPoints(p, g, q)];
  let sum: Point = [p.one, p.one, fromBytes(new Uint8Array(0))];
  for (let i = 255; i >= 0; i--) {
    sum = double(p, sum);
    const point = points[bit(u1, i) + 2 * bit(u2, i)];
    if (point) sum = addPoints(p, sum, point);
  }
  if (isZero(sum[2])) return false;
  // x = X/Z^2 is below p; r is x mod n, so x is r, or r + n when that is below p.
  const zz = p.mul(sum[2], sum[2]);
  const is = (x: Num) => isLess(x, p.m) && equal(p.mul(p.into(x), zz), sum[0]);
  return is(r) || is(combine(r, n.m, 1));
}

/** A {@link HotCrypto} in JavaScript: SHA-256 and ECDSA P-256 verification without `crypto.subtle`, on any engine. */
export const jsCrypto: HotCrypto = {
  name: "js",
  sha256: (data) => Promise.resolve(toHex(sha256(data))),
  verify: async (key, signature, data) => verifyP256(key, signature, data),
};
