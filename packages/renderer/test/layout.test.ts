import { describe, expect, test } from "vitest";
import { DIRTY_CHILD, DIRTY_LAYOUT, Node, runLayout } from "@js-stack/renderer";

const box = (w: number, h: number, more = {}) => new Node({ w, h, ...more });
// Where the layout put each child (its own x and y are added to it when drawn).
const xs = (n: Node) => n.children.map((c) => c._lx);
const ys = (n: Node) => n.children.map((c) => c._ly);

describe("row and column", () => {
  test("a row places children with gap and padding and takes their size", () => {
    const row = new Node({ layout: "row", gap: 10, padding: [5, 20, 5, 20] });
    row.insert(box(100, 50));
    row.insert(box(60, 80));
    row.insert(box(40, 20));
    runLayout(row);
    expect(xs(row)).toEqual([20, 130, 200]);
    expect(ys(row)).toEqual([5, 5, 5]);
    expect([row.w, row.h]).toEqual([260, 90]);
  });

  test("a column with align center and justify end in a fixed size", () => {
    const col = new Node({ layout: "column", w: 200, h: 300, align: "center", justify: "end", gap: 10 });
    col.insert(box(100, 50));
    col.insert(box(50, 50));
    runLayout(col);
    expect(xs(col)).toEqual([50, 75]);
    expect(ys(col)).toEqual([190, 250]);
  });

  test("justify spreads the free space", () => {
    const row = new Node({ layout: "row", w: 400, h: 10, justify: "space-between" });
    for (let i = 0; i < 3; i++) row.insert(box(100, 10));
    runLayout(row);
    expect(xs(row)).toEqual([0, 150, 300]);
    row.justify = "space-evenly";
    runLayout(row);
    expect(xs(row)).toEqual([25, 150, 275]);
    row.justify = "center";
    runLayout(row);
    expect(xs(row)).toEqual([50, 150, 250]);
  });

  test("grow shares the free space; stretch fills the cross size", () => {
    const row = new Node({ layout: "row", w: 500, h: 100, align: "stretch" });
    const a = row.insert(box(100, 10, { grow: 1 }));
    const b = row.insert(box(100, 10, { grow: 3 }));
    row.insert(box(100, 10));
    runLayout(row);
    expect([a.w, b.w]).toEqual([150, 250]);
    expect(a.h).toBe(100);
    expect(xs(row)).toEqual([0, 150, 400]);
  });

  test("grow starts from the child's own size each pass: it shrinks again when a sibling or the row changes", () => {
    // A bar: tabs, a spacer that takes the room between, the buttons at the end.
    const row = new Node({ layout: "row", w: 1000, h: 50, gap: 10 });
    const tabs = row.insert(box(300, 50));
    const spacer = row.insert(box(0, 50, { grow: 1 }));
    const end = row.insert(box(0, 50));
    runLayout(row);
    expect(spacer.w).toBe(680);
    // The end's buttons come in and the tabs' labels get longer: the spacer gives the room back.
    end.setSize(120, 50);
    tabs.setSize(400, 50);
    runLayout(row);
    expect(spacer.w).toBe(460);
    expect(end._lx + end.w).toBe(1000);
    // A narrower row (a smaller stage), then a wider one.
    row.w = 700;
    runLayout(row);
    expect(spacer.w).toBe(160);
    expect(end._lx + end.w).toBe(700);
    row.w = 1600;
    runLayout(row);
    expect(spacer.w).toBe(1060);
    expect(end._lx + end.w).toBe(1600);
    // No room left: back to its own size, not the size it grew to.
    row.w = 500;
    runLayout(row);
    expect(spacer.w).toBe(0);
    // A size set since is its own: it grows from that one.
    row.w = 1000;
    runLayout(row);
    spacer.w = 50;
    runLayout(row);
    expect(spacer.w).toBe(460);
    row.w = 900;
    runLayout(row);
    expect(spacer.w).toBe(360);
    // No longer growing: its own size again.
    spacer.grow = 0;
    runLayout(row);
    expect(spacer.w).toBe(50);
  });

  test("absolute and hidden children are left out", () => {
    const row = new Node({ layout: "row", gap: 10 });
    row.insert(box(100, 10));
    const abs = row.insert(box(100, 10, { absolute: true, x: 999 }));
    row.insert(box(100, 10, { hidden: true }));
    row.insert(box(100, 10));
    runLayout(row);
    expect(abs.x).toBe(999);
    expect(row.children[3]!._lx).toBe(110);
    expect(row.w).toBe(210);
  });

  test("itemSize places by index without measuring", () => {
    const rail = new Node({ layout: "row", itemSize: 240, gap: 24, padding: [0, 0, 0, 64] });
    for (let i = 0; i < 20; i++) rail.insert(new Node({ h: 360 }));
    runLayout(rail);
    expect(rail.children[0]!._lx).toBe(64);
    expect(rail.children[19]!._lx).toBe(64 + 19 * 264);
    expect(rail.w).toBe(64 + 20 * 264 - 24);
  });
});

describe("dirty containers only", () => {
  test("nested auto-sized containers settle in one pass, deepest first", () => {
    const page = new Node({ layout: "column", gap: 20 });
    const rows = [0, 1].map(() => page.insert(new Node({ layout: "row", gap: 10 })));
    for (const r of rows) for (let i = 0; i < 3; i++) r.insert(box(100, 50));
    const laidOut = runLayout(page);
    expect(laidOut).toBe(3);
    expect(rows[1]!._ly).toBe(70);
    expect(page.w).toBe(320);
    expect(page.h).toBe(120);
  });

  test("a change lays out only the containers on its way up", () => {
    const page = new Node({ layout: "column" });
    const rows = [0, 1, 2].map(() => page.insert(new Node({ layout: "row" })));
    for (const r of rows) r.insert(box(100, 50));
    runLayout(page);
    // Clear the flags the way a frame does.
    const clean = (n: Node) => {
      n.flags = 0;
      n.children.forEach(clean);
    };
    clean(page);
    rows[1]!.children[0]!.h = 80;
    expect(rows[0]!.flags & DIRTY_LAYOUT).toBe(0);
    expect(rows[1]!.flags & DIRTY_LAYOUT).toBeTruthy();
    expect(page.flags & DIRTY_CHILD).toBeTruthy();
    // The row, then the page (its height changed).
    expect(runLayout(page)).toBe(2);
    expect(rows[2]!._ly).toBe(130);
  });

  test("nothing dirty: nothing laid out", () => {
    const page = new Node({ layout: "column" });
    page.insert(box(10, 10));
    runLayout(page);
    page.flags = 0;
    page.children[0]!.flags = 0;
    expect(runLayout(page)).toBe(0);
  });
});

describe("a child's own x and y in a row or column", () => {
  test("are added to where the line puts it, on both axes, and move only that child", () => {
    const col = new Node({ layout: "column", gap: 10 });
    col.insert(box(100, 50));
    const moved = col.insert(box(100, 50, { x: 24, y: 6 }));
    col.insert(box(100, 50));
    runLayout(col);
    expect(xs(col)).toEqual([0, 0, 0]);
    expect(ys(col)).toEqual([0, 60, 120]);
    // Its own offset stays its own: the line does not overwrite it, and its siblings keep their place.
    expect([moved.x, moved.y]).toEqual([24, 6]);
    expect(col.h).toBe(170);
    moved.x = 40;
    runLayout(col);
    expect([moved._lx + moved.x, moved._ly + moved.y]).toEqual([40, 66]);
  });

  test("leaving the layout (absolute, another parent, no layout) drops the line's place", () => {
    const row = new Node({ layout: "row", gap: 10 });
    row.insert(box(100, 50));
    const b = row.insert(box(100, 50, { x: 5 }));
    runLayout(row);
    expect(b._lx).toBe(110);
    b.absolute = true;
    expect([b._lx, b.x]).toEqual([0, 5]);
    b.absolute = false;
    runLayout(row);
    expect(b._lx).toBe(110);
    row.layout = null;
    expect(b._lx).toBe(0);
    row.layout = "row";
    runLayout(row);
    const other = new Node();
    other.insert(b);
    expect(b._lx).toBe(0);
  });
});
