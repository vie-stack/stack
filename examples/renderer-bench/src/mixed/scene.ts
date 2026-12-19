// The mixed scene (?scene=mixed&rows=<n>), drawn alike by both apps: a side menu (a vertical list)
// and a page of `rows` rows (default 30) of six kinds, in a cycle of 10: banner rails (1280x480),
// poster rails (240x360, as the home scene), rails of wide 16:9 cards (400x225), featured posters
// (360x540), vertical lists (10 rows of 1200x120, 4 shown, clipped) and 6x3 grids of 16:9 tiles (240x135).
// Focus draws a ring outside the item and changes its background; nothing scales.
//
// It also holds the key script (`mixedScript`): it simulates the focus moves of @vie-stack/focus
// (memory, else the item nearest to the last focus, or the near end of a column entered along
// it), so the script knows where each key lands, and both apps are checked against it.

import { COLORS, FONT, STAGE } from "../data";
import { image } from "../images";

export { COLORS, FONT, STAGE };

/** The kinds of rows. */
export type Kind = "banner" | "poster" | "wide" | "featured" | "list" | "grid";

/** The rows of one cycle; the page repeats it. */
export const CYCLE: Kind[] = [
  "banner",
  "poster",
  "wide",
  "poster",
  "featured",
  "list",
  "poster",
  "wide",
  "grid",
  "poster",
];

/** Size of a rail's or grid's item: the image (`w` x `h`) and the caption under it. */
export interface Size {
  w: number;
  h: number;
  caption: number;
  gap: number;
  font: number;
  count: number;
}

export const SIZES: Record<"banner" | "poster" | "wide" | "featured" | "grid", Size> = {
  banner: { w: 1280, h: 480, caption: 56, gap: 32, font: 30, count: 6 },
  poster: { w: 240, h: 360, caption: 48, gap: 24, font: 22, count: 20 },
  wide: { w: 400, h: 225, caption: 48, gap: 24, font: 22, count: 15 },
  featured: { w: 360, h: 540, caption: 56, gap: 32, font: 28, count: 12 },
  grid: { w: 240, h: 135, caption: 40, gap: 24, font: 20, count: 18 },
};
/** The grid's columns (its rows: count / columns). */
export const GRID_COLUMNS = 6;
/** The vertical list: rows of a 16:9 thumbnail and two lines, `visible` of them shown. */
export const LIST = { w: 1200, h: 120, thumb: 213, gap: 16, count: 10, visible: 4, font: 28 };
/** The side menu (a vertical list, fixed on the left). */
export const MENU = {
  width: 280,
  x: 30,
  top: 200,
  itemW: 220,
  itemH: 64,
  gap: 16,
  labels: ["Home", "Search", "Movies", "Series", "Kids", "Sports", "My list", "Settings"],
};
/** The ring drawn outside a focused item, and the corner radius of items. */
export const RING = 6;
export const RADIUS = 12;
/** Left edge of the page's content (right of the menu), and the space after a rail's last item. */
export const PAD = 320;
/** A row's title, and the space under a row. */
export const TITLE_H = 52;
export const ROW_GAP = 56;
/** Where the first row starts, and the y the page puts the focused row at. */
export const ROWS_Y = 80;
export const SCROLL_TOP = 120;
/** The focused item's background, and the menu's. */
export const FOCUS_BG = "#3d3d52ff";
export const MENU_BG = "#121218ff";

export interface Item {
  id: number;
  title: string;
  /** Second line of a list row. */
  subtitle: string;
  image: string;
}

export interface Row {
  kind: Kind;
  index: number;
  title: string;
  /** Top of the row on the page, and its height (title, items, space under it). */
  top: number;
  height: number;
  items: Item[];
}

const WORDS = [
  "Night",
  "River",
  "Echo",
  "Signal",
  "Harbor",
  "Ember",
  "Atlas",
  "Glass",
  "Winter",
  "Orbit",
  "Summit",
  "Hollow",
  "Drift",
  "Cipher",
  "Lantern",
  "Meridian",
  "Static",
  "Northern",
  "Paper",
  "Iron",
];
const TITLES: Record<Kind, string[]> = {
  banner: ["Featured tonight", "Coming this week", "Live events"],
  poster: ["Trending now", "New releases", "Action and adventure", "Comedy", "Documentaries", "Family", "Thrillers"],
  wide: ["Continue watching", "Recently added episodes", "Clips and trailers"],
  featured: ["Staff picks", "Award winners", "Only here"],
  list: ["Top 10 today", "Up next", "Most watched this week"],
  grid: ["Browse by channel", "Collections", "Genres"],
};

/** Height of a row's items (under its title). */
export function bodyHeight(kind: Kind): number {
  if (kind === "list") return LIST.visible * (LIST.h + LIST.gap) - LIST.gap;
  const s = SIZES[kind];
  if (kind === "grid") return (SIZES.grid.count / GRID_COLUMNS) * (s.h + s.caption + s.gap) - s.gap;
  return s.h + s.caption;
}

/** Items in a row of that kind. */
export function itemCount(kind: Kind): number {
  return kind === "list" ? LIST.count : SIZES[kind].count;
}

/** The rows of the scene: `count` rows (10 to 60) of the cycle. */
export function makeRows(count: number): Row[] {
  const n = Math.max(CYCLE.length, Math.min(60, Math.floor(count) || 30));
  const rows: Row[] = [];
  const seen: Record<string, number> = {};
  let top = ROWS_Y;
  let id = 0;
  for (let r = 0; r < n; r++) {
    const kind = CYCLE[r % CYCLE.length]!;
    const k = (seen[kind] = (seen[kind] || 0) + 1) - 1;
    const names = TITLES[kind];
    const title = names[k % names.length]! + (k >= names.length ? ` ${Math.floor(k / names.length) + 1}` : "");
    const items: Item[] = [];
    for (let i = 0; i < itemCount(kind); i++, id++) {
      const src =
        kind === "banner"
          ? image("banner", k * 3 + i)
          : kind === "poster" || kind === "featured"
            ? image(kind, r * 17 + i)
            : image(kind === "wide" ? "wide" : "thumb", r * 11 + i);
      items.push({
        id,
        title: `${WORDS[(id * 7) % 20]} ${WORDS[(id * 3 + 5) % 20]} ${id + 1}`,
        subtitle: `Season ${(id % 4) + 1}, episode ${(id % 9) + 1}  ·  ${30 + (id % 4) * 15} min`,
        image: src,
      });
    }
    const height = TITLE_H + bodyHeight(kind) + ROW_GAP;
    rows.push({ kind, index: r, title, top, height, items });
    top += height;
  }
  return rows;
}

/** The rows of the page: ?rows=<n> (default 30). */
export function rowsParam(search: string): Row[] {
  const v = new URLSearchParams(search).get("rows");
  return makeRows(v ? Number(v) : 30);
}

/** Height of the whole page. */
export function pageHeight(rows: Row[]): number {
  const last = rows[rows.length - 1]!;
  return last.top + last.height;
}

/** The page offset that shows row `r`, as both apps scroll it. */
export function pageOffset(rows: Row[], r: number): number {
  const max = Math.max(0, pageHeight(rows) - STAGE.height);
  return Math.max(0, Math.min(max, rows[r]!.top - SCROLL_TOP));
}

/** The rail offset that puts item `index` at the left (clamped at the end), as both apps scroll it. */
export function railOffset(kind: Kind, index: number): number {
  const s = SIZES[kind as keyof typeof SIZES];
  const step = s.w + s.gap;
  const max = Math.max(0, PAD * 2 + s.count * step - s.gap - STAGE.width);
  return Math.max(0, Math.min(max, index * step));
}

/** The list offset that shows item `index` (second from the top when it can), as both apps scroll it. */
export function listOffset(index: number): number {
  return Math.max(0, Math.min(LIST.count - LIST.visible, index - 1)) * (LIST.h + LIST.gap);
}

/**
 * Rows made around the screen when the page is virtual (the default; ?vvirtual=0 makes every row):
 * a screen's height above and below what the page shows for row `r`, measured on the page's target
 * offset. One key moves the page by at most a row (under 720 px), so a row leaves while it is off
 * the screen at both ends of the scroll. Returns the first and last row index made.
 */
export function rowWindow(rows: Row[], r: number): [number, number] {
  const offset = pageOffset(rows, r);
  const lo = offset - STAGE.height;
  const hi = offset + STAGE.height * 2;
  let first = r;
  let last = r;
  while (first > 0 && rows[first - 1]!.top + rows[first - 1]!.height > lo) first--;
  while (last < rows.length - 1 && rows[last + 1]!.top < hi) last++;
  return [first, last];
}

/** ?vvirtual=0: every row is made (default: only `rowWindow`'s). */
export const virtualRowsParam = (search: string) => new URLSearchParams(search).get("vvirtual") !== "0";

/** Whether a kind is a horizontal rail. */
export const isRail = (kind: Kind) => kind !== "list" && kind !== "grid";

/** Size of item `i`'s focus box, and where it is on the page (its row's rail or list at `offset`). */
function itemRect(row: Row, i: number, offset: number): { x: number; y: number; w: number; h: number } {
  const y0 = row.top + TITLE_H;
  if (row.kind === "list") return { x: PAD, y: y0 + i * (LIST.h + LIST.gap) - offset, w: LIST.w, h: LIST.h };
  const s = SIZES[row.kind];
  const h = s.h + s.caption;
  if (row.kind === "grid") {
    const c = i % GRID_COLUMNS;
    const r = Math.floor(i / GRID_COLUMNS);
    return { x: PAD + c * (s.w + s.gap), y: y0 + r * (h + s.gap), w: s.w, h };
  }
  return { x: PAD + i * (s.w + s.gap) - offset, y: y0, w: s.w, h };
}

/** The images on the first screen (the page and rails not scrolled), with the size they are drawn at. */
export function firstScreenImages(rows: Row[]): { src: string; w: number; h: number }[] {
  const out: { src: string; w: number; h: number }[] = [];
  for (const row of rows) {
    if (row.top >= STAGE.height) break;
    row.items.forEach((item, i) => {
      const b = itemRect(row, i, 0);
      if (row.kind === "list" && i >= LIST.visible) return;
      if (b.x >= STAGE.width || b.y >= STAGE.height) return;
      const s = row.kind === "list" ? { w: LIST.thumb, h: LIST.h } : SIZES[row.kind];
      out.push({ src: item.image, w: s.w, h: s.h });
    });
  }
  return out;
}

/** Center of item `i` of row `r` on the page, with the row scrolled to show it. */
export function focusCenter(row: Row, i: number): [number, number] {
  const offset = row.kind === "list" ? listOffset(i) : row.kind === "grid" ? 0 : railOffset(row.kind, i);
  const b = itemRect(row, i, offset);
  return [b.x + b.w / 2, b.y + b.h / 2];
}

/**
 * The item a row is entered at with no memory, as @vie-stack/focus picks it: a rail, the item whose
 * center x is nearest to `from` (the rail not scrolled yet); a list entered along it, its near end;
 * a grid, the item nearest to `from`. `from` is a center on the page.
 */
export function entryIndex(row: Row, dir: "up" | "down", from: [number, number]): number {
  if (row.kind === "list") return dir === "down" ? 0 : LIST.count - 1;
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < row.items.length; i++) {
    const b = itemRect(row, i, 0);
    const dx = b.x + b.w / 2 - from[0];
    const dy = b.y + b.h / 2 - from[1];
    const d = row.kind === "grid" ? Math.hypot(dx, dy) : Math.abs(dx);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Center y of menu item `k` on the screen. */
export const menuCenterY = (k: number) => MENU.top + k * (MENU.itemH + MENU.gap) + MENU.itemH / 2;

/** The menu item nearest to a screen y (the menu is entered there). */
export function menuEntry(y: number): number {
  let best = 0;
  for (let k = 1; k < MENU.labels.length; k++)
    if (Math.abs(menuCenterY(k) - y) < Math.abs(menuCenterY(best) - y)) best = k;
  return best;
}

/** One key press of the script. */
export interface Press {
  key: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";
  /** Rest after the press, in ms. */
  wait: number;
  /** The part of the script it belongs to (a row kind visited along, "menu", "scroll down", "scroll up"). */
  phase: string;
  /** Where focus lands: the kind of its row, or "menu". */
  kind: string;
  /** The focus label after it: "<row>:<item>" or "menu:<k>". */
  expect: string;
}

/**
 * The key script of the mixed scene. Along the first cycle (rows 0 to 9): right along each rail and
 * back fast, down through the vertical list and back up a little, around the grid. Then left into
 * the side menu, down it and up again, right back. Then down through every row to the last (300 ms
 * a key: the page and the rails finish moving between keys), and up to the top at 120 ms a key
 * (a held key). Every press says where focus should land; with `virtualRows`, a row that left the
 * window of made rows (`rowWindow`) is entered again as a new one.
 */
export function mixedScript(rows: Row[], virtualRows = true, pass = 1): Press[] {
  const out: Press[] = [];
  const memory: (number | undefined)[] = rows.map(() => undefined);
  let row = 0;
  let item = 0;
  let menu = -1;
  memory[0] = 0;
  let phase = "";
  const at = () => rows[row]!;
  const fail = (key: string) => {
    throw new Error(`mixedScript: ${key} at ${menu >= 0 ? "menu:" + menu : row + ":" + item} has nowhere to go`);
  };
  const enter = (r: number, dir: "up" | "down") => {
    const from = focusCenter(at(), item);
    row = r;
    const m = memory[r];
    item = m !== undefined ? m : entryIndex(at(), dir, from);
  };
  const press = (key: Press["key"], wait: number) => {
    const kind = at().kind;
    const cols = kind === "grid" ? GRID_COLUMNS : 1;
    const n = at().items.length;
    if (menu >= 0) {
      if (key === "ArrowDown" && menu < MENU.labels.length - 1) menu++;
      else if (key === "ArrowUp" && menu > 0) menu--;
      else if (key === "ArrowRight") menu = -1;
      else fail(key);
    } else if (key === "ArrowLeft") {
      if (isRail(kind) ? item > 0 : kind === "grid" ? item % cols > 0 : false) item--;
      else {
        const [, y] = focusCenter(at(), item);
        menu = menuEntry(y - pageOffset(rows, row));
      }
    } else if (key === "ArrowRight") {
      if (isRail(kind) ? item < n - 1 : kind === "grid" ? item % cols < cols - 1 : false) item++;
      else fail(key);
    } else {
      const down = key === "ArrowDown";
      const step = kind === "list" ? 1 : kind === "grid" ? cols : 0;
      if (step && (down ? item + step < n : item - step >= 0)) item += down ? step : -step;
      else if (down ? row < rows.length - 1 : row > 0) enter(row + (down ? 1 : -1), down ? "down" : "up");
      else fail(key);
    }
    if (menu < 0) memory[row] = item;
    // A row that is not made any more forgets where focus was in it (its nodes and groups are new).
    if (virtualRows) {
      const [first, last] = rowWindow(rows, row);
      for (let r = 0; r < rows.length; r++) if (r < first || r > last) memory[r] = undefined;
    }
    out.push({
      key,
      wait,
      phase,
      kind: menu >= 0 ? "menu" : at().kind,
      expect: menu >= 0 ? `menu:${menu}` : `${row}:${item}`,
    });
  };
  const times = (key: Press["key"], count: number, every: number, after = every) => {
    for (let i = 0; i < count; i++) press(key, i === count - 1 ? after : every);
  };

  // `pass` 2: the script run again in the same page (?warm) starts where the first left focus and
  // memory: the first pass is simulated, then the second is returned.
  for (let p = 1; p <= pass; p++) {
    out.length = 0;
    // Along the first cycle: one of each kind.
    for (let r = 0; r < CYCLE.length; r++) {
      phase = rows[r]!.kind;
      if (r > 0) press("ArrowDown", 500);
      const kind = at().kind;
      const n = at().items.length;
      if (isRail(kind)) {
        const moves = Math.min(n - 1 - item, 10);
        times("ArrowRight", moves, 150, 400);
        times("ArrowLeft", moves, 60, 400);
      } else if (kind === "list") {
        times("ArrowDown", n - 1 - item, 180, 300);
        times("ArrowUp", 3, 120, 300);
        times("ArrowDown", 3, 120, 400);
      } else {
        times("ArrowRight", GRID_COLUMNS - 1 - (item % GRID_COLUMNS), 150, 300);
        times("ArrowDown", n / GRID_COLUMNS - 1 - Math.floor(item / GRID_COLUMNS), 250, 300);
        times("ArrowLeft", GRID_COLUMNS - 1, 120, 400);
      }
    }
    // The side menu, from the start of the last row of the cycle.
    phase = "menu";
    times("ArrowLeft", item, 60, 400);
    press("ArrowLeft", 400);
    const entered = menu;
    times("ArrowDown", MENU.labels.length - 1 - menu, 150, 300);
    times("ArrowUp", MENU.labels.length - 1, 150, 300);
    times("ArrowDown", entered, 150, 300);
    press("ArrowRight", 500);
    // Down through every row, then up to the top, held.
    phase = "scroll down";
    // `press` moves `row` (a function, so the linter sees it change).
    const current = () => row;
    while (current() < rows.length - 1) press("ArrowDown", 300);
    out[out.length - 1]!.wait = 600;
    phase = "scroll up";
    while (current() > 0) press("ArrowUp", 120);
    out[out.length - 1]!.wait = 0;
  }
  return out;
}
