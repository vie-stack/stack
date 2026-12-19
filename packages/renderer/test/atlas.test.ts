import { describe, expect, test } from "vitest";
import { ShelfPacker, TextureCache } from "@js-stack/renderer";

describe("ShelfPacker", () => {
  test("packs rectangles of a height on one shelf and opens a new shelf for taller ones", () => {
    const p = new ShelfPacker(100, 100);
    expect(p.alloc(40, 20)).toEqual({ x: 0, y: 0, w: 40, h: 20 });
    expect(p.alloc(40, 20)).toEqual({ x: 40, y: 0, w: 40, h: 20 });
    // No room on the first shelf's right: a new shelf.
    expect(p.alloc(40, 20)).toEqual({ x: 0, y: 20, w: 40, h: 20 });
    // Much taller: its own shelf.
    expect(p.alloc(30, 50)).toEqual({ x: 0, y: 40, w: 30, h: 50 });
    expect(p.alloc(30, 50)).toEqual({ x: 30, y: 40, w: 30, h: 50 });
    expect(p.alloc(10, 20)).toEqual({ x: 80, y: 0, w: 10, h: 20 });
    expect(p.alloc(200, 10)).toBeUndefined();
  });

  test("a freed rectangle leaves a hole its shelf reuses", () => {
    const p = new ShelfPacker(100, 20);
    const a = p.alloc(30, 20)!;
    p.alloc(30, 20);
    p.alloc(30, 20);
    expect(p.alloc(30, 20)).toBeUndefined();
    p.free(a);
    expect(p.alloc(20, 20)).toEqual({ x: 0, y: 0, w: 20, h: 20 });
    expect(p.alloc(10, 20)).toEqual({ x: 20, y: 0, w: 10, h: 20 });
    expect(p.alloc(10, 20)).toEqual({ x: 90, y: 0, w: 10, h: 20 });
  });

  test("a shelf is reused once all its rectangles are freed", () => {
    const p = new ShelfPacker(100, 40);
    const a = p.alloc(60, 20)!;
    const b = p.alloc(60, 20)!;
    expect(p.alloc(60, 20)).toBeUndefined();
    p.free(a);
    // Freed, and the shelf was not the last: its space comes back as a whole shelf.
    expect(p.alloc(60, 20)).toEqual({ x: 0, y: 0, w: 60, h: 20 });
    p.free(b);
    expect(p.live).toBe(1);
  });
});

function setup(budget: number, pageSize = 100) {
  const made: string[] = [];
  let n = 0;
  const cache = new TextureCache<string>(
    {
      create: (w, h) => {
        const t = `t${++n}:${w}x${h}`;
        made.push("+" + t);
        return t;
      },
      delete: (t) => void made.push("-" + t),
    },
    { pageSize, budget, bytesPerPixel: 1, padding: 0 },
  );
  return { cache, made };
}

describe("TextureCache", () => {
  test("a page is marked reused once an entry left it (its padding then holds old texels)", () => {
    const { cache } = setup(Infinity);
    const a = cache.add("a", 40, 40, 1);
    cache.add("b", 40, 40, 1);
    expect(a.page.reused).toBeFalsy();
    cache.evict(a);
    expect(cache.add("c", 40, 40, 2).page.reused).toBe(true);
  });

  test("entries share an atlas page; big ones get their own page", () => {
    const { cache, made } = setup(Infinity);
    const a = cache.add("a", 40, 40, 1);
    const b = cache.add("b", 40, 40, 1);
    expect(a.page).toBe(b.page);
    const big = cache.add("big", 80, 30, 1);
    expect(big.page).not.toBe(a.page);
    expect(big.page.packer).toBeUndefined();
    expect(made).toEqual(["+t1:100x100", "+t2:80x30"]);
    expect(cache.bytes).toBe(100 * 100 + 80 * 30);
  });

  test("pageHeight: shorter shared pages (text); a taller entry gets its own page", () => {
    const made: string[] = [];
    const cache = new TextureCache<string>(
      { create: (w, h) => (made.push(`+${w}x${h}`), `${w}x${h}`), delete: () => {} },
      { pageSize: 100, pageHeight: 25, budget: Infinity, bytesPerPixel: 1, padding: 1 },
    );
    const a = cache.add("a", 40, 20, 1);
    expect(cache.add("b", 40, 20, 1).page).toBe(a.page);
    // A third line does not fit beside them (2 x 42 + 42 > 100): a second short page.
    expect(cache.add("c", 40, 20, 1).page).not.toBe(a.page);
    // 24 + 2 padding is taller than the page: its own page.
    expect(cache.add("tall", 30, 24, 1).page.packer).toBeUndefined();
    expect(made).toEqual(["+100x25", "+100x25", "+30x24"]);
    expect(cache.bytes).toBe(100 * 25 * 2 + 30 * 24);
  });

  test("a short-lived entry goes where a page has room, else on its own page, never on a new shared page", () => {
    const { cache, made } = setup(Infinity);
    cache.add("a", 40, 40, 1);
    const fits = cache.add("v1", 40, 40, 1, true);
    expect(fits.page.packer).toBeDefined();
    cache.add("b", 40, 40, 1);
    cache.add("c", 40, 40, 1);
    const full = cache.add("v2", 45, 45, 1, true);
    expect(full.page.packer).toBeUndefined();
    cache.evict(full);
    expect(made).toEqual(["+t1:100x100", "+t2:45x45", "-t2:45x45"]);
  });

  test("over budget: the least recently drawn entry goes first, and an emptied page is deleted", () => {
    const { cache, made } = setup(100 * 100 + 60 * 60);
    cache.add("old", 60, 60, 1); // own page (over half): 3600 bytes
    cache.add("a", 40, 40, 2); // atlas page: 10000
    // Another own page would go over the budget: "old" (frame 1) is evicted, its page deleted.
    const evicted: string[] = [];
    cache.get("a")!.onEvict = () => evicted.push("a");
    cache.add("new", 60, 60, 10);
    expect(cache.get("old")).toBeUndefined();
    expect(cache.get("a")).toBeDefined();
    expect(made).toContain("-t1:60x60");
    expect(cache.evictions).toBe(1);
    expect(evicted).toEqual([]);
  });

  test("never evicts what was drawn in the last 2 frames or is in the draw list", () => {
    const { cache } = setup(60 * 60);
    const drawn = cache.add("drawn", 60, 60, 9);
    // Frame 10: drawn at 9 is recent; the cache goes over budget instead.
    cache.add("next", 60, 60, 10);
    expect(cache.get("drawn")).toBe(drawn);
    expect(cache.over).toBe(true);
    // In the draw list: kept however old.
    drawn.inList = true;
    drawn.used = 1;
    cache.trim(100);
    expect(cache.get("drawn")).toBe(drawn);
    // "next" (frame 10) is old by frame 100 and not in the list: evicted to get back within budget.
    expect(cache.get("next")).toBeUndefined();
    expect(cache.over).toBe(false);
  });

  test("LRU order: used decides, not insertion", () => {
    const { cache } = setup(100 * 100);
    const keys = ["a", "b", "c", "d"];
    for (const k of keys) cache.add(k, 50, 50, 1);
    cache.get("a")!.used = 50;
    cache.get("c")!.used = 40;
    // The page is full: the next entry must evict (no new page within the budget), one at a
    // time, least recently drawn first, and takes the freed place.
    const e = cache.add("e", 50, 50, 100);
    expect(cache.get("b")).toBeUndefined();
    expect(e.rect).toEqual({ x: 50, y: 0, w: 50, h: 50 });
    cache.add("f", 50, 50, 100);
    expect(cache.get("d")).toBeUndefined();
    cache.add("g", 50, 50, 100);
    expect(cache.get("c")).toBeUndefined();
    expect(cache.get("a")).toBeDefined();
    expect(cache.pages).toHaveLength(1);
    expect(cache.evictions).toBe(3);
  });

  test("a full page: the least recently drawn entry of the new one's size makes room, older ones of other sizes stay", () => {
    const { cache } = setup(100 * 100);
    // A shelf of four 25x50 posters, then a shelf of five 20x40 cards: the page is full.
    for (const k of ["p1", "p2", "p3", "p4"]) cache.add(k, 25, 50, 5);
    for (const k of ["w1", "w2", "w3", "w4", "w5"]) cache.add(k, 20, 40, 1);
    cache.get("p3")!.used = 3;
    // The cards are older, but their holes would not take a poster: the oldest poster goes, alone.
    const e = cache.add("p5", 25, 50, 100);
    expect(cache.get("p3")).toBeUndefined();
    expect(e.rect).toEqual({ x: 50, y: 0, w: 25, h: 50 });
    expect(cache.evictions).toBe(1);
    for (const k of ["p1", "p2", "p4", "w1", "w2", "w3", "w4", "w5"]) expect(cache.get(k)).toBeDefined();
    // None of a size can go: the least recently drawn of any size, as many as it takes.
    for (const k of ["p1", "p2", "p4", "p5"]) cache.get(k)!.inList = true;
    cache.add("p6", 25, 50, 100);
    expect(cache.evictions).toBe(6);
    expect(cache.pages).toHaveLength(1);
  });

  test("reset evicts everything and deletes the pages (context loss)", () => {
    const { cache, made } = setup(Infinity);
    const evicted: string[] = [];
    cache.add("a", 10, 10, 1).onEvict = () => evicted.push("a");
    cache.add("big", 90, 90, 1).onEvict = () => evicted.push("big");
    cache.reset();
    expect(evicted.sort()).toEqual(["a", "big"]);
    expect(cache.bytes).toBe(0);
    expect(made.filter((m) => m[0] === "-")).toHaveLength(2);
  });
});

describe("TextureCache eviction cost", () => {
  test("making room with many evictions walks the entries once, in least recently drawn order", () => {
    const { cache } = setup(100 * 100);
    for (let i = 0; i < 16; i++) cache.add(`e${i}`, 25, 25, 1 + (i % 4));
    const evicted: string[] = [];
    for (const e of cache.entries.values()) e.onEvict = () => evicted.push(e.key);
    const forEach = cache.entries.forEach.bind(cache.entries);
    let walks = 0;
    (cache.entries as { forEach: typeof forEach }).forEach = (...args) => {
      walks++;
      return forEach(...args);
    };
    // An own page of 80x80 goes past the budget until the whole atlas page is emptied: 16 evictions.
    expect(cache.tryAdd("big", 80, 80, 10)).toBeDefined();
    expect(evicted).toHaveLength(16);
    expect(walks).toBe(1);
    // Least recently drawn first, the insertion order between equals.
    expect(evicted.slice(0, 4)).toEqual(["e0", "e4", "e8", "e12"]);
    expect(evicted.slice(-4)).toEqual(["e3", "e7", "e11", "e15"]);
  });
});

describe("TextureCache without GPU memory", () => {
  test("a page the GPU has no memory for is never used: entries out of view make room in the pages it has", () => {
    const made: string[] = [];
    let room = 2;
    const cache = new TextureCache<string>(
      {
        create: (w, h) => (room-- > 0 ? (made.push(`+${w}x${h}`), `${w}x${h}#${room}`) : null),
        delete: (t) => void made.push("-" + t),
      },
      { pageSize: 100, budget: Infinity, bytesPerPixel: 1, padding: 0 },
    );
    // Two pages of four entries each.
    for (let i = 0; i < 8; i++) cache.add(`e${i}`, 50, 50, 1);
    expect(cache.pages.length).toBe(2);
    // A ninth at frame 10: no third page; the budget comes down to the two, and the oldest entry makes room.
    const ninth = cache.tryAdd("e8", 50, 50, 10)!;
    expect(ninth).toBeDefined();
    expect(cache.pages.length).toBe(2);
    expect(cache.pages).toContain(ninth.page);
    expect(cache.refused).toBe(1);
    expect(cache.budget).toBe(2 * 100 * 100);
    expect(cache.get("e0")).toBeUndefined();
    // Everything drawn in the last frames: no room now, and nothing in a page without memory.
    for (const e of cache.entries.values()) e.used = 20;
    expect(cache.tryAdd("e9", 50, 50, 20)).toBeUndefined();
    expect(() => cache.add("e9", 50, 50, 20)).toThrow();
    // Later, once they are out of view, it has its place.
    expect(cache.pages).toContain(cache.tryAdd("e9", 50, 50, 30)!.page);
    expect(made).toEqual(["+100x100", "+100x100"]);
  });

  test("the budget a refused page set is tried again after retryFrames, up to the one asked for", () => {
    // Memory for one page while a video holds the rest, then for four.
    let room = 1;
    const cache = new TextureCache<string>(
      { create: (w, h) => (room > 0 ? (room--, `${w}x${h}`) : null), delete: () => void room++ },
      { pageSize: 100, budget: 4 * 100 * 100, bytesPerPixel: 1, padding: 0, retryFrames: 100 },
    );
    // A page of four entries drawn now; a fifth gets no page, and the budget comes down to one page.
    for (let i = 0; i < 4; i++) cache.add(`a${i}`, 50, 50, 10);
    expect(cache.tryAdd("b", 50, 50, 10)).toBeUndefined();
    expect(cache.budget).toBe(100 * 100);
    expect(cache.refused).toBe(1);
    room += 3;
    // Before retryFrames, the lowered budget holds: no page is asked for (the four are still drawn).
    for (const e of cache.entries.values()) e.used = 50;
    expect(cache.tryAdd("b", 50, 50, 50)).toBeUndefined();
    expect(cache.pages.length).toBe(1);
    // After it, the GPU is asked again: eight more fit, none of the four evicted.
    for (const e of cache.entries.values()) e.used = 200;
    for (let i = 0; i < 8; i++) expect(cache.tryAdd(`c${i}`, 50, 50, 200)).toBeDefined();
    expect(cache.budget).toBe(4 * 100 * 100);
    expect(cache.pages.length).toBe(3);
    expect(cache.get("a0")).toBeDefined();
    // The GPU refuses again: down again to what it holds.
    room = 0;
    for (const e of cache.entries.values()) e.used = 400;
    expect(cache.tryAdd("e", 50, 50, 400)).toBeUndefined();
    expect(cache.refused).toBe(2);
    expect(cache.budget).toBe(3 * 100 * 100);
  });

  test("an entry of its own page waits for the memory a page emptied gives back", () => {
    let room = 1;
    const cache = new TextureCache<string>(
      { create: (w, h) => (room > 0 ? (room--, `${w}x${h}`) : null), delete: () => void room++ },
      { pageSize: 100, budget: Infinity, bytesPerPixel: 1, padding: 0 },
    );
    cache.add("a", 80, 80, 1);
    // No memory for a second own page while "a" is drawn; once it is not, "a" goes and "b" has its page.
    expect(cache.tryAdd("b", 80, 80, 2)).toBeUndefined();
    const b = cache.tryAdd("b", 80, 80, 10)!;
    expect(b.page.width).toBe(80);
    expect(cache.get("a")).toBeUndefined();
  });
});
