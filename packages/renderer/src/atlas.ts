/** A rectangle in an atlas page, in texels. */
export interface AtlasRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Shelf {
  y: number;
  h: number;
  /** Next free x. */
  x: number;
  /** Rectangles still in use on the shelf. */
  live: number;
  /** Freed spans left of `x`, reused before the shelf grows: [x, width] pairs. */
  holes: number[];
}

/**
 * A shelf packer: rows ("shelves") of rectangles of about the same height. A freed rectangle
 * leaves a hole its shelf reuses; an empty shelf is reused for any height that fits, and empty
 * shelves at the top give their height back. Good for many images of a few sizes (posters,
 * thumbnails) and for text lines.
 */
export class ShelfPacker {
  declare readonly width: number;
  declare readonly height: number;
  declare shelves: Shelf[];
  /** Rectangles in use. */
  declare live: number;

  constructor(width: number, height: number) {
    (this as { width: number }).width = width;
    (this as { height: number }).height = height;
    this.shelves = [];
    this.live = 0;
  }

  /** A free rectangle of `w` x `h`, or `undefined` when the page has no room. */
  alloc(w: number, h: number): AtlasRect | undefined {
    if (w > this.width || h > this.height) return undefined;
    let best: Shelf | undefined;
    // A hole in a shelf of a fitting height first.
    for (const s of this.shelves) {
      if (s.h < h || s.h > h * 1.5 + 2) continue;
      for (let i = 0; i < s.holes.length; i += 2) {
        const hw = s.holes[i + 1]!;
        if (hw < w) continue;
        const x = s.holes[i]!;
        if (hw === w) s.holes.splice(i, 2);
        else {
          s.holes[i] = x + w;
          s.holes[i + 1] = hw - w;
        }
        s.live++;
        this.live++;
        return { x, y: s.y, w, h };
      }
    }
    for (const s of this.shelves) {
      // A shelf at most 1.5 times as tall as the rectangle, with room on its right.
      if (s.h >= h && s.h <= h * 1.5 + 2 && this.width - s.x >= w && (!best || s.h < best.h)) best = s;
    }
    if (!best) {
      // An empty shelf of any height that fits is reset to this height if it is the last one.
      const top = this.shelves.length ? this.shelves[this.shelves.length - 1]! : undefined;
      const y = top ? top.y + top.h : 0;
      if (y + h <= this.height) {
        best = { y, h, x: 0, live: 0, holes: [] };
        this.shelves.push(best);
      } else {
        for (const s of this.shelves) if (s.live === 0 && s.h >= h) best = s;
        if (!best) return undefined;
        best.x = 0;
        best.holes = [];
      }
    }
    const r = { x: best.x, y: best.y, w, h };
    best.x += w;
    best.live++;
    this.live++;
    return r;
  }

  /** Frees a rectangle `alloc` gave. */
  free(r: AtlasRect): void {
    for (let i = 0; i < this.shelves.length; i++) {
      const s = this.shelves[i]!;
      if (r.y !== s.y) continue;
      s.live--;
      this.live--;
      if (r.x + r.w === s.x) {
        // The rightmost: the shelf shrinks, and so does a hole that now ends at its end.
        s.x = r.x;
        for (let j = 0; j < s.holes.length; j += 2) {
          if (s.x === s.holes[j]! + s.holes[j + 1]!) {
            s.x = s.holes[j]!;
            s.holes.splice(j, 2);
            j = -2;
          }
        }
      } else s.holes.push(r.x, r.w);
      if (s.live === 0) {
        s.x = 0;
        s.holes = [];
        // Empty shelves on top give their height back.
        while (this.shelves.length && this.shelves[this.shelves.length - 1]!.live === 0) this.shelves.pop();
      }
      return;
    }
  }
}

/** A texture of the cache: an atlas page (a shelf packer) or a page of one big image. */
export interface Page<T> {
  readonly id: number;
  /** The backend's texture. */
  texture: T;
  readonly width: number;
  readonly height: number;
  /** `undefined` for a page of one image. */
  readonly packer: ShelfPacker | undefined;
  /** Bytes the texture takes. */
  readonly bytes: number;
  /** Entries on the page. */
  entries: number;
  /** Set once its texture is deleted: a quad that still names the page draws no texture. */
  deleted: boolean;
  /**
   * Set once an entry left the page: its places may hold texels of a picture that is gone, padding
   * included (a new page is all transparent). An entry put there then needs its padding cleared.
   */
  reused?: boolean;
}

/** An image or a text line in the cache. */
export interface Entry<T> {
  readonly key: string;
  page: Page<T>;
  /** Where it is on the page, without the padding. */
  rect: AtlasRect;
  /** The last frame it was drawn in. */
  used: number;
  /** Set while the entry is in the display list (drawn every frame until it changes). */
  inList: boolean;
  /** Called when the entry is evicted. */
  onEvict: (() => void) | undefined;
  /** Whether every pixel is opaque (set by the renderer for images; default false). */
  opaque: boolean;
  /** The image file's own size (set by the renderer for images). */
  nw?: number;
  nh?: number;
  /** A text line's canvas pixels above its line box, for the ink that reaches out of it (set by the renderer). */
  top?: number;
  /** Set by the renderer while a picture's bands go up: not drawn yet. */
  loading?: boolean;
}

/** What the cache needs from the GPU: make and delete textures. */
export interface TextureBackend<T> {
  /** A texture, or `null` when the GPU has no memory left for it. */
  create(width: number, height: number): T | null;
  delete(texture: T): void;
}

/** Options of {@link TextureCache}. */
export interface TextureCacheOptions {
  /** Size of an atlas page. Default 2048. */
  pageSize?: number;
  /** Height of an atlas page, at most `pageSize` (a taller entry gets its own page). Default `pageSize`. */
  pageHeight?: number;
  /** Bytes per texel (4 for RGBA, 1 for alpha). Default 4. */
  bytesPerPixel?: number;
  /** Bytes of textures to keep. Past it, entries not drawn lately are evicted, least recently used first. */
  budget?: number;
  /** Texels left empty around each entry so filtering does not bleed. Default 1. */
  padding?: number;
  /** An entry wider or taller than this gets its own page. Default half the page size. */
  ownPage?: number;
  /** An entry drawn within this many frames is never evicted. Default 2. */
  keepFrames?: number;
  /**
   * Frames after the GPU refused a page before the cache asks for one past the budget it set again, up
   * to `budget`: the memory another user held (a video) may be free by then. Default 120.
   */
  retryFrames?: number;
}

let pageIds = 0;

/**
 * Textures for images or text: shelf-packed atlas pages, and pages of their own for big images,
 * within a byte budget. When adding would go past the budget, entries not drawn in the last
 * `keepFrames` frames are evicted, least recently used first; an empty page is deleted. When
 * everything is recent, the budget is exceeded rather than evicting what is on the screen
 * (`over` says so).
 */
export class TextureCache<T> {
  declare readonly pages: Page<T>[];
  declare readonly entries: Map<string, Entry<T>>;
  declare bytes: number;
  declare budget: number;
  declare evictions: number;
  /** Whether the cache had to go over its budget (everything was recent). */
  declare over: boolean;
  /** Pages the GPU had no memory for: each one brought the budget down to what the cache held. */
  declare refused: number;
  /** The budget it was made with: the one it goes back to (`retryFrames`). */
  declare limit: number;
  /** The frame of the last page the GPU refused. */
  declare refusedAt: number;
  declare retryFrames: number;
  declare backend: TextureBackend<T>;
  declare pageSize: number;
  declare pageHeight: number;
  declare bpp: number;
  declare padding: number;
  declare ownPage: number;
  declare keepFrames: number;

  constructor(backend: TextureBackend<T>, options: TextureCacheOptions = {}) {
    (this as { pages: Page<T>[] }).pages = [];
    (this as { entries: Map<string, Entry<T>> }).entries = new Map();
    this.backend = backend;
    this.pageSize = options.pageSize || 2048;
    this.pageHeight = options.pageHeight || this.pageSize;
    this.bpp = options.bytesPerPixel || 4;
    this.budget = options.budget === undefined ? Infinity : options.budget;
    this.limit = this.budget;
    this.refusedAt = 0;
    this.retryFrames = options.retryFrames === undefined ? 120 : options.retryFrames;
    this.padding = options.padding === undefined ? 1 : options.padding;
    this.ownPage = options.ownPage || this.pageSize / 2;
    this.keepFrames = options.keepFrames === undefined ? 2 : options.keepFrames;
    this.bytes = 0;
    this.evictions = 0;
    this.over = false;
    this.refused = 0;
  }

  get(key: string): Entry<T> | undefined {
    return this.entries.get(key);
  }

  /**
   * Room for a `w` x `h` entry drawn at `frame`. Evicts as the budget asks. The caller uploads
   * the pixels to `entry.page.texture` at `entry.rect`. With `shortLived`, the entry goes where a
   * page has room, else on its own page, never on a new shared page (one entry that comes and
   * goes would make and delete a whole page each time).
   * Throws when there is no room (see `tryAdd`).
   */
  add(key: string, w: number, h: number, frame: number, shortLived = false): Entry<T> {
    const entry = this.tryAdd(key, w, h, frame, shortLived);
    if (!entry) throw new Error(`No GPU memory for an entry of ${w}x${h}.`);
    return entry;
  }

  /**
   * As `add`, for a backend that may refuse a texture. When the GPU has no memory for a new page, the
   * budget comes down to what the cache holds and entries not drawn lately make room in the pages it
   * has; with none to evict, there is no room: `undefined`, and the caller tries again later. A page
   * without memory is never used: what was put in it would draw black for good.
   */
  tryAdd(key: string, w: number, h: number, frame: number, shortLived = false): Entry<T> | undefined {
    const old = this.entries.get(key);
    if (old) this.evict(old);
    const pw = w + 2 * this.padding;
    const ph = h + 2 * this.padding;
    let own = w > this.ownPage || h > this.ownPage || ph > this.pageHeight;
    let place = own ? undefined : this.tryPack(pw, ph);
    if (!place && shortLived) own = true;
    // Make room first when a new page (or an own page) would go past the budget.
    if (!place) {
      // A while after the GPU refused a page, the budget it set is tried again, up to the one asked for
      // (a refusal brings it down again): a budget that only went down would hold fewer and fewer
      // pictures over a long session, until those of one screen no longer fit.
      if (this.budget < this.limit && frame - this.refusedAt >= this.retryFrames) this.budget = this.limit;
      const bytes = own ? w * h * this.bpp : this.pageSize * this.pageHeight * this.bpp;
      const evictOne = this.evictor(frame, w, h);
      while (this.bytes + bytes > this.budget) {
        if (!evictOne()) break;
        if (!own) {
          place = this.tryPack(pw, ph);
          if (place) break;
        }
      }
      // Once the GPU refused a page, none past the budget it set is asked for again.
      if (!place && this.refused && this.bytes + bytes > this.budget) {
        this.over = this.bytes > this.budget;
        return undefined;
      }
      if (!place) {
        let page = own ? this.newPage(w, h, false) : this.newPage(this.pageSize, this.pageHeight, true);
        if (!page) {
          // No GPU memory for it: the budget is what the cache holds now. Room among the pages it has,
          // or, for an entry of its own page, memory freed by pages emptied, else none.
          this.refused++;
          this.refusedAt = frame;
          this.budget = Math.min(this.budget, this.bytes);
          while (!place && evictOne()) {
            if (!own) place = this.tryPack(pw, ph);
            else if (this.bytes + w * h * this.bpp <= this.budget) page = this.newPage(w, h, false);
            if (page) break;
          }
          if (!place && !page) {
            this.over = this.bytes > this.budget;
            return undefined;
          }
        }
        if (!place) {
          const rect = own ? { x: 0, y: 0, w, h } : page!.packer!.alloc(pw, ph);
          if (!rect) throw new Error(`An entry of ${w}x${h} does not fit a page of ${this.pageSize}.`);
          place = { page: page!, rect };
        }
      }
    }
    this.over = this.bytes > this.budget;
    const pad = place.page.packer ? this.padding : 0;
    const entry: Entry<T> = {
      key,
      page: place.page,
      rect: { x: place.rect.x + pad, y: place.rect.y + pad, w, h },
      used: frame,
      inList: false,
      onEvict: undefined,
      opaque: false,
    };
    place.page.entries++;
    this.entries.set(key, entry);
    return entry;
  }

  /** Evicts entries not drawn lately until the cache is within its budget. */
  trim(frame: number): void {
    if (this.bytes <= this.budget) return;
    const evictOne = this.evictor(frame);
    while (this.bytes > this.budget && evictOne()) {}
    this.over = this.bytes > this.budget;
  }

  /** Removes an entry; deletes its page when it was the last one there. */
  evict(entry: Entry<T>): void {
    if (this.entries.get(entry.key) !== entry) return;
    this.entries.delete(entry.key);
    const page = entry.page;
    page.entries--;
    if (page.packer) {
      page.reused = true;
      const p = this.padding;
      page.packer.free({ x: entry.rect.x - p, y: entry.rect.y - p, w: entry.rect.w + 2 * p, h: entry.rect.h + 2 * p });
    }
    if (page.entries === 0) this.deletePage(page);
    this.evictions++;
    if (entry.onEvict) entry.onEvict();
  }

  /** Deletes every page and entry (context loss; a page goes with its last entry). The `onEvict` callbacks run. */
  reset(): void {
    this.entries.forEach((e) => this.evict(e));
  }

  private tryPack(w: number, h: number): { page: Page<T>; rect: AtlasRect } | undefined {
    for (const page of this.pages) {
      if (!page.packer) continue;
      const rect = page.packer.alloc(w, h);
      if (rect) return { page, rect };
    }
    return undefined;
  }

  // Evicts one entry a call, false when none is left to evict. The order: of the entries not drawn in the
  // last `keepFrames` frames, those of `h` rows and at least `w` columns first (their space takes the new
  // entry, so one image goes for one, wherever the others are), each kind least recently used first. The
  // entries are walked and sorted once, at the first call: making room for one entry that takes many
  // evictions (a full, fragmented text atlas) is one pass, not one per eviction.
  private evictor(frame: number, w?: number, h?: number): () => boolean {
    let list: Entry<T>[] | undefined;
    let i = 0;
    return () => {
      if (!list) {
        const all: { e: Entry<T>; s: number; n: number }[] = [];
        this.entries.forEach((e) => {
          if (e.inList || e.used > frame - this.keepFrames) return;
          all.push({ e, s: e.used - (e.rect.h === h && e.rect.w >= w! ? 1e9 : 0), n: all.length });
        });
        // The insertion order breaks ties: an old engine's sort is not stable.
        all.sort((a, b) => a.s - b.s || a.n - b.n);
        list = all.map((a) => a.e);
      }
      while (i < list.length) {
        const e = list[i++]!;
        if (this.entries.get(e.key) !== e) continue;
        this.evict(e);
        return true;
      }
      return false;
    };
  }

  private newPage(w: number, h: number, atlas: boolean): Page<T> | undefined {
    const texture = this.backend.create(w, h);
    if (texture === null) return undefined;
    const page: Page<T> = {
      id: ++pageIds,
      texture,
      width: w,
      height: h,
      packer: atlas ? new ShelfPacker(w, h) : undefined,
      bytes: w * h * this.bpp,
      entries: 0,
      deleted: false,
    };
    this.pages.push(page);
    this.bytes += page.bytes;
    return page;
  }

  private deletePage(page: Page<T>): void {
    const i = this.pages.indexOf(page);
    if (i < 0) return;
    this.pages.splice(i, 1);
    this.bytes -= page.bytes;
    page.deleted = true;
    this.backend.delete(page.texture);
  }
}
