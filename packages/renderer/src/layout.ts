import { DIRTY_CHILD, DIRTY_LAYOUT, type Node } from "./node";

/**
 * Lays out the children of a row or column: `gap`, `padding`, `justify`, `align` and the
 * children's `grow`. Where the line puts a child is its `_lx`/`_ly` (`place`); the child's own
 * `x`/`y` are added to it, so an offset moves only that child. A size the user did not set (`w` for a row, `h` for a column, and the cross
 * size) is taken from the children. With `itemSize`, child `i` is placed at
 * `padding + i * (itemSize + gap)` without measuring the others (the fast path for long rails).
 */
export function layoutChildren(n: Node): void {
  const row = n._layout === 1;
  const pad = n._padding;
  const mainPad0 = row ? pad[3] : pad[0];
  const mainPad1 = row ? pad[1] : pad[2];
  const crossPad0 = row ? pad[0] : pad[3];
  const crossPad1 = row ? pad[2] : pad[1];
  const autoMain = !(row ? n._userW : n._userH);
  const autoCross = !(row ? n._userH : n._userW);
  const gap = n._gap;
  const kids: Node[] = [];
  for (const c of n.children) if (!c._absolute && !c._hidden) kids.push(c);
  const mainOf = (c: Node) => (row ? c._w : c._h);
  const crossOf = (c: Node) => (row ? c._h : c._w);

  let crossMax = 0;
  for (const c of kids) crossMax = Math.max(crossMax, crossOf(c));
  const cross = autoCross ? crossMax + crossPad0 + crossPad1 : row ? n._h : n._w;
  const inner = cross - crossPad0 - crossPad1;

  const place = (c: Node, main: number) => {
    let at = crossPad0;
    const size = crossOf(c);
    if (n._align === "center") at += (inner - size) / 2;
    else if (n._align === "end") at += inner - size;
    else if (n._align === "stretch" && size !== inner) {
      if (row) c.setSize(c._w, inner);
      else c.setSize(inner, c._h);
    }
    if (row) c.place(main, at);
    else c.place(at, main);
  };

  let main: number;
  if (n._itemSize > 0) {
    const step = n._itemSize + gap;
    for (let i = 0; i < kids.length; i++) place(kids[i]!, mainPad0 + i * step);
    main = kids.length ? mainPad0 + kids.length * step - gap + mainPad1 : mainPad0 + mainPad1;
  } else {
    let total = 0;
    let grow = 0;
    for (const c of kids) {
      // A child an earlier pass grew counts with its own size: still the size it was given, it is
      // the size it had before; any other size was set since and is its own now.
      const size = mainOf(c);
      if (!Number.isNaN(c._grown) && size !== c._grown) c._grown = NaN;
      total += !Number.isNaN(c._grown) ? c._ownMain : size;
      grow += c._grow;
    }
    total += gap * Math.max(0, kids.length - 1);
    main = autoMain ? total + mainPad0 + mainPad1 : row ? n._w : n._h;
    let free = main - mainPad0 - mainPad1 - total;
    const growing = free > 0 && grow > 0;
    for (const c of kids) {
      const grown = !Number.isNaN(c._grown);
      if (!grown && !(growing && c._grow)) continue;
      const own = grown ? c._ownMain : mainOf(c);
      // Grown by this pass from its own size, else (no room left, or no `grow` now) back to it.
      const size = growing && c._grow ? own + (free * c._grow) / grow : own;
      if (row) c.setSize(size, c._h);
      else c.setSize(c._w, size);
      c._ownMain = own;
      c._grown = size === own ? NaN : size;
    }
    if (growing) free = 0;
    let at = mainPad0;
    let between = gap;
    const k = kids.length;
    const j = n._justify;
    if (free > 0 && k > 0) {
      if (j === "center") at += free / 2;
      else if (j === "end") at += free;
      else if (j === "space-between" && k > 1) between += free / (k - 1);
      else if (j === "space-around") {
        between += free / k;
        at += free / k / 2;
      } else if (j === "space-evenly") {
        between += free / (k + 1);
        at += free / (k + 1);
      }
    }
    for (const c of kids) {
      place(c, at);
      at += mainOf(c) + between;
    }
  }
  if (autoMain || autoCross) {
    const w = row ? (autoMain ? main : n._w) : autoCross ? cross : n._w;
    const h = row ? (autoCross ? cross : n._h) : autoMain ? main : n._h;
    n.setSize(w, h);
  }
  // The sizes this layout gave (its own, stretched and grown children) marked it dirty again; it is not.
  n.flags &= ~DIRTY_LAYOUT;
}

/**
 * Lays out every row and column marked dirty under `root`, deepest first (a container sized by
 * its children needs their sizes), and again while a pass makes new ones dirty (a parent that
 * stretched a child). Only dirty containers are visited: the walk follows `DIRTY_CHILD`.
 * Returns how many containers were laid out.
 */
export function runLayout(root: Node, maxPasses = 4): number {
  let count = 0;
  for (let pass = 0; pass < maxPasses; pass++) {
    const dirty: [number, Node][] = [];
    collect(root, 0, dirty);
    if (!dirty.length) break;
    dirty.sort((a, b) => b[0] - a[0]);
    for (const [, n] of dirty) {
      if (!(n.flags & DIRTY_LAYOUT)) continue;
      n.flags &= ~DIRTY_LAYOUT;
      layoutChildren(n);
      count++;
    }
  }
  return count;
}

function collect(n: Node, depth: number, out: [number, Node][]): void {
  if (n.flags & DIRTY_LAYOUT) {
    if (n._layout) out.push([depth, n]);
    else n.flags &= ~DIRTY_LAYOUT;
  }
  if (!(n.flags & DIRTY_CHILD)) return;
  for (const c of n.children) collect(c, depth + 1, out);
}
