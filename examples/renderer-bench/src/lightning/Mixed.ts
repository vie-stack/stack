// The mixed scene (src/mixed/scene.ts) directly on @lightningjs/renderer 3: a side menu and rows of
// banners, posters, wide cards, featured posters, clipped vertical lists and 6x3 grids. Rows exist
// only in `rowWindow` around the focused row (?vvirtual=0 makes every row), and focus follows the
// exact same rules as @vie-stack/focus and `mixedScript` so every key lands alike (0 mismatches).
import type { INode, RendererMain } from "@lightningjs/renderer";
import { focusLabel, lastKey } from "../mixed/run";
import {
  COLORS,
  FOCUS_BG,
  FONT,
  GRID_COLUMNS,
  LIST,
  MENU,
  MENU_BG,
  PAD,
  RADIUS,
  RING,
  SIZES,
  STAGE,
  TITLE_H,
  entryIndex,
  focusCenter,
  isRail,
  listOffset,
  menuEntry,
  pageOffset,
  railOffset,
  rowWindow,
  type Item,
  type Row as RowData,
  type Size,
} from "../mixed/scene";
import { animateTo, hex, stopAnim } from "./util";

const C = {
  card: hex(COLORS.card),
  text: hex(COLORS.text),
  muted: hex(COLORS.muted),
  accent: hex(COLORS.accent),
  ring: hex(COLORS.ring),
  focus: hex(FOCUS_BG),
  menu: hex(MENU_BG),
  white: 0xffffffff,
};

interface FocusItem {
  setFocused(on: boolean): void;
}

interface BuiltRow {
  node: INode;
  items: FocusItem[];
  scrollTo?(index: number, animate: boolean): void;
}

function createRing(renderer: RendererMain, parent: INode, w: number, h: number, radius: number): INode {
  return renderer.createNode({
    parent,
    x: -RING,
    y: -RING,
    w: w + RING * 2,
    h: h + RING * 2,
    color: C.ring,
    alpha: 0,
    shader: renderer.createShader("rounded", { radius: radius + RING }),
  });
}

function createTile(renderer: RendererMain, parent: INode, x: number, y: number, item: Item, s: Size): FocusItem {
  const wrap = renderer.createNode({ parent, x, y, color: 0 });
  const ring = createRing(renderer, wrap, s.w, s.h + s.caption, RADIUS);
  const bg = renderer.createNode({
    parent: wrap,
    w: s.w,
    h: s.h + s.caption,
    color: C.card,
    shader: renderer.createShader("rounded", { radius: RADIUS }),
  });
  renderer.createNode({
    parent: wrap,
    w: s.w,
    h: s.h,
    color: C.white,
    src: item.image,
    shader: renderer.createShader("rounded", { radius: RADIUS }),
  });
  const title = renderer.createTextNode({
    parent: wrap,
    x: 12,
    y: s.h + Math.round((s.caption - s.font) / 2) - 2,
    maxWidth: s.w - 24,
    contain: "width",
    fontSize: s.font,
    maxLines: 1,
    fontFamily: FONT,
    color: C.muted,
    text: item.title,
  });
  return {
    setFocused(on: boolean) {
      ring.alpha = on ? 1 : 0;
      bg.color = on ? C.focus : C.card;
      title.color = on ? C.text : C.muted;
    },
  };
}

function buildRowWrap(renderer: RendererMain, parent: INode, row: RowData): INode {
  // Explicit row height lets Lightning cull off-screen rows cleanly (especially with ?vvirtual=0).
  const wrap = renderer.createNode({
    parent,
    y: row.top,
    w: STAGE.width,
    h: row.height,
    color: 0,
  });
  renderer.createTextNode({
    parent: wrap,
    x: PAD,
    fontSize: 32,
    fontFamily: FONT,
    color: C.text,
    text: row.title,
  });
  return wrap;
}

function buildRail(renderer: RendererMain, parent: INode, row: RowData): BuiltRow {
  const s = SIZES[row.kind as keyof typeof SIZES];
  const node = buildRowWrap(renderer, parent, row);
  // w/h 0 so the track inherits the row's renderState and is never culled as x scrolls left.
  const track = renderer.createNode({ parent: node, x: PAD, y: TITLE_H, color: 0 });
  const step = s.w + s.gap;
  const items = row.items.map((item, i) => createTile(renderer, track, i * step, 0, item, s));
  return {
    node,
    items,
    scrollTo(i: number, animate: boolean) {
      const target = PAD - railOffset(row.kind, i);
      if (track.x === target) return;
      if (animate) animateTo(track, { x: target }, 250);
      else {
        stopAnim(track);
        track.x = target;
      }
    },
  };
}

function buildList(renderer: RendererMain, parent: INode, row: RowData): BuiltRow {
  const node = buildRowWrap(renderer, parent, row);
  const m = RING + 2;
  const height = LIST.visible * (LIST.h + LIST.gap) - LIST.gap;
  const clip = renderer.createNode({
    parent: node,
    x: PAD - m,
    y: TITLE_H - m,
    w: LIST.w + m * 2,
    h: height + m * 2,
    clipping: true,
    color: 0,
  });
  // w/h 0 so the inner column inherits the clip box's renderState as y scrolls up.
  const content = renderer.createNode({ parent: clip, x: m, y: m, color: 0 });
  const items = row.items.map((item, i) => {
    const wrap = renderer.createNode({ parent: content, y: i * (LIST.h + LIST.gap), color: 0 });
    const ring = createRing(renderer, wrap, LIST.w, LIST.h, RADIUS);
    const bg = renderer.createNode({
      parent: wrap,
      w: LIST.w,
      h: LIST.h,
      color: C.card,
      shader: renderer.createShader("rounded", { radius: RADIUS }),
    });
    renderer.createNode({
      parent: wrap,
      w: LIST.thumb,
      h: LIST.h,
      color: C.white,
      src: item.image,
      shader: renderer.createShader("rounded", { radius: RADIUS }),
    });
    const title = renderer.createTextNode({
      parent: wrap,
      x: LIST.thumb + 24,
      y: 22,
      maxWidth: LIST.w - LIST.thumb - 48,
      contain: "width",
      fontSize: LIST.font,
      maxLines: 1,
      fontFamily: FONT,
      color: C.muted,
      text: item.title,
    });
    renderer.createTextNode({
      parent: wrap,
      x: LIST.thumb + 24,
      y: 70,
      fontSize: 20,
      maxLines: 1,
      fontFamily: FONT,
      color: C.muted,
      text: item.subtitle,
    });
    return {
      setFocused(on: boolean) {
        ring.alpha = on ? 1 : 0;
        bg.color = on ? C.focus : C.card;
        title.color = on ? C.text : C.muted;
      },
    };
  });
  return {
    node,
    items,
    scrollTo(i: number, animate: boolean) {
      const target = m - listOffset(i);
      if (content.y === target) return;
      if (animate) animateTo(content, { y: target }, 250);
      else {
        stopAnim(content);
        content.y = target;
      }
    },
  };
}

function buildGrid(renderer: RendererMain, parent: INode, row: RowData): BuiltRow {
  const s = SIZES.grid;
  const node = buildRowWrap(renderer, parent, row);
  const items = row.items.map((item, i) => {
    const col = i % GRID_COLUMNS;
    const line = Math.floor(i / GRID_COLUMNS);
    return createTile(renderer, node, PAD + col * (s.w + s.gap), TITLE_H + line * (s.h + s.caption + s.gap), item, s);
  });
  return { node, items };
}

function buildRow(renderer: RendererMain, parent: INode, row: RowData): BuiltRow {
  if (row.kind === "list") return buildList(renderer, parent, row);
  if (row.kind === "grid") return buildGrid(renderer, parent, row);
  return buildRail(renderer, parent, row);
}

export function mountMixed(renderer: RendererMain, rows: RowData[], virtualRows: boolean): void {
  const root = renderer.root;
  // w/h 0 so the scrolling page inherits root's InViewport state and never culls rows scrolled past 1080 px.
  const page = renderer.createNode({ parent: root, color: 0 });

  // Fixed side menu, above the page so scrolled rail captions stay behind it.
  const menuPanel = renderer.createNode({
    parent: root,
    w: MENU.width,
    h: STAGE.height,
    color: C.menu,
    zIndex: 2,
  });
  renderer.createTextNode({
    parent: menuPanel,
    x: MENU.x + 8,
    y: 80,
    fontSize: 36,
    fontFamily: FONT,
    color: C.accent,
    text: "STACK TV",
  });
  const menuItems: FocusItem[] = MENU.labels.map((label, k) => {
    const wrap = renderer.createNode({
      parent: menuPanel,
      x: MENU.x,
      y: MENU.top + k * (MENU.itemH + MENU.gap),
      color: 0,
    });
    const ring = createRing(renderer, wrap, MENU.itemW, MENU.itemH, MENU.itemH / 2);
    const bg = renderer.createNode({
      parent: wrap,
      w: MENU.itemW,
      h: MENU.itemH,
      color: C.menu,
      shader: renderer.createShader("rounded", { radius: MENU.itemH / 2 }),
    });
    const text = renderer.createTextNode({
      parent: wrap,
      x: 28,
      y: 16,
      fontSize: 28,
      fontFamily: FONT,
      color: C.muted,
      text: label,
    });
    return {
      setFocused(on: boolean) {
        ring.alpha = on ? 1 : 0;
        bg.color = on ? C.focus : C.menu;
        text.color = on ? C.text : C.muted;
      },
    };
  });

  const built = new Map<number, BuiltRow>();
  const memory: (number | undefined)[] = rows.map(() => undefined);

  const syncWindow = (focusRow: number) => {
    const [first, last] = virtualRows ? rowWindow(rows, focusRow) : [0, rows.length - 1];
    for (const [r, entry] of built) {
      if (r < first || r > last) {
        entry.node.destroy();
        built.delete(r);
        memory[r] = undefined;
      }
    }
    for (let r = first; r <= last; r++) {
      if (!built.has(r)) built.set(r, buildRow(renderer, page, rows[r]!));
    }
  };

  let row = 0;
  let item = 0;
  let menu = -1;
  memory[0] = 0;
  syncWindow(0);

  const setItemFocus = (on: boolean) => {
    if (menu >= 0) menuItems[menu]!.setFocused(on);
    else {
      const b = built.get(row);
      if (b) b.items[item]!.setFocused(on);
    }
  };

  const applyFocus = (rowChanged: boolean) => {
    setItemFocus(true);
    if (menu >= 0) {
      focusLabel(`menu:${menu}`);
      return;
    }
    memory[row] = item;
    focusLabel(`${row}:${item}`);
    const b = built.get(row);
    if (b && b.scrollTo) {
      const kind = rows[row]!.kind;
      // Rails entered from Up or Down jump to their offset (see `lastKey`).
      const animate = isRail(kind) ? !lastKey.vertical : true;
      b.scrollTo(item, animate);
    }
    if (rowChanged) animateTo(page, { y: -pageOffset(rows, row) }, 300);
  };

  applyFocus(false);

  const onKeyDown = (e: KeyboardEvent) => {
    const code = e.keyCode;
    const key =
      e.key === "ArrowLeft" || code === 37
        ? "left"
        : e.key === "ArrowRight" || code === 39
          ? "right"
          : e.key === "ArrowUp" || code === 38
            ? "up"
            : e.key === "ArrowDown" || code === 40
              ? "down"
              : "";
    if (!key) return;

    if (menu >= 0) {
      if (key === "down" && menu < MENU.labels.length - 1) {
        setItemFocus(false);
        menu++;
        applyFocus(false);
      } else if (key === "up" && menu > 0) {
        setItemFocus(false);
        menu--;
        applyFocus(false);
      } else if (key === "right") {
        setItemFocus(false);
        menu = -1;
        applyFocus(false);
      }
      e.preventDefault();
      return;
    }

    const r = rows[row]!;
    const kind = r.kind;
    const cols = kind === "grid" ? GRID_COLUMNS : 1;
    const n = r.items.length;

    if (key === "left") {
      if (isRail(kind) ? item > 0 : kind === "grid" ? item % cols > 0 : false) {
        setItemFocus(false);
        item--;
        applyFocus(false);
      } else {
        setItemFocus(false);
        const [, cy] = focusCenter(r, item);
        menu = menuEntry(cy - pageOffset(rows, row));
        applyFocus(false);
      }
      e.preventDefault();
    } else if (key === "right") {
      if (isRail(kind) ? item < n - 1 : kind === "grid" ? item % cols < cols - 1 : false) {
        setItemFocus(false);
        item++;
        applyFocus(false);
      }
      e.preventDefault();
    } else {
      const down = key === "down";
      const step = kind === "list" ? 1 : kind === "grid" ? cols : 0;
      if (step && (down ? item + step < n : item - step >= 0)) {
        setItemFocus(false);
        item += down ? step : -step;
        applyFocus(false);
      } else if (down ? row < rows.length - 1 : row > 0) {
        setItemFocus(false);
        const from = focusCenter(r, item);
        const to = row + (down ? 1 : -1);
        row = to;
        const m = memory[row];
        item = m !== undefined ? m : entryIndex(rows[row]!, down ? "down" : "up", from);
        syncWindow(row);
        applyFocus(true);
      }
      e.preventDefault();
    }
  };
  addEventListener("keydown", onKeyDown);
}
