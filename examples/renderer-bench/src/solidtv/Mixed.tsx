/** @jsxImportSource @solidtv/solid */
// The mixed scene (src/mixed/scene.ts) on @solidtv/solid: rails are Rows, the vertical lists
// Columns in a clipping view, the grids Columns of Rows (plinko), the side menu a Column. Focus
// draws a ring outside the item and changes its background; nothing scales.
//
// A Row or Column is entered at its `selected` child (0 at first). @vie-stack/focus enters a group it
// has not been in at the item nearest to the last focus (a column entered along it: its near end),
// so the page's Up/Down and the menu's Left set `selected` first, as `entryIndex` and `menuEntry`
// say: both apps then make the same moves, which the run checks. The page is a plain view with its
// own Up/Down, not a Column: rows are placed at their own y and only those of `rowWindow` exist
// (the same window as ours; ?vvirtual=0 makes every row), and a Column's `selected` is an index
// into its children, which changes as rows come and go.
import { For, createMemo, createSignal, onCleanup } from "solid-js";
import type { ElementNode } from "@solidtv/solid";
import { Column, Row } from "@solidtv/solid/primitives";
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
  listOffset,
  menuEntry,
  pageHeight,
  pageOffset,
  railOffset,
  rowWindow,
  type Item,
  type Row as RowData,
  type Size,
} from "../mixed/scene";

const hex = (c: string) => parseInt(c.slice(1), 16);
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

// Where focus is: a row and an item, or the menu.
const at = { row: 0, item: 0, menu: false };
function focusAt(row: number, item: number): void {
  at.row = row;
  at.item = item;
  at.menu = false;
  focusLabel(`${row}:${item}`);
}

function Ring(props: { w: number; h: number; radius: number; on: boolean }) {
  return (
    <view
      x={-RING}
      y={-RING}
      width={props.w + RING * 2}
      height={props.h + RING * 2}
      borderRadius={props.radius + RING}
      color={C.ring}
      alpha={props.on ? 1 : 0}
    />
  );
}

function Tile(props: { item: Item; size: Size; row: number; index: number }) {
  const [focused, setFocused] = createSignal(false);
  const s = props.size;
  return (
    <view
      width={s.w}
      height={s.h + s.caption}
      onFocusChanged={(f: boolean) => {
        setFocused(f);
        if (f) focusAt(props.row, props.index);
      }}
    >
      <Ring w={s.w} h={s.h + s.caption} radius={RADIUS} on={focused()} />
      <view width={s.w} height={s.h + s.caption} borderRadius={RADIUS} color={focused() ? C.focus : C.card} />
      <view width={s.w} height={s.h} borderRadius={RADIUS} color={C.white} src={props.item.image} />
      <text
        x={12}
        y={s.h + Math.round((s.caption - s.font) / 2) - 2}
        width={s.w - 24}
        contain="width"
        fontSize={s.font}
        maxLines={1}
        fontFamily={FONT}
        color={focused() ? C.text : C.muted}
      >
        {props.item.title}
      </text>
    </view>
  );
}

function RowView(props: { row: RowData; wrap: Nav; onFocus(): void; children: unknown }) {
  return (
    <view
      ref={props.wrap}
      y={props.row.top}
      width={STAGE.width}
      height={props.row.height}
      forwardFocus={1}
      onFocusChanged={(f: boolean) => f && props.onFocus()}
    >
      <text x={PAD} fontSize={32} fontFamily={FONT} color={C.text}>
        {props.row.title}
      </text>
      {props.children}
    </view>
  );
}

type Nav = (el: ElementNode) => void;

function Rail(props: { row: RowData; nav: Nav; wrap: Nav; onFocus(): void }) {
  const row = props.row;
  const s = SIZES[row.kind as keyof typeof SIZES];
  return (
    <RowView row={row} wrap={props.wrap} onFocus={props.onFocus}>
      <Row
        ref={props.nav}
        x={PAD}
        y={TITLE_H}
        height={s.h + s.caption}
        gap={s.gap}
        scroll="none"
        transition={{ x: { duration: 250, easing: "ease-out" } }}
        onSelectedChanged={(i: number, el: ElementNode) => {
          const x = PAD - railOffset(row.kind, i);
          if (el.x === x) return;
          // Entered from another row (Up or Down): jump (see `lastKey`).
          if (!lastKey.vertical) return void (el.x = x);
          const transition = el.transition;
          el.transition = undefined;
          el.x = x;
          el.transition = transition;
        }}
      >
        <For each={row.items}>{(item, i) => <Tile item={item} size={s} row={row.index} index={i()} />}</For>
      </Row>
    </RowView>
  );
}

function ListItem(props: { item: Item; row: number; index: number }) {
  const [focused, setFocused] = createSignal(false);
  return (
    <view
      width={LIST.w}
      height={LIST.h}
      onFocusChanged={(f: boolean) => {
        setFocused(f);
        if (f) focusAt(props.row, props.index);
      }}
    >
      <Ring w={LIST.w} h={LIST.h} radius={RADIUS} on={focused()} />
      <view width={LIST.w} height={LIST.h} borderRadius={RADIUS} color={focused() ? C.focus : C.card} />
      <view width={LIST.thumb} height={LIST.h} borderRadius={RADIUS} color={C.white} src={props.item.image} />
      <text
        x={LIST.thumb + 24}
        y={22}
        width={LIST.w - LIST.thumb - 48}
        contain="width"
        fontSize={LIST.font}
        maxLines={1}
        fontFamily={FONT}
        color={focused() ? C.text : C.muted}
      >
        {props.item.title}
      </text>
      <text x={LIST.thumb + 24} y={70} fontSize={20} maxLines={1} fontFamily={FONT} color={C.muted}>
        {props.item.subtitle}
      </text>
    </view>
  );
}

function List(props: { row: RowData; nav: Nav; wrap: Nav; onFocus(): void }) {
  const m = RING + 2;
  const [y, setY] = createSignal(m);
  const height = LIST.visible * (LIST.h + LIST.gap) - LIST.gap;
  return (
    <RowView row={props.row} wrap={props.wrap} onFocus={props.onFocus}>
      <view x={PAD - m} y={TITLE_H - m} width={LIST.w + m * 2} height={height + m * 2} clipping forwardFocus={0}>
        <Column
          ref={props.nav}
          x={m}
          y={y()}
          width={LIST.w}
          gap={LIST.gap}
          scroll="none"
          transition={{ y: { duration: 250, easing: "ease-out" } }}
          onSelectedChanged={(i: number) => setY(m - listOffset(i))}
        >
          <For each={props.row.items}>{(item, i) => <ListItem item={item} row={props.row.index} index={i()} />}</For>
        </Column>
      </view>
    </RowView>
  );
}

function Grid(props: { row: RowData; nav: Nav; wrap: Nav; onFocus(): void }) {
  const s = SIZES.grid;
  const lines: Item[][] = [];
  for (let i = 0; i < props.row.items.length; i += GRID_COLUMNS) lines.push(props.row.items.slice(i, i + GRID_COLUMNS));
  return (
    <RowView row={props.row} wrap={props.wrap} onFocus={props.onFocus}>
      <Column ref={props.nav} x={PAD} y={TITLE_H} width={STAGE.width - PAD} gap={s.gap} plinko scroll="none">
        <For each={lines}>
          {(line, r) => (
            <Row height={s.h + s.caption} gap={s.gap} scroll="none">
              <For each={line}>
                {(item, c) => <Tile item={item} size={s} row={props.row.index} index={r() * GRID_COLUMNS + c()} />}
              </For>
            </Row>
          )}
        </For>
      </Column>
    </RowView>
  );
}

function MenuItem(props: { label: string; index: number }) {
  const [focused, setFocused] = createSignal(false);
  return (
    <view
      width={MENU.itemW}
      height={MENU.itemH}
      onFocusChanged={(f: boolean) => {
        setFocused(f);
        if (!f) return;
        at.menu = true;
        focusLabel(`menu:${props.index}`);
      }}
    >
      <Ring w={MENU.itemW} h={MENU.itemH} radius={MENU.itemH / 2} on={focused()} />
      <view width={MENU.itemW} height={MENU.itemH} borderRadius={MENU.itemH / 2} color={focused() ? C.focus : C.menu} />
      <text x={28} y={16} fontSize={28} fontFamily={FONT} color={focused() ? C.text : C.muted}>
        {props.label}
      </text>
    </view>
  );
}

export function MixedApp(props: { rows: RowData[]; virtualRows: boolean }) {
  const rows = props.rows;
  const [y, setY] = createSignal(0);
  const [focusRow, setFocusRow] = createSignal(0);
  // The rows that exist: `rowWindow`'s around the screen, or every row (?vvirtual=0). A row that
  // leaves is made again as a new one, which @vie-stack/focus enters as a group it has not been in.
  const entered = rows.map((_, r) => r === 0);
  const shown = createMemo(() => {
    if (!props.virtualRows) return rows;
    const [first, last] = rowWindow(rows, focusRow());
    return rows.slice(first, last + 1);
  });
  const navs: (ElementNode | undefined)[] = [];
  const wraps: (ElementNode | undefined)[] = [];
  let menu!: ElementNode;
  // Up or Down out of a row: into the next row, at the item @vie-stack/focus would pick when it
  // has not been in it (its memory otherwise: the navigable's `selected`).
  const move = (dir: "up" | "down") =>
    function (this: ElementNode): boolean {
      if (at.menu) return false;
      const to = at.row + (dir === "down" ? 1 : -1);
      const wrap = wraps[to];
      if (to < 0 || to >= rows.length || !wrap) return false;
      if (!entered[to]) {
        entered[to] = true;
        const i = entryIndex(rows[to]!, dir, focusCenter(rows[at.row]!, at.item));
        const nav = navs[to]!;
        if (rows[to]!.kind === "grid") {
          nav.selected = Math.floor(i / GRID_COLUMNS);
          nav.children[nav.selected]!.selected = i % GRID_COLUMNS;
        } else nav.selected = i;
      }
      wrap.setFocus();
      return true;
    };
  const left = function (this: ElementNode): boolean {
    if (at.menu) return true;
    const [, cy] = focusCenter(rows[at.row]!, at.item);
    menu.selected = menuEntry(cy - pageOffset(rows, at.row));
    menu.setFocus();
    return true;
  };
  const right = function (this: ElementNode): boolean {
    if (!at.menu) return false;
    wraps[at.row]!.setFocus();
    return true;
  };
  let autofocused = false;
  return (
    <view width={STAGE.width} height={STAGE.height} onLeft={left} onRight={right}>
      {/* The height of every row, made or not (rows sit at their own y): @solidtv/renderer culls a
          view out of the screen with everything under it, and a view without a height is given
          its parent's 1080 px, so the rows below it would not draw once the page scrolls. */}
      <view
        y={y()}
        width={STAGE.width}
        height={pageHeight(rows)}
        transition={{ y: { duration: 300, easing: "ease-out" } }}
        onUp={move("up")}
        onDown={move("down")}
      >
        <For each={shown()}>
          {(row) => {
            const r = row.index;
            const nav = (el: ElementNode) => (navs[r] = el);
            const wrap = (el: ElementNode) => {
              wraps[r] = el;
              // The first row takes focus once (it is made again after scrolling back up).
              if (r === 0 && !autofocused) {
                autofocused = true;
                queueMicrotask(() => el.setFocus());
              }
            };
            onCleanup(() => {
              navs[r] = undefined;
              wraps[r] = undefined;
              entered[r] = false;
            });
            const onFocus = () => {
              setFocusRow(r);
              setY(-pageOffset(rows, r));
            };
            return row.kind === "list" ? (
              <List row={row} nav={nav} wrap={wrap} onFocus={onFocus} />
            ) : row.kind === "grid" ? (
              <Grid row={row} nav={nav} wrap={wrap} onFocus={onFocus} />
            ) : (
              <Rail row={row} nav={nav} wrap={wrap} onFocus={onFocus} />
            );
          }}
        </For>
      </view>
      {/* Above the page: the captions of cards scrolled under the menu would draw over it. */}
      <view width={MENU.width} height={STAGE.height} color={C.menu} zIndex={2}>
        <text x={MENU.x + 8} y={80} fontSize={36} fontFamily={FONT} color={C.accent}>
          STACK TV
        </text>
        <Column ref={menu} x={MENU.x} y={MENU.top} width={MENU.itemW} gap={MENU.gap} scroll="none">
          <For each={MENU.labels}>{(label, i) => <MenuItem label={label} index={i()} />}</For>
        </Column>
      </view>
    </view>
  );
}
