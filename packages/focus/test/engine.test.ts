import { describe, expect, test } from "vitest";
import {
  createFocusEngine,
  keyAction,
  createKeyMap,
  type FocusEngine,
  type FocusNode,
  type Rect,
} from "@vie-stack/focus";

// A rail of `n` items of 100x100 at y, 10 apart, in a `row` group.
function rail(f: FocusEngine, y: number, n: number, opts: { memory?: boolean; parent?: FocusNode } = {}) {
  const group = f.add({ parent: opts.parent, group: { topology: "row", memory: opts.memory } });
  const items = Array.from({ length: n }, (_, i) =>
    f.add({ parent: group, rect: () => ({ x: i * 110, y, w: 100, h: 100 }), data: `${y}:${i}` }),
  );
  return { group, items };
}

describe("linear groups", () => {
  test("right steps through a row and the move says the rule and group", () => {
    const f = createFocusEngine();
    const { group, items } = rail(f, 0, 3);
    f.focus(items[0]!);
    const r = f.move("right");
    expect(r).toMatchObject({ moved: true, rule: "linear", group, from: items[0], to: items[1], entry: "self" });
    expect(f.move("right").to).toBe(items[2]);
    // At the end: nothing that way.
    expect(f.move("right")).toMatchObject({ moved: false, rule: "edge" });
  });

  test("wrap goes around", () => {
    const f = createFocusEngine();
    const g = f.add({ group: { topology: "row", wrap: true } });
    const a = f.add({ parent: g });
    const b = f.add({ parent: g });
    f.focus(b);
    expect(f.move("right").to).toBe(a);
    expect(f.move("left").to).toBe(b);
  });

  test("disabled items are skipped and never focused", () => {
    const f = createFocusEngine();
    const { items } = rail(f, 0, 3);
    f.setDisabled(items[1]!, true);
    f.focus(items[0]!);
    expect(f.move("right").to).toBe(items[2]);
    expect(f.focus(items[1]!)).toBeUndefined();
  });

  test("a row hands Down to the column it is in; the next row is entered at the nearest item", () => {
    const f = createFocusEngine();
    const a = rail(f, 0, 5);
    const b = rail(f, 200, 5);
    f.focus(a.items[3]!);
    const r = f.move("down");
    expect(r).toMatchObject({ rule: "linear", group: f.root, to: b.items[3], entry: "nearest" });
  });

  test("order sets the place among siblings, whatever the order of adding", () => {
    const f = createFocusEngine();
    const g = f.add({ group: { topology: "row" } });
    const third = f.add({ parent: g, order: 3 });
    const first = f.add({ parent: g, order: 1 });
    const second = f.add({ parent: g, order: 2 });
    f.focus(first);
    expect(f.move("right").to).toBe(second);
    expect(f.move("right").to).toBe(third);
    f.setOrder(first, 4);
    expect(f.move("right").to).toBe(first);
  });

  test("entering a row along its axis starts at the near end", () => {
    const f = createFocusEngine();
    const outer = f.add({ group: { topology: "row" } });
    const left = f.add({ parent: outer });
    const inner = f.add({ parent: outer, group: { topology: "row" } });
    const i0 = f.add({ parent: inner });
    const i1 = f.add({ parent: inner });
    f.focus(left);
    expect(f.move("right")).toMatchObject({ to: i0, entry: "first" });
    expect(f.move("right").to).toBe(i1);
    expect(f.move("left").to).toBe(i0);
    expect(f.move("left").to).toBe(left);
    // Coming back from the right of a row enters at its last item.
    const right = f.add({ parent: outer });
    f.focus(right);
    expect(f.move("left")).toMatchObject({ to: i1, entry: "last" });
  });
});

describe("focus history", () => {
  test("a group with memory gives focus back to its last item", () => {
    const f = createFocusEngine();
    const a = rail(f, 0, 5, { memory: true });
    const b = rail(f, 200, 5);
    f.focus(a.items[4]!);
    f.move("down");
    expect(f.focused()).toBe(b.items[4]);
    f.move("left");
    f.move("left");
    f.move("left");
    expect(f.focused()).toBe(b.items[1]);
    // Up: the nearest would be items[1]; memory wins.
    expect(f.move("up")).toMatchObject({ to: a.items[4], entry: "history" });
  });

  test("without memory, the nearest item wins", () => {
    const f = createFocusEngine();
    const a = rail(f, 0, 5);
    const b = rail(f, 200, 5);
    f.focus(a.items[4]!);
    f.move("down");
    f.move("left");
    f.move("left");
    expect(f.move("up")).toMatchObject({ to: a.items[2], entry: "nearest" });
    expect(b.group.last).toBe(b.items[2]);
  });

  test("focus() on a group enters it through its memory", () => {
    const f = createFocusEngine();
    const a = rail(f, 0, 5, { memory: true });
    f.focus(a.items[3]!);
    f.focus(f.add({}));
    expect(f.focus(a.group)).toBe(a.items[3]);
  });
});

describe("grid", () => {
  const grid = (wrap = false) => {
    const f = createFocusEngine();
    const g = f.add({ group: { topology: "grid", columns: 3, wrap } });
    const cells = Array.from({ length: 7 }, (_, i) => f.add({ parent: g, data: i }));
    return { f, g, cells };
  };

  test("arrows step by one inside a row and by a row up and down", () => {
    const { f, g, cells } = grid();
    f.focus(cells[1]!);
    expect(f.move("down")).toMatchObject({ rule: "grid", group: g, to: cells[4] });
    expect(f.move("right").to).toBe(cells[5]);
    // The end of a row: no wrap.
    expect(f.move("right").moved).toBe(false);
    expect(f.move("up").to).toBe(cells[2]);
  });

  test("down into a shorter last row lands on its last cell", () => {
    const { f, cells } = grid();
    f.focus(cells[5]!);
    expect(f.move("down").to).toBe(cells[6]);
  });

  test("wrap stays in the row", () => {
    const { f, cells } = grid(true);
    f.focus(cells[2]!);
    expect(f.move("right").to).toBe(cells[0]);
  });
});

describe("scopes", () => {
  test("a modal traps the arrows", () => {
    const f = createFocusEngine();
    const page = rail(f, 0, 3);
    const modal = f.add({ group: { topology: "row", scope: true } });
    const ok = f.add({ parent: modal, rect: () => ({ x: 0, y: 500, w: 50, h: 50 }) });
    const cancel = f.add({ parent: modal, rect: () => ({ x: 100, y: 500, w: 50, h: 50 }) });
    f.focus(modal);
    expect(f.focused()).toBe(ok);
    expect(f.move("up")).toMatchObject({ moved: false, rule: "scope", group: modal });
    expect(f.move("right").to).toBe(cancel);
    expect(f.move("right")).toMatchObject({ moved: false, rule: "scope" });
    expect(page.items.indexOf(f.focused()!)).toBe(-1);
  });

  test("removing the modal gives focus back to the page", () => {
    const f = createFocusEngine();
    const page = rail(f, 0, 3, { memory: true });
    f.focus(page.items[2]!);
    const modal = f.add({ group: { topology: "row", scope: true } });
    f.add({ parent: modal });
    f.focus(modal);
    const moves: string[] = [];
    f.onMove((r) => moves.push(r.rule));
    f.remove(modal);
    // The root's memory points at the modal, which is gone: the root is entered at its first group,
    // whose memory gives items[2].
    expect(f.focused()).toBe(page.items[2]);
    expect(moves).toEqual(["removed"]);
  });
});

describe("spatial", () => {
  test("a spatial group picks the nearest child that way", () => {
    const f = createFocusEngine();
    const g = f.add({ group: { topology: "spatial" } });
    const at = (r: Rect) => f.add({ parent: g, rect: () => r });
    const center = at({ x: 100, y: 100, w: 50, h: 50 });
    const right = at({ x: 200, y: 110, w: 50, h: 50 });
    const farRight = at({ x: 400, y: 100, w: 50, h: 50 });
    const below = at({ x: 100, y: 300, w: 50, h: 50 });
    f.focus(center);
    expect(f.move("right")).toMatchObject({ rule: "spatial", group: g, to: right });
    expect(f.move("right").to).toBe(farRight);
    f.focus(center);
    expect(f.move("down").to).toBe(below);
  });

  test("the fallback finds an item no group's order reaches", () => {
    const f = createFocusEngine();
    // Two rows side by side: Right at the end of the left row has nowhere to go by order inside
    // the column, so the fallback searches the whole tree.
    const col = f.add({ group: { topology: "column" } });
    const leftRow = f.add({ parent: col, group: { topology: "row" } });
    const a = f.add({ parent: leftRow, rect: () => ({ x: 0, y: 0, w: 100, h: 100 }) });
    const side = f.add({ group: { topology: "column" } });
    const b = f.add({ parent: side, rect: () => ({ x: 500, y: 0, w: 100, h: 100 }) });
    f.focus(a);
    expect(f.move("right")).toMatchObject({ rule: "spatial", to: b, group: f.root });
  });

  test("no rects and nothing by order: an edge", () => {
    const f = createFocusEngine();
    const a = f.add({});
    f.focus(a);
    expect(f.move("left")).toMatchObject({ rule: "edge", moved: false });
  });
});

describe("actions", () => {
  test("dispatch runs handlers from the focused item outward; true stops it", () => {
    const f = createFocusEngine();
    const seen: string[] = [];
    const g = f.add({
      group: { topology: "row" },
      onAction: (a) => {
        seen.push(`group:${a}`);
        return a === "enter";
      },
    });
    const item = f.add({ parent: g, onAction: (a) => void seen.push(`item:${a}`) });
    const next = f.add({ parent: g });
    f.focus(item);
    expect(f.dispatch("enter")).toMatchObject({ handledBy: g, move: undefined });
    expect(seen).toEqual(["item:enter", "group:enter"]);
    // An arrow nobody handles moves focus.
    const r = f.dispatch("right");
    expect(r.handledBy).toBeUndefined();
    expect(r.move!.to).toBe(next);
  });

  test("a handler can take an arrow (a slider) and focus stays", () => {
    const f = createFocusEngine();
    const g = f.add({ group: { topology: "row" } });
    const slider = f.add({ parent: g, onAction: (a) => a === "right" });
    f.add({ parent: g });
    f.focus(slider);
    expect(f.dispatch("right").handledBy).toBe(slider);
    expect(f.focused()).toBe(slider);
  });

  test("handleKey maps remote keys, vendor codes included", () => {
    const f = createFocusEngine();
    const got: string[] = [];
    const item = f.add({ onAction: (a) => void got.push(a) });
    f.focus(item);
    f.handleKey({ keyCode: 461 }); // webOS Back
    f.handleKey({ keyCode: 10009 }); // Tizen Back
    f.handleKey({ key: "MediaPlayPause" });
    f.handleKey({ keyCode: 403 }); // red
    expect(f.handleKey({ keyCode: 9999 })).toBeUndefined();
    expect(got).toEqual(["back", "back", "playPause", "red"]);
  });

  test("key maps: codes win over names, own entries over defaults", () => {
    expect(keyAction({ keyCode: 37, key: "ArrowRight" })).toBe("left");
    expect(keyAction({ key: "ArrowUp" })).toBe("up");
    const map = createKeyMap({ 10233: "playPause", 37: "back" });
    expect(keyAction({ keyCode: 10233 }, map)).toBe("playPause");
    expect(keyAction({ keyCode: 37 }, map)).toBe("back");
    expect(keyAction({ keyCode: 37 }, createKeyMap({}, {}, false))).toBeUndefined();
  });
});

describe("notifications", () => {
  test("focus and within changes fire once per node on the changed path", () => {
    const f = createFocusEngine();
    const log: string[] = [];
    const mk = (name: string, parent?: FocusNode, group = false) =>
      f.add({
        parent,
        group: group ? { topology: "row" } : undefined,
        onFocusChange: (v) => log.push(`${name}:focus:${v}`),
        onWithinChange: (v) => log.push(`${name}:within:${v}`),
      });
    const g1 = mk("g1", undefined, true);
    const a = mk("a", g1);
    const b = mk("b", g1);
    const g2 = mk("g2", undefined, true);
    const c = mk("c", g2);
    f.focus(a);
    expect(log).toEqual(["g1:within:true", "a:within:true", "a:focus:true"]);
    log.length = 0;
    f.focus(b);
    expect(log).toEqual(["a:focus:false", "a:within:false", "b:within:true", "b:focus:true"]);
    log.length = 0;
    f.focus(c);
    expect(log).toEqual([
      "b:focus:false",
      "b:within:false",
      "g1:within:false",
      "g2:within:true",
      "c:within:true",
      "c:focus:true",
    ]);
  });

  test("a focus callback that takes the old item out still tells the groups it left", () => {
    const f = createFocusEngine();
    const log: string[] = [];
    const g1 = f.add({ group: { topology: "row" }, onWithinChange: (v) => log.push(`g1:within:${v}`) });
    const a: FocusNode = f.add({ parent: g1, onFocusChange: (v) => v || f.remove(a) });
    const g2 = f.add({ group: { topology: "row" } });
    const c = f.add({ parent: g2 });
    f.focus(a);
    log.length = 0;
    f.focus(c);
    expect(log).toEqual(["g1:within:false"]);
    expect(a.parent).toBe(null);
  });

  test("a move listener that removes itself does not make the next one miss the move", () => {
    const f = createFocusEngine();
    const { items } = rail(f, 0, 3);
    f.focus(items[0]!);
    const log: string[] = [];
    const off = f.onMove(() => {
      log.push("first");
      off();
    });
    f.onMove(() => log.push("second"));
    f.move("right");
    f.move("right");
    expect(log).toEqual(["first", "second", "second"]);
  });

  test("the first arrow with nothing focused focuses the first item", () => {
    const f = createFocusEngine();
    const { items } = rail(f, 0, 2);
    expect(f.move("down")).toMatchObject({ rule: "initial", to: items[0] });
  });

  test("removing the focused item focuses its neighbour group's entry", () => {
    const f = createFocusEngine();
    const { items } = rail(f, 0, 3);
    f.focus(items[1]!);
    f.remove(items[1]!);
    expect(f.focused()).toBe(items[0]);
    expect(items[1]!.attached).toBe(false);
  });
});
