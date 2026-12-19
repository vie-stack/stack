import { describe, expect, test } from "vitest";
import { createFocusEngine, type FocusEngine, type FocusNode } from "@vie-stack/focus";
import { createFocusMemory } from "@vie-stack/focus/memory";

// A page: a column of `rails` rows of `n` items each, items ordered by index.
function page(f: FocusEngine, rails: number, n: number, made = n) {
  const group = f.add({ group: { topology: "column" } });
  const rows = Array.from({ length: rails }, (_, r) => {
    const row = f.add({ parent: group, group: { topology: "row" }, order: r });
    for (let i = 0; i < made; i++) f.add({ parent: row, order: i, data: `${r}:${i}` });
    return row;
  });
  return { group, rows };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("focus memory", () => {
  test("save and restore across a page made again", () => {
    const f = createFocusEngine();
    const memory = createFocusMemory(f);
    let home = page(f, 3, 5);
    f.focus(home.rows[2]!.children[3]!);
    expect(memory.save("home", home.group)).toBe(true);
    f.remove(home.group);
    const details = f.add({ group: { topology: "row" } });
    f.focus(f.add({ parent: details }));
    const other = f.add({ group: { topology: "row" } });
    f.add({ parent: other });
    expect(memory.save("home", other)).toBe(false);
    f.remove(details);
    f.remove(other);
    home = page(f, 3, 5);
    expect(memory.restore("home", home.group)!.data).toBe("2:3");
  });

  test("a missing item falls back to the group's entry; reveal can make it", () => {
    const f = createFocusEngine();
    let home = page(f, 1, 10);
    f.focus(home.rows[0]!.children[7]!);
    const plain = createFocusMemory(f);
    plain.save("home", home.group);
    f.remove(home.group);
    // A virtual row that made only its first 3 items.
    home = page(f, 1, 10, 3);
    expect(plain.restore("home", home.group)!.data).toBe("0:0");
    const revealed: number[] = [];
    const memory = createFocusMemory(f, {
      reveal(group: FocusNode, order: number) {
        revealed.push(order);
        f.add({ parent: group, order, data: `revealed:${order}` });
      },
    });
    f.focus(home.rows[0]!.children[2]!);
    memory.save("home", home.group);
    f.remove(home.group);
    home = page(f, 1, 10, 0);
    expect(memory.restore("home", home.group)!.data).toBe("revealed:2");
    expect(revealed).toEqual([2]);
  });

  test("attach saves on every move and restores when the page comes back, after autofocus", async () => {
    const f = createFocusEngine();
    const memory = createFocusMemory(f);
    let home = page(f, 2, 4);
    memory.attach("home", home.group);
    await tick();
    f.focus(home.rows[0]!.children[0]!);
    f.move("down");
    f.move("right");
    f.move("right");
    f.remove(home.group);
    home = page(f, 2, 4);
    memory.attach("home", home.group);
    // An autofocus in the same turn (one microtask) loses to the memory.
    Promise.resolve().then(() => f.focus(home.rows[0]!.children[0]!));
    await tick();
    expect(f.focused()!.data).toBe("1:2");
    memory.forget("home");
    f.remove(home.group);
    home = page(f, 2, 4);
    memory.attach("home", home.group);
    await tick();
    expect(f.focused()).toBeUndefined();
  });
});
