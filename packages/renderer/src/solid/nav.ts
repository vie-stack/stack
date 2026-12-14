// @js-stack/renderer/solid/nav: Row, Column and Grid for the Solid binding. Each is a focus group
// with a selected index, an `onSelectedChanged` callback, and scrolling that keeps the focused
// item in view (animated with an Animator; Row and Column can be virtual lists). Import it from
// "@js-stack/renderer/solid/nav"; the binding never imports it.
import { children, onCleanup, type Element as SolidElement } from "solid-js";
import type { ActionHandler, FocusEngine, FocusNode, GroupOptions } from "@vie-stack/focus";
import type { Easing, ScrollAnimator } from "../animation";
import { runLayout } from "../layout";
import { Node } from "../node";
import { createVirtualList, type VirtualList } from "../virtual";
import {
  createElement,
  effect,
  focusEngine,
  insert,
  insertNode,
  registerFocus,
  renderInto,
  setProp,
  unregisterFocus,
} from "../solid";

/**
 * How a list follows focus: `start` puts the focused item at `offset` from the start (the rail
 * style), `edge` scrolls only as much as needed to show it, `center` centres it, `none` does not
 * scroll. Every mode stops at the ends of the content.
 */
export type ScrollMode = "start" | "edge" | "center" | "none";

/** Props shared by {@link Row}, {@link Column} and {@link Grid}. */
export interface NavProps {
  x?: number;
  y?: number;
  /** The viewport's width and height (the visible part); scrolling keeps items inside it. */
  w?: number;
  h?: number;
  /** Clips the content to the viewport. Default `false`. */
  clip?: boolean;
  /** Space between items. Default 0. */
  gap?: number;
  /** Space before the first item and after the last, along the list. Default 0. */
  padding?: number;
  /** The index to select. Changing it focuses that item when focus is inside, else entering goes to it. */
  selected?: number;
  /**
   * The focused item changed (or `selected` was set while focus was elsewhere): its index and the
   * group's child at it (the item, or in a virtual list the one-item group that holds it).
   */
  onSelectedChanged?: (index: number, item: FocusNode) => void;
  /** Default `start`. */
  scroll?: ScrollMode;
  /** For `start`: where the item goes from the start of the viewport. Default: `padding`. */
  offset?: number;
  /**
   * Animates scrolling: an animator (`duration`, `easing`), or a glide from
   * `@js-stack/renderer/glide` for a constant speed. Without it, scrolling jumps.
   */
  animator?: ScrollAnimator;
  /** Milliseconds of a scroll. Default 250. */
  duration?: number;
  easing?: Easing;
  /** Past the last item, go to the first (and back). Default `false`. */
  wrap?: boolean;
  /**
   * Row and Column: an arrow along the list at its first or last item leaves it (the engine goes on
   * to the groups around it and its spatial fallback). Default `false`: it stops there, so a held
   * Right ends on the last card of a rail.
   */
  leave?: boolean;
  /** Focus goes into it when it is added. */
  autofocus?: boolean;
  /** See the focus engine's `onAction`. */
  onAction?: ActionHandler;
  /** Focus entered or left it. */
  onWithinChange?: (within: boolean) => void;
  /** Gets the group's focus node once its items are registered. */
  focusRef?: (group: FocusNode) => void;
  children?: unknown;
}

/** Props of {@link Row} and {@link Column}: with `count`, `itemSize` and `render` the list is virtual. */
export interface ListProps extends NavProps {
  /** Virtual: the number of items. Only the items on the screen (and `margin` on each side) exist. */
  count?: number;
  /** Virtual: the size of every item along the list. */
  itemSize?: number;
  /** Virtual: renders item `index` (instead of `children`). */
  render?: (index: number) => unknown;
  /** Virtual: items kept on each side beyond the visible ones. Default 2. */
  margin?: number;
  /** Virtual: see `createVirtualList`'s `preload` and `preloadItem`. */
  preload?: number;
  preloadItem?: (index: number) => (() => void) | void;
}

/** Props of {@link Grid}: rows of `columns` items of `itemWidth` x `itemHeight`; it scrolls by rows. */
export interface GridProps extends NavProps {
  columns: number;
  itemWidth: number;
  itemHeight: number;
}

// The reveal of each virtual list, by its group: makes the item of an order exist.
const reveals = new WeakMap<FocusNode, (order: number) => void>();

/**
 * For `createFocusMemory(engine, { reveal: revealFocus })`: makes the item `order` of a virtual
 * Row or Column exist (scrolled to, without animation) so the memory can focus it.
 */
export function revealFocus(group: FocusNode, order: number): void {
  const reveal = reveals.get(group);
  if (reveal) reveal(order);
}

/** A row: Left and Right move through its items. */
export function Row(props: ListProps): Node {
  return navigable(props, "row");
}

/** A column: Up and Down move through its items. */
export function Column(props: ListProps): Node {
  return navigable(props, "column");
}

/** A grid: rows of `columns` items; the four arrows move by one item or one row. */
export function Grid(props: GridProps): Node {
  return navigable(props, "grid");
}

function navigable(props: ListProps & Partial<GridProps>, kind: "row" | "column" | "grid"): Node {
  const row = kind === "row";
  const view = createElement("view") as Node;
  let group: FocusNode | undefined;
  let list: VirtualList | undefined;
  let content: Node;
  let selected = -1;
  const virtual = kind !== "grid" && props.render !== undefined;
  const engine = () => focusEngine() as FocusEngine;

  effect(
    () => [props.x || 0, props.y || 0, props.w, props.h, !!props.clip] as const,
    ([x, y, w, h, clip]) => {
      view.x = x;
      view.y = y;
      if (w !== undefined) view.w = w;
      if (h !== undefined) view.h = h;
      view.clip = clip;
    },
  );
  const options: GroupOptions = {
    topology: kind,
    columns: props.columns,
    wrap: props.wrap,
    memory: true,
  };
  setProp(view, "focusGroup", options);
  if (props.autofocus) setProp(view, "autofocus", true);
  setProp(view, "onAction", (a: Parameters<ActionHandler>[0], n: FocusNode) => {
    if (props.onAction && props.onAction(a, n) === true) return true;
    if (kind === "grid" || props.leave || props.wrap || !group || selected < 0) return false;
    const back = a === (row ? "left" : "up");
    if (!back && a !== (row ? "right" : "down")) return false;
    // shortcut: the ends are the first and last index, disabled items at an end are not skipped.
    const last = virtual ? (props.count || 0) - 1 : group.children.length - 1;
    return back ? selected === 0 : selected === last;
  });
  setProp(view, "onWithinChange", (w: boolean) => props.onWithinChange && props.onWithinChange(w));
  setProp(view, "focusRef", (g: FocusNode) => {
    group = g;
    if (virtual) reveals.set(g, (i) => list && list.scrollTo(i, false));
    if (props.selected !== undefined) select(props.selected, false);
    if (props.focusRef) props.focusRef(g);
  });

  if (virtual) {
    const disposers = new Map<number, () => void>();
    list = createVirtualList({
      parent: view,
      count: props.count || 0,
      itemSize: props.itemSize || 0,
      gap: props.gap,
      padding: props.padding,
      direction: row ? "row" : "column",
      viewport: row ? props.w : props.h,
      margin: props.margin,
      align: (props.scroll === "none" ? "start" : props.scroll) || "start",
      offset: props.offset === undefined ? 0 : props.offset - (props.padding || 0),
      animator: props.animator,
      duration: props.duration,
      easing: props.easing,
      preload: props.preload,
      preloadItem: props.preloadItem,
      create(i) {
        // A one-item group per index: its order is the index, whatever the item's own focus nodes.
        const holder = createElement("view") as Node;
        setProp(holder, "focusGroup", { topology: "row" });
        setProp(holder, "focusOrder", i);
        disposers.set(
          i,
          renderInto(() => props.render!(i), holder),
        );
        return holder;
      },
      mounted: (_i, node) => registerFocus(node),
      destroy(i, node) {
        unregisterFocus(node);
        const d = disposers.get(i);
        disposers.delete(i);
        if (d) d();
      },
    });
    content = list.content;
    effect(
      () => props.count || 0,
      (n) => list!.setCount(n),
    );
  } else {
    content = createElement("view") as Node;
    content.layer = true;
    if (kind === "grid") {
      const kids = children(() => props.children as SolidElement);
      insert(content, kids);
      // Grid cells: item i at its column and row.
      effect(
        () => kids.toArray(),
        (items) => {
          const cols = Math.max(1, props.columns || 1);
          const gap = props.gap || 0;
          const pad = props.padding || 0;
          let k = 0;
          for (const n of items)
            if (n instanceof Node) {
              n.x = (k % cols) * ((props.itemWidth || 0) + gap);
              n.y = pad + Math.floor(k / cols) * ((props.itemHeight || 0) + gap);
              k++;
            }
        },
      );
    } else {
      content.layout = kind;
      effect(
        () => [props.gap || 0, props.padding || 0] as const,
        ([gap, pad]) => {
          content.gap = gap;
          content.padding = row ? [0, pad, 0, pad] : [pad, 0, pad, 0];
        },
      );
      insert(content, () => props.children);
    }
    insertNode(view, content);
  }

  // The index of a child of the group: its order in a virtual list, else its place.
  const indexOf = (c: FocusNode) => (virtual ? c.order : group!.children.indexOf(c));
  const childAt = (i: number) => {
    if (!group) return undefined;
    if (!virtual) return group.children[i];
    for (const c of group.children) if (c.order === i) return c;
    return undefined;
  };

  function select(i: number, animate: boolean): void {
    if (!group) return;
    if (list) list.scrollTo(i, animate);
    const c = childAt(i);
    if (!c) return;
    const f = engine().focused();
    let inside = false;
    for (let n = f; n; n = n.parent || undefined) if (n === group) inside = true;
    if (inside) {
      // The move listener below does the rest.
      engine().focus(c);
      return;
    }
    group.last = c;
    changed(i, c, animate);
  }

  function changed(i: number, item: FocusNode, animate: boolean): void {
    if (i === selected) return;
    selected = i;
    if (list) list.scrollTo(i, animate);
    else scrollTo(item, animate);
    if (props.onSelectedChanged) props.onSelectedChanged(i, item);
  }

  // Scrolls the content so the item (a child of the group) is in view.
  function scrollTo(item: FocusNode, animate: boolean): void {
    const mode = props.scroll || "start";
    if (mode === "none") return;
    // The content's child that holds the item.
    let cell = item.data as Node | undefined;
    while (cell && cell.parent !== content) cell = cell.parent || undefined;
    if (!cell) return;
    runLayout(content);
    const vertical = kind !== "row";
    // Where the row or column put it, plus its own offset.
    const at = vertical ? cell._ly + cell.y : cell._lx + cell.x;
    const size = vertical ? cell.h : cell.w;
    const view_ = vertical ? view.h : view.w;
    const pad = props.padding || 0;
    const rows = Math.ceil(group!.children.length / Math.max(1, props.columns || 1));
    const length =
      kind === "grid"
        ? 2 * pad + rows * ((props.itemHeight || 0) + (props.gap || 0)) - (props.gap || 0)
        : vertical
          ? content.h
          : content.w;
    const current = props.animator ? -props.animator.target(content, axis(vertical)) : -content[axis(vertical)];
    let target: number;
    if (mode === "center") target = at + size / 2 - view_ / 2;
    else if (mode === "edge") {
      target = current;
      if (at - pad < target) target = at - pad;
      else if (at + size + pad > target + view_) target = at + size + pad - view_;
    } else target = at - (props.offset === undefined ? pad : props.offset);
    target = Math.max(0, Math.min(Math.max(0, length - view_), target));
    if (props.animator && animate)
      props.animator.tween(
        content,
        { [axis(vertical)]: -target },
        { duration: props.duration || 250, easing: props.easing },
      );
    else {
      if (props.animator) props.animator.stop(content, axis(vertical));
      content[axis(vertical)] = -target;
    }
  }

  const off = focusEngine()
    ? engine().onMove((m) => {
        if (!group || !m.to || !m.moved) return;
        let c: FocusNode | null = m.to;
        while (c && c.parent !== group) c = c.parent;
        if (c) changed(indexOf(c), c, true);
      })
    : undefined;
  onCleanup(() => {
    if (off) off();
    if (list) list.destroy();
  });

  effect(
    () => props.selected,
    (i) => {
      if (i !== undefined && i !== selected) select(i, true);
    },
  );
  return view;
}

const axis = (vertical: boolean): "x" | "y" => (vertical ? "y" : "x");
