import { describe, expect, test } from "vitest";
import { createSignal, flush } from "solid-js";
import { createFocusEngine, type FocusEngine, type FocusNode } from "@vie-stack/focus";
import { createFocusMemory } from "@vie-stack/focus/memory";
import { Node, type Renderer } from "@js-stack/renderer";
import { createComponent, createElement, render, setProp } from "@js-stack/renderer/solid";
import { Column, Grid, Row, revealFocus, type GridProps, type ListProps } from "@js-stack/renderer/solid/nav";

// No WebGL: the binding only needs the root node.
function mount(code: () => unknown, focus: FocusEngine) {
  const root = new Node({ w: 1920, h: 1080 });
  const dispose = render(code, { root } as unknown as Renderer, focus);
  flush();
  return { root, dispose };
}

// A focusable card of 100x100; `index` gives the index of a card's node.
const index = new Map<Node, number>();
function card(i: number): Node {
  const n = createElement("view") as Node;
  n.w = 100;
  n.h = 100;
  setProp(n, "focusable", true);
  index.set(n, i);
  return n;
}
// The binding gives each focus node its renderer node as `data`.
const nodeOf = (f: FocusNode) => f.data as Node;
const indexOf = (f: FocusEngine) => index.get(nodeOf(f.focused()!));
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("Row and Column", () => {
  test("arrows move, onSelectedChanged says the index, and the content scrolls the item to the start", () => {
    const focus = createFocusEngine();
    const seen: number[] = [];
    let group!: FocusNode;
    mount(
      () =>
        createComponent(Row, {
          w: 250,
          gap: 10,
          focusRef: (g) => (group = g),
          onSelectedChanged: (i) => seen.push(i),
          get children() {
            return [0, 1, 2, 3, 4].map((i) => card(i));
          },
        } as ListProps),
      focus,
    );
    focus.focus(group.children[0]!);
    const content = nodeOf(group.children[0]!).parent!;
    focus.move("right");
    focus.move("right");
    // Entering reports the first index too.
    expect(seen).toEqual([0, 1, 2]);
    expect(content.x).toBe(-220);
    focus.move("right");
    // Clamped at the end: 5 cards of 100 and 4 gaps of 10 in 250.
    expect(content.x).toBe(-290);
    expect(indexOf(focus)).toBe(3);
    // A held Right stops on the last item; nothing else in the tree is reached.
    focus.move("right");
    const out = focus.add({ rect: () => ({ x: 2000, y: 0, w: 10, h: 10 }) });
    expect(focus.dispatch("right").handledBy).toBe(group);
    expect(indexOf(focus)).toBe(4);
    focus.remove(out);
  });

  test("selected: focuses the item when focus is inside, else entering goes to it", () => {
    const focus = createFocusEngine();
    const [selected, setSelected] = createSignal(2);
    const seen: number[] = [];
    let group!: FocusNode;
    mount(
      () =>
        createComponent(Column, {
          h: 500,
          get selected() {
            return selected();
          },
          focusRef: (g) => (group = g),
          onSelectedChanged: (i) => seen.push(i),
          get children() {
            return [0, 1, 2, 3, 4].map((i) => card(i));
          },
        } as ListProps),
      focus,
    );
    expect(seen).toEqual([2]);
    // Entering the column goes to the selected item.
    focus.focus(group);
    expect(indexOf(focus)).toBe(2);
    setSelected(4);
    flush();
    expect(indexOf(focus)).toBe(4);
    expect(seen).toEqual([2, 4]);
  });

  test("virtual: only near items exist, moves scroll the list, and the memory restores a far item", async () => {
    const focus = createFocusEngine();
    const memory = createFocusMemory(focus, { reveal: revealFocus });
    let group!: FocusNode;
    const page = () =>
      createComponent(Row, {
        w: 450,
        count: 100,
        itemSize: 100,
        gap: 10,
        focusRef: (g) => {
          group = g;
          memory.attach("home", g);
        },
        render: (i) => card(i),
      } as ListProps);
    let app = mount(page, focus);
    // 450 wide: items 0..4 on screen (4 partly) plus a margin of 2.
    expect(group.children.length).toBe(7);
    focus.focus(group);
    await tick();
    for (let i = 0; i < 30; i++) focus.move("right");
    expect(indexOf(focus)).toBe(30);
    expect(group.children.every((c) => Math.abs(c.order - 30) <= 7)).toBe(true);
    app.dispose();
    expect(focus.focused()).toBeUndefined();
    app = mount(page, focus);
    await tick();
    expect(indexOf(focus)).toBe(30);
  });
});

describe("Grid", () => {
  test("arrows move by item and row; the grid scrolls rows into view", () => {
    const focus = createFocusEngine();
    let group!: FocusNode;
    const seen: number[] = [];
    mount(
      () =>
        createComponent(Grid, {
          w: 400,
          h: 250,
          columns: 3,
          itemWidth: 100,
          itemHeight: 100,
          gap: 20,
          scroll: "edge",
          focusRef: (g) => (group = g),
          onSelectedChanged: (i) => seen.push(i),
          get children() {
            return Array.from({ length: 12 }, (_, i) => card(i));
          },
        } as GridProps),
      focus,
    );
    focus.focus(group);
    const content = nodeOf(focus.focused()!).parent!;
    const at = (i: number) => nodeOf(group.children[i]!);
    expect([at(4).x, at(4).y]).toEqual([120, 120]);
    focus.move("right");
    focus.move("down");
    expect(indexOf(focus)).toBe(4);
    expect(content.y).toBe(0);
    focus.move("down");
    expect(indexOf(focus)).toBe(7);
    // Row 2 (y 240 to 340) shown in 250: scrolled by 90.
    expect(content.y).toBe(-90);
    expect(seen).toEqual([0, 1, 4, 7]);
  });
});
