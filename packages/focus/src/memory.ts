// @vie-stack/focus/memory: focus memory across pages. A page's group is made again when the app
// comes back to it; the memory puts focus back on the item it had. Import it from
// "@vie-stack/focus/memory"; the root entry never imports it.
import type { FocusEngine, FocusNode } from "./engine";

/** Options of {@link createFocusMemory}. */
export interface FocusMemoryOptions {
  /**
   * Called when a saved item is not in its group (a virtual list that has not made it yet): make
   * the child of `group` with this `order` exist, then restoring goes on. `revealFocus` of
   * `@js-stack/renderer/solid/nav` does it for its rows, columns and grids.
   */
  reveal?(group: FocusNode, order: number): void;
}

/** Saved focus positions by key (a route, a page). */
export interface FocusMemory {
  /** Saves where focus is inside `group` (the `order` of each node from the group down) under `key`. Returns `false` when focus is not inside it. */
  save(key: string, group: FocusNode): boolean;
  /**
   * Focuses the saved item inside `group` (made again since). A missing step falls back to the
   * group's own entry at that level (its memory, else its first item). Returns the focused item.
   */
  restore(key: string, group: FocusNode): FocusNode | undefined;
  /**
   * For a page: saves under `key` on every move inside `group` until the group leaves the tree,
   * and restores now (after the microtasks of this turn: the Solid binding's `autofocus` runs in
   * one, and the saved item wins over it). Call it from the group's `focusRef`.
   */
  attach(key: string, group: FocusNode): void;
  /** Drops what was saved under `key`. */
  forget(key: string): void;
}

/** Creates a focus memory for an engine. */
export function createFocusMemory(engine: FocusEngine, options: FocusMemoryOptions = {}): FocusMemory {
  const saved = new Map<string, number[]>();
  const child = (group: FocusNode, order: number) => {
    for (const c of group.children) if (c.order === order) return c;
    return undefined;
  };

  const memory: FocusMemory = {
    save(key, group) {
      const path: number[] = [];
      for (let n = engine.focused(); n; n = n.parent || undefined) {
        if (n === group) {
          saved.set(key, path.reverse());
          return true;
        }
        path.push(n.order);
      }
      return false;
    },
    restore(key, group) {
      const path = [group];
      for (const order of saved.get(key) || []) {
        const node = path[path.length - 1]!;
        let next = child(node, order);
        if (!next && options.reveal) {
          options.reveal(node, order);
          next = child(node, order);
        }
        if (!next) break;
        path.push(next);
      }
      // The deepest node of the path that can take focus.
      for (let i = path.length - 1; i >= 0; i--) {
        const item = engine.focus(path[i]!);
        if (item) return item;
      }
      return undefined;
    },
    attach(key, group) {
      // Saving starts after the restore (the autofocus before it must not replace what was saved), and
      // skips the moves of removals (a page taken down item by item).
      let live = false;
      const off = engine.onMove((m) => {
        if (!group.attached) return off();
        if (live && m.moved && m.rule !== "removed") memory.save(key, group);
      });
      // Two microtasks: after the binding's autofocus, which takes one.
      Promise.resolve()
        .then(() => undefined)
        .then(() => {
          live = true;
          if (group.attached && saved.has(key)) memory.restore(key, group);
        });
    },
    forget(key) {
      saved.delete(key);
    },
  };
  return memory;
}
