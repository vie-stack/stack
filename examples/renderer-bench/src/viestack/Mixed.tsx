/** @jsxImportSource @js-stack/renderer/solid */
// The mixed scene (src/mixed/scene.ts) on @js-stack/renderer and @vie-stack/focus: rails (virtual
// unless ?virtual=0), vertical lists, grids, and the side menu. Focus draws a ring outside the item
// and changes its background; nothing scales.
import { For, createMemo, createSignal, onCleanup } from "solid-js";
import { Node, type Renderer } from "@js-stack/renderer";
import type { Animator, ScrollAnimator } from "@js-stack/renderer/animation";
import { createVirtualList, type VirtualList } from "@js-stack/renderer/virtual";
import { registerFocus, renderInto, unregisterFocus } from "@js-stack/renderer/solid";
import type { GroupOptions } from "@vie-stack/focus";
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
  listOffset,
  pageOffset,
  rowWindow,
  type Item,
  type Row,
  type Size,
} from "../mixed/scene";

interface Ctx {
  animator: Animator;
  /** Scrolls a rail of items `step` apart: the animator, or a glide (?glide). */
  railAnimator(step: number): ScrollAnimator;
  renderer: Renderer;
  rows: Row[];
  preload: number;
  scrollPage(row: number): void;
}

/** The ring outside a focused box of `w` x `h` with corners of `radius`. */
function Ring(props: { w: number; h: number; radius: number; on: boolean }) {
  return (
    <view
      x={-RING}
      y={-RING}
      w={props.w + RING * 2}
      h={props.h + RING * 2}
      radius={props.radius + RING}
      color={COLORS.ring}
      alpha={props.on ? 1 : 0}
    />
  );
}

/** An item of a rail or a grid: the image, its caption under it. */
function Tile(props: {
  item: Item;
  size: Size;
  label: string;
  index: number;
  autofocus?: boolean;
  onFocus?(index: number): void;
}) {
  const [focused, setFocused] = createSignal(false);
  const s = props.size;
  return (
    <view
      w={s.w}
      h={s.h + s.caption}
      focusable
      focusOrder={props.index}
      autofocus={props.autofocus}
      onFocusChange={(f) => {
        setFocused(f);
        if (!f) return;
        focusLabel(props.label);
        if (props.onFocus) props.onFocus(props.index);
      }}
    >
      <Ring w={s.w} h={s.h + s.caption} radius={RADIUS} on={focused()} />
      <view w={s.w} h={s.h + s.caption} radius={RADIUS} color={focused() ? FOCUS_BG : COLORS.card} />
      <view w={s.w} h={s.h} radius={RADIUS} color={COLORS.card} src={props.item.image} />
      <text
        x={12}
        y={s.h + Math.round((s.caption - s.font) / 2) - 2}
        w={s.w - 24}
        fontSize={s.font}
        maxLines={1}
        fontFamily={FONT}
        color={focused() ? COLORS.text : COLORS.muted}
      >
        {props.item.title}
      </text>
    </view>
  );
}

function RowView(props: { row: Row; ctx: Ctx; group: GroupOptions; children: unknown }) {
  return (
    <view
      y={props.row.top}
      w={STAGE.width}
      h={props.row.height}
      focusGroup={props.group}
      focusOrder={props.row.index}
      onWithinChange={(w) => w && props.ctx.scrollPage(props.row.index)}
    >
      <text x={PAD} fontSize={32} fontFamily={FONT} color={COLORS.text}>
        {props.row.title}
      </text>
      {props.children}
    </view>
  );
}

// The first item of the first row takes focus once: a virtual rail makes its items again.
let autofocused = false;
function takeAutofocus(row: number, item: number): boolean {
  if (autofocused || row !== 0 || item !== 0) return false;
  autofocused = true;
  return true;
}

function Rail(props: { row: Row; ctx: Ctx; virtual: boolean }) {
  const row = props.row;
  const s = SIZES[row.kind as keyof typeof SIZES];
  const count = row.items.length;
  let list: VirtualList | undefined;
  let content!: Node;
  const disposers = new Map<number, () => void>();
  const step = s.w + s.gap;
  const rail = props.ctx.railAnimator(step);
  const onFocus = (i: number) => {
    // Entered from another row (Up or Down): jump (see `lastKey`).
    const animate = !lastKey.vertical;
    if (list) list.scrollTo(i, animate);
    else {
      const x = -Math.min(Math.max(0, PAD * 2 + count * step - s.gap - STAGE.width), i * step);
      if (animate) rail.tween(content, { x }, { duration: 250 });
      else {
        rail.stop(content, "x");
        content.x = x;
      }
    }
  };
  const tile = (item: Item, i: number) => (
    <Tile
      item={item}
      size={s}
      label={`${row.index}:${i}`}
      index={i}
      autofocus={takeAutofocus(row.index, i)}
      onFocus={onFocus}
    />
  );
  // A row the page no longer makes takes its virtual rail's items with it.
  onCleanup(() => {
    if (list) list.destroy();
    disposers.forEach((d) => d());
    disposers.clear();
  });
  const viewport = (n: Node) => {
    if (!props.virtual) return;
    list = createVirtualList({
      parent: n,
      count,
      itemSize: s.w,
      gap: s.gap,
      padding: PAD,
      viewport: STAGE.width,
      animator: rail,
      duration: 250,
      create(i) {
        const holder = new Node();
        disposers.set(
          i,
          renderInto(() => tile(row.items[i]!, i), holder),
        );
        return holder;
      },
      preload: props.ctx.preload,
      preloadItem: (i) => props.ctx.renderer.preload(row.items[i]!.image, s.w, s.h),
      mounted: (_i, node) => registerFocus(node),
      destroy(i, node) {
        unregisterFocus(node);
        const d = disposers.get(i);
        disposers.delete(i);
        if (d) d();
      },
    });
  };
  return (
    <RowView row={row} ctx={props.ctx} group={{ topology: "row", memory: true }}>
      <view ref={viewport} y={TITLE_H} w={STAGE.width} h={s.h + s.caption}>
        {props.virtual ? null : (
          <view ref={content} layer layout="row" itemSize={s.w} gap={s.gap} padding={[0, PAD, 0, PAD]}>
            <For each={row.items}>{(item, i) => tile(item, i())}</For>
          </view>
        )}
      </view>
    </RowView>
  );
}

function ListItem(props: { item: Item; label: string; index: number; onFocus(index: number): void }) {
  const [focused, setFocused] = createSignal(false);
  return (
    <view
      y={props.index * (LIST.h + LIST.gap)}
      w={LIST.w}
      h={LIST.h}
      focusable
      focusOrder={props.index}
      onFocusChange={(f) => {
        setFocused(f);
        if (!f) return;
        focusLabel(props.label);
        props.onFocus(props.index);
      }}
    >
      <Ring w={LIST.w} h={LIST.h} radius={RADIUS} on={focused()} />
      <view w={LIST.w} h={LIST.h} radius={RADIUS} color={focused() ? FOCUS_BG : COLORS.card} />
      <view w={LIST.thumb} h={LIST.h} radius={RADIUS} color={COLORS.card} src={props.item.image} />
      <text
        x={LIST.thumb + 24}
        y={22}
        w={LIST.w - LIST.thumb - 48}
        fontSize={LIST.font}
        maxLines={1}
        fontFamily={FONT}
        color={focused() ? COLORS.text : COLORS.muted}
      >
        {props.item.title}
      </text>
      <text x={LIST.thumb + 24} y={70} fontSize={20} maxLines={1} fontFamily={FONT} color={COLORS.muted}>
        {props.item.subtitle}
      </text>
    </view>
  );
}

/** A vertical list: 4 rows shown in a clip, the others scrolled in. */
function List(props: { row: Row; ctx: Ctx }) {
  let content!: Node;
  const m = RING + 2;
  const onFocus = (i: number) => props.ctx.animator.tween(content, { y: m - listOffset(i) }, { duration: 250 });
  return (
    <RowView row={props.row} ctx={props.ctx} group={{ topology: "column", memory: true }}>
      <view
        x={PAD - m}
        y={TITLE_H - m}
        w={LIST.w + m * 2}
        h={LIST.visible * (LIST.h + LIST.gap) - LIST.gap + m * 2}
        clip
      >
        <view ref={content} x={m} y={m}>
          <For each={props.row.items}>
            {(item, i) => <ListItem item={item} label={`${props.row.index}:${i()}`} index={i()} onFocus={onFocus} />}
          </For>
        </view>
      </view>
    </RowView>
  );
}

function Grid(props: { row: Row; ctx: Ctx }) {
  const s = SIZES.grid;
  return (
    <RowView row={props.row} ctx={props.ctx} group={{ topology: "grid", columns: GRID_COLUMNS, memory: true }}>
      <For each={props.row.items}>
        {(item, i) => (
          <view
            x={PAD + (i() % GRID_COLUMNS) * (s.w + s.gap)}
            y={TITLE_H + Math.floor(i() / GRID_COLUMNS) * (s.h + s.caption + s.gap)}
          >
            <Tile item={item} size={s} label={`${props.row.index}:${i()}`} index={i()} />
          </view>
        )}
      </For>
    </RowView>
  );
}

function MenuItem(props: { label: string; index: number }) {
  const [focused, setFocused] = createSignal(false);
  return (
    <view
      x={MENU.x}
      y={MENU.top + props.index * (MENU.itemH + MENU.gap)}
      w={MENU.itemW}
      h={MENU.itemH}
      focusable
      focusOrder={props.index}
      onFocusChange={(f) => {
        setFocused(f);
        if (f) focusLabel(`menu:${props.index}`);
      }}
    >
      <Ring w={MENU.itemW} h={MENU.itemH} radius={MENU.itemH / 2} on={focused()} />
      <view w={MENU.itemW} h={MENU.itemH} radius={MENU.itemH / 2} color={focused() ? FOCUS_BG : MENU_BG} />
      <text x={28} y={16} fontSize={28} fontFamily={FONT} color={focused() ? COLORS.text : COLORS.muted}>
        {props.label}
      </text>
    </view>
  );
}

function Menu() {
  return (
    <view w={MENU.width} h={STAGE.height} focusGroup={{ topology: "column", memory: true }} focusOrder={0}>
      <view w={MENU.width} h={STAGE.height} color={MENU_BG} />
      <text x={MENU.x + 8} y={80} fontSize={36} fontFamily={FONT} color={COLORS.accent}>
        STACK TV
      </text>
      <For each={MENU.labels}>{(label, i) => <MenuItem label={label} index={i()} />}</For>
    </view>
  );
}

export function MixedApp(props: {
  animator: Animator;
  /** Scrolls a rail of items `step` apart (a glide with ?glide). */
  railAnimator(step: number): ScrollAnimator;
  renderer: Renderer;
  rows: Row[];
  virtual: boolean;
  /** Only the rows of `rowWindow` exist (?vvirtual=0: every row). */
  virtualRows: boolean;
  preload: number;
}) {
  let page!: Node;
  const [focusRow, setFocusRow] = createSignal(0);
  const shown = createMemo(() => {
    if (!props.virtualRows) return props.rows;
    const [first, last] = rowWindow(props.rows, focusRow());
    return props.rows.slice(first, last + 1);
  });
  const ctx: Ctx = {
    animator: props.animator,
    railAnimator: props.railAnimator,
    renderer: props.renderer,
    rows: props.rows,
    preload: props.preload,
    scrollPage: (r) => {
      setFocusRow(r);
      props.animator.tween(page, { y: -pageOffset(props.rows, r) }, { duration: 300 });
    },
  };
  return (
    <view w={STAGE.width} h={STAGE.height} focusGroup={{ topology: "row" }}>
      <view ref={page} layer focusGroup={{ topology: "column", memory: true }} focusOrder={1}>
        <For each={shown()}>
          {(row) =>
            row.kind === "list" ? (
              <List row={row} ctx={ctx} />
            ) : row.kind === "grid" ? (
              <Grid row={row} ctx={ctx} />
            ) : (
              <Rail row={row} ctx={ctx} virtual={props.virtual} />
            )
          }
        </For>
      </view>
      <Menu />
    </view>
  );
}
