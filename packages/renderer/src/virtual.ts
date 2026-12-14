// @js-stack/renderer/virtual: a virtual list, rail or grid. Only the items on the screen (and a
// margin) exist as nodes; scrolling moves one content node (a translate); an item that leaves can
// be handed to the next one that comes (`reuse`). Import it from "@js-stack/renderer/virtual".
import type { Easing, ScrollAnimator } from "./animation";
import { runLayout } from "./layout";
import { Node } from "./node";

/** A direction of the remote's arrows, for {@link VirtualList.neighbor}. */
export type VirtualDirection = "up" | "down" | "left" | "right";

/** Options of {@link createVirtualList}. */
export interface VirtualListOptions {
  /** The node the list is drawn in (its viewport). The list adds one child to it: the content. */
  parent: Node;
  /** Number of items. */
  count: number;
  /**
   * Size of an item along the list (width of a rail's card): a number when every item has it, a
   * function of the index when they differ (with `lanes`, the size of a line is that of its
   * first item). Leave it out to measure the items: each one's `w` (row) or `h` (column) once it
   * is made and laid out, the largest of a line's; lines not made yet count `estimatedSize`.
   */
  itemSize?: number | ((index: number) => number);
  /** Size along the list of the lines not measured yet (without `itemSize`). Default 100. */
  estimatedSize?: number;
  /**
   * Items side by side across the list: a grid. Item `i` is in line `floor(i / lanes)` and lane
   * `i % lanes`. Default 1 (a list or rail).
   */
  lanes?: number;
  /** Size of an item across the list, which places the lanes. Default 0. */
  laneSize?: number;
  /** Space between lanes. Default `gap`. */
  laneGap?: number;
  /** Space between items (lines). Default 0. */
  gap?: number;
  /** Space before the first item and after the last. Default 0. */
  padding?: number;
  /** `row` (a rail) or `column`. Default `row`. */
  direction?: "row" | "column";
  /** Length of the visible part along the list. Default: the parent's width (row) or height. */
  viewport?: number;
  /** Lines (items of a rail) kept on each side beyond the visible ones. Default 2. */
  margin?: number;
  /** Makes item `index` (a new node; the list positions it). */
  create(index: number): Node;
  /**
   * Shows item `index` in a node that showed another item (recycling): the node stays in the
   * content and keeps its quads and textures that still fit. With it, a node that leaves is handed
   * to the next item that comes in the same move instead of being removed; without it, every
   * item is a new node from `create`.
   */
  reuse?(node: Node, index: number): void;
  /** Called after an item's node shows it, in the content (register its focus here). */
  mounted?(index: number, node: Node): void;
  /**
   * Called when an item leaves: after its node is removed, or before the node is handed to
   * `reuse` for another item.
   */
  destroy?(index: number, node: Node): void;
  /**
   * Items beyond the made ones, on each side, whose images `preloadItem` loads ahead (the made
   * ones are preloaded too: a made item far from the screen, in a rail further down, does not ask
   * for its image until it comes near). Default 0: no preloading.
   */
  preload?: number;
  /**
   * Starts loading what item `index` draws, before its node needs it: usually
   * `renderer.preload(src, w, h)`, whose cancel function it returns. The list cancels it when the
   * item leaves the range of made and preloaded items.
   */
  preloadItem?(index: number): (() => void) | void;
  /**
   * Where `scrollTo` puts the item: `start` (at `offset` from the start, the rail style), `edge`
   * (scroll only as much as needed to show it), `center`. Default `start`.
   */
  align?: "start" | "edge" | "center";
  /** For `start`: where the item goes. Default 0. */
  offset?: number;
  /**
   * Animates scrolling (translate only): an animator (`duration`, `easing`), or a glide from
   * `@js-stack/renderer/glide` for a constant speed. Without it, scrolling jumps.
   */
  animator?: ScrollAnimator;
  /** Milliseconds of a scroll. Default 250. */
  duration?: number;
  easing?: Easing;
}

/** A virtual list. */
export interface VirtualList {
  /** The node that moves; the items are its children. */
  readonly content: Node;
  /** The node of an item, when it exists. */
  item(index: number): Node | undefined;
  /** The first and last index that exist (whole lines). */
  range(): [number, number];
  /** Scrolls so the item shows (see `align`); `animate` false jumps. Creates the items on the way. */
  scrollTo(index: number, animate?: boolean): void;
  /** Where the content is going (a positive offset). */
  scroll(): number;
  /** Changes the number of items. */
  setCount(count: number): void;
  /**
   * The item an arrow key goes to from `index` (-1: none): along the list by a line, across it
   * by a lane. Down from a line above a shorter last line goes to that line's last item.
   */
  neighbor(index: number, direction: VirtualDirection): number;
  /** Reads the sizes of the made items again (a list without `itemSize` whose items changed size). */
  remeasure(): void;
  /** Removes every item and the content node. */
  destroy(): void;
}

/** Creates a virtual list in `options.parent`. Items 0 to the end of the viewport are made at once. */
export function createVirtualList(options: VirtualListOptions): VirtualList {
  const row = (options.direction || "row") === "row";
  const prop = row ? "x" : "y";
  const gap = options.gap || 0;
  const pad = options.padding || 0;
  const lanes = Math.max(1, options.lanes || 1);
  const laneStep = (options.laneSize || 0) + (options.laneGap === undefined ? gap : options.laneGap);
  const margin = options.margin === undefined ? 2 : options.margin;
  const fixed = typeof options.itemSize === "number" ? options.itemSize : -1;
  const sizeFn = typeof options.itemSize === "function" ? options.itemSize : null;
  const estimate = options.estimatedSize || 100;
  const content = new Node();
  // Scrolling moves the content on the GPU: its items are not written again.
  content.layer = true;
  options.parent.insert(content);
  let count = options.count;
  const items = new Map<number, Node>();
  const preloadCount = options.preloadItem ? options.preload || 0 : 0;
  const preloads = new Map<number, (() => void) | void>();
  let first = 0;
  let last = -1;
  let target = 0;
  let generation = 0;
  // Nodes that showed items which left, kept for `reuse`.
  const pool: Node[] = [];
  // Sizes and starts of lines, when they differ (a size function, or measured items).
  let sizes: number[] = [];
  let starts: number[] = [];
  let startsValid = false;

  const lines = () => Math.ceil(count / lanes);
  const viewport = () => options.viewport || (row ? options.parent.w : options.parent.h);
  const sizeOf = (line: number) => (fixed >= 0 ? fixed : sizes[line]!);
  function prefix(): void {
    if (startsValid) return;
    const n = lines();
    if (sizeFn) for (let l = sizes.length; l < n; l++) sizes.push(sizeFn(l * lanes));
    else while (sizes.length < n) sizes.push(estimate);
    starts.length = n + 1;
    let at = pad;
    for (let l = 0; l < n; l++) {
      starts[l] = at;
      at += sizes[l]! + gap;
    }
    starts[n] = at;
    startsValid = true;
  }
  /** Where line `l` starts along the list. */
  const pos = (l: number) => (fixed >= 0 ? pad + l * (fixed + gap) : (prefix(), starts[l]!));
  const length = () => (count ? pos(lines()) - gap + pad : 0);
  const maxScroll = () => Math.max(0, length() - viewport());
  const current = () => -content[prop];
  /** The line at offset `at` along the list (clamped to the lines). */
  function lineAt(at: number): number {
    const n = lines();
    if (fixed >= 0) return Math.max(0, Math.min(n - 1, Math.floor((at - pad) / (fixed + gap))));
    prefix();
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= at) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  // Positions item i in its node.
  function placeItem(i: number, node: Node): void {
    const l = Math.floor(i / lanes);
    node[prop] = pos(l);
    if (lanes > 1) node[row ? "y" : "x"] = (i % lanes) * laneStep;
  }

  // Measured lists: each line's size is the largest of its made items'. Returns whether a size changed.
  function measure(lineSet: number[]): boolean {
    prefix();
    let changed = false;
    for (const l of lineSet) {
      let m = 0;
      for (let i = l * lanes, end = Math.min(count, i + lanes); i < end; i++) {
        const node = items.get(i);
        if (!node) continue;
        runLayout(node);
        m = Math.max(m, row ? node.w : node.h);
      }
      if (m > 0 && m !== sizes[l]) {
        sizes[l] = m;
        changed = true;
      }
    }
    if (changed) startsValid = false;
    return changed;
  }

  // Makes the items in [a, b] and removes the others. Returns whether line sizes changed.
  function sync(a: number, b: number): boolean {
    a = Math.max(0, a);
    b = Math.min(count - 1, b);
    items.forEach((node, i) => {
      if (i < a || i > b) {
        items.delete(i);
        if (options.reuse) {
          if (options.destroy) options.destroy(i, node);
          pool.push(node);
        } else {
          content.remove(node);
          if (options.destroy) options.destroy(i, node);
        }
      }
    });
    const made: number[] = [];
    const lineSet: number[] = [];
    for (let i = a; i <= b; i++) {
      if (items.has(i)) continue;
      let node = pool.pop();
      if (node) options.reuse!(node, i);
      else content.insert((node = options.create(i)));
      items.set(i, node);
      made.push(i);
      const l = Math.floor(i / lanes);
      if (lineSet[lineSet.length - 1] !== l) lineSet.push(l);
    }
    // Nodes left over stay in the content, off the screen, for the next move (a scroll step makes
    // the next line before the one it leaves is dropped), up to a line more than the margins.
    while (pool.length > (a <= b ? lanes * (2 * margin + 1) : 0)) content.remove(pool.pop()!);
    // Without sizes, the new items are measured before anything is placed: an earlier line that
    // turns out bigger or smaller than its estimate moves the lines after it.
    const changed = fixed < 0 && !sizeFn && measure(lineSet);
    if (changed) items.forEach((node, i) => placeItem(i, node));
    else for (const i of made) placeItem(i, items.get(i)!);
    first = a;
    last = b;
    if (options.mounted) for (const i of made) options.mounted(i, items.get(i)!);
    if (preloadCount) {
      // An empty range (destroy, no items) preloads nothing.
      const pa = a <= b ? Math.max(0, a - preloadCount) : 1;
      const pb = a <= b ? Math.min(count - 1, b + preloadCount) : 0;
      // Cancelled when the item leaves the whole range (made or preloaded).
      preloads.forEach((cancel, i) => {
        if (i >= pa && i <= pb) return;
        preloads.delete(i);
        if (cancel) cancel();
      });
      for (let i = pa; i <= pb; i++) if (!preloads.has(i)) preloads.set(i, options.preloadItem!(i));
    }
    return changed;
  }

  // The items seen anywhere between scroll offsets `from` and `to`, in whole lines.
  function span(from: number, to: number): [number, number] {
    const lo = Math.min(from, to);
    const hi = Math.max(from, to) + viewport();
    return [(lineAt(lo) - margin) * lanes, (lineAt(hi) + margin + 1) * lanes - 1];
  }

  // Shows what lies between here and `offsetOf()` (a function: measuring the items on the way can
  // move the place it gives), then goes there.
  function place(offsetOf: () => number, animate: boolean): void {
    let from = current();
    let offset = offsetOf();
    const moving = animate && !!options.animator;
    for (let k = 0; k < 3; k++) {
      // The line at the top of the screen stays put when lines before it are measured.
      const anchor = lineAt(from);
      const at = pos(anchor);
      // A jump shows only where it lands; a scroll also what it passes.
      if (!sync(...span(moving ? from : offset, offset))) break;
      const delta = pos(anchor) - at;
      if (delta) {
        if (options.animator) options.animator.stop(content, prop);
        content[prop] = -(from += delta);
      }
      offset = offsetOf();
    }
    target = offset;
    const gen = ++generation;
    if (moving && from !== offset) {
      const anim = options.animator!.tween(
        content,
        { [prop]: -offset },
        { duration: options.duration === undefined ? 250 : options.duration, easing: options.easing },
      );
      anim.finished.then(() => {
        if (gen === generation) settle();
      });
    } else {
      if (options.animator) options.animator.stop(content, prop);
      content[prop] = -offset;
      settle();
    }
  }

  // Drops what the scroll passed by, keeping only what the screen shows at the target.
  function settle(): void {
    if (sync(...span(target, target))) place(() => Math.min(target, maxScroll()), false);
  }

  function offsetFor(index: number): number {
    const l = Math.floor(index / lanes);
    const at = pos(l);
    const size = sizeOf(l);
    const view = viewport();
    const align = options.align || "start";
    let offset: number;
    if (align === "center") offset = at + size / 2 - view / 2;
    else if (align === "edge") {
      offset = target;
      if (at < offset + pad) offset = at - pad;
      else if (at + size > offset + view - pad) offset = at + size - view + pad;
    } else offset = at - pad - (options.offset || 0);
    return Math.max(0, Math.min(maxScroll(), offset));
  }

  place(() => 0, false);

  return {
    content,
    item: (i) => items.get(i),
    range: () => [first, last],
    scrollTo(index, animate = true) {
      if (!count) return;
      index = Math.max(0, Math.min(count - 1, index));
      const offset = offsetFor(index);
      if (offset !== target || current() !== offset) place(() => offsetFor(index), animate);
      else settle();
    },
    scroll: () => target,
    setCount(n) {
      count = n;
      if (sizes.length > lines()) sizes.length = lines();
      startsValid = false;
      place(() => Math.min(target, maxScroll()), false);
    },
    neighbor(index, direction) {
      if (index < 0 || index >= count) return -1;
      const along = row ? direction === "left" || direction === "right" : direction === "up" || direction === "down";
      const forward = direction === "right" || direction === "down";
      if (!along) {
        const lane = index % lanes;
        if (forward) return lane < lanes - 1 && index + 1 < count ? index + 1 : -1;
        return lane > 0 ? index - 1 : -1;
      }
      if (!forward) return index >= lanes ? index - lanes : -1;
      if (index + lanes < count) return index + lanes;
      // From a line above a shorter last line: that line's last item.
      return Math.floor(index / lanes) < lines() - 1 ? count - 1 : -1;
    },
    remeasure() {
      if (fixed >= 0 || sizeFn) return;
      const all: number[] = [];
      items.forEach((_n, i) => {
        const l = Math.floor(i / lanes);
        if (all.indexOf(l) < 0) all.push(l);
      });
      if (measure(all)) {
        items.forEach((node, i) => placeItem(i, node));
        place(() => Math.min(target, maxScroll()), false);
      }
    },
    destroy() {
      generation++;
      sync(1, 0);
      options.parent.remove(content);
    },
  };
}
