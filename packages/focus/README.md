# @vie-stack/focus

A focus engine for TV apps, in plain TypeScript: no DOM, no timers, no renderer. It keeps a tree
of **groups** and **items**, the focused item, and moves focus with the remote's arrows. Every
move says which rule decided it, so a wrong move can be explained from a log line.

It works with any view layer: `@js-stack/renderer/solid` uses it (the `focusable` and
`focusGroup` props), and a DOM app can use it with `rect` functions that read the elements.

**Status: step 0 (a spike).** Not published yet.

## Install

```bash
pnpm add @vie-stack/focus
```

## Usage

```ts
import { createFocusEngine, createKeyMap } from "@vie-stack/focus";

const focus = createFocusEngine();
const nav = focus.add({ group: { topology: "row" } });
const rails = focus.add({ group: { topology: "column" } });
const rail = focus.add({ parent: rails, group: { topology: "row", memory: true } });
for (let i = 0; i < 20; i++)
  focus.add({
    parent: rail,
    rect: () => cardRect(i), // stage pixels; used by the spatial rules and the nearest entry
    onFocusChange: (on) => setFocused(i, on),
    onAction: (action) => action === "enter" && play(i),
  });

const keys = createKeyMap({ 10009: "back" }); // the defaults plus your codes
document.addEventListener("keydown", (e) => {
  const r = focus.handleKey(e, keys);
  if (r && (r.handledBy || r.move?.moved)) e.preventDefault();
});
focus.onMove((m) => console.log(m.rule, m.entry, m.from?.id, "->", m.to?.id));
```

## The tree

`createFocusEngine()` returns an engine whose `root` is a `column` group. `add(options)` puts a
node in it:

| Option           | What it does                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------- |
| `parent`         | The group the node is in. Default: the root.                                                            |
| `group`          | Makes the node a group (see below). Without it the node is an item that takes focus.                    |
| `order`          | Its place among its siblings (ascending). Default: after the siblings added before it.                  |
| `rect`           | `() => { x, y, w, h }` on the screen, for the spatial rules and the entry nearest to the previous item. |
| `disabled`       | A disabled node, and everything in it, never takes focus.                                               |
| `onAction`       | `(action, node) => boolean`: actions while focus is on or inside the node. `true` stops the action.     |
| `onFocusChange`  | The node became, or stopped being, the focused item.                                                    |
| `onWithinChange` | Focus entered or left the node (itself or anything inside).                                             |
| `data`           | Anything of yours.                                                                                      |

Group options:

| Option     | What it does                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------- |
| `topology` | `row` (Left/Right step), `column` (Up/Down step), `grid` (rows of `columns`), `spatial` (nearest). |
| `columns`  | Children per row of a `grid`. Default 1.                                                           |
| `wrap`     | Past the last child, go to the first (and back). Default `false`.                                  |
| `memory`   | Coming back into the group focuses the child that had focus last. Default `false`.                 |
| `scope`    | Arrows never leave the group (a modal). Default `false`.                                           |

The engine's other methods: `focused()`, `focus(node)` (an item, or a group's memory or first
item), `remove(node)`, `setOrder(node, order)`, `setDisabled(node, disabled)`, `move(direction)`,
`dispatch(action)`, `handleKey(event, map)`, `onMove(listener)`, `canFocus(node)`.

Removing or disabling the focused node gives focus to the nearest remaining item (rule `removed`).

## How a move is decided

An arrow goes from the focused item up through its groups. The first group whose topology handles
that direction and has a next child decides (`linear` or `grid`); entering a child group picks an
item inside it by its memory (`history`), else the one nearest to the previous item on the screen
(`nearest`, when `rect` is known), else its near end (`first` or `last`). A `scope` group stops
the search (`scope`: focus stays). When no group handles the arrow, the **spatial fallback**
picks the nearest item in that direction inside the innermost scope (`spatial`); with nothing
there, focus stays (`edge`).

`move()` and every `onMove` listener get a `MoveResult`: `direction`, `from`, `to`, `moved`,
`rule` (`linear`, `grid`, `spatial`, `scope`, `edge`, `initial`, `focus`, `removed`), `group`
(the group whose rule decided) and `entry` (`history`, `nearest`, `first`, `last`, `self`).

## Remote keys

`keyAction(event, map)` turns a `keydown` into an `Action`: the arrows, `enter`, `back`, `exit`,
media keys (`play`, `pause`, `playPause`, `stop`, `fastForward`, `rewind`, `next`, `previous`),
the color keys, `channelUp`/`channelDown`, `info`, `menu`, `search` and `digit0`..`digit9`. It
reads `keyCode` first (old TV engines), then `key`. `DEFAULT_KEY_CODES` holds the usual codes of
webOS (461 back, 412/417 rewind/fast-forward, 403..406 colors) and Tizen (10009 back, 10182
exit, 10252 play/pause, 427/428 channel); `createKeyMap(codes, keys, defaults = true)` adds yours.
On Tizen, keys other than the arrows, Enter and Back must be registered with
`tizen.tvinputdevice.registerKey` before they reach the page.

`dispatch(action)` calls `onAction` from the focused item outward; an arrow nobody handled then
moves focus.

## Held keys and long presses: `@vie-stack/focus/repeat`

A remote held down sends key-downs at its repeat rate (about 20 a second). Handled one by one,
each moves focus, and a slow frame lets focus run ahead of what the screen shows. `createKeyRepeat`
handles key-down and key-up for the engine:

```ts
import { createKeyRepeat } from "@vie-stack/focus/repeat";

const keys = createKeyRepeat(focus, { longPress: { enter: "menu" } });
document.addEventListener("keydown", (e) => keys.keydown(e) && e.preventDefault());
document.addEventListener("keyup", (e) => keys.keyup(e) && e.preventDefault());
renderer.onFrame(() => keys.drawn()); // each drawn frame lets the next repeat move
```

- A tap (a fresh key-down) is dispatched at once, like `handleKey`.
- A repeat of an arrow (`repeat: true`, or the same key again within `repeatWindow` ms with no
  key-up between: remotes that do not set the flag) moves only once the previous move was drawn
  (`drawn()`), and at most every `interval` ms. Repeats that come before are dropped: focus never
  runs ahead of the screen, and nothing queues up to play after the key is released.
- `accelerate: { after, step }`: once held for `after` ms, each repeat moves `step` items.
- `longPress: { enter: "menu" }`: a key of the map held for `longPressMs` (default 500)
  dispatches the mapped action once, and nothing on release; released before, it dispatches its own
  action on key-up. A remote that drops key-ups: with no key-up and no repeat by `longPressMs`, the
  press is a tap.

| Option         | What it does                                                                                    |
| -------------- | ----------------------------------------------------------------------------------------------- |
| `map`          | The key map. Default: the default map.                                                          |
| `waitForFrame` | Repeats wait for `drawn()` after the previous move. Default `true`.                             |
| `maxWait`      | With `waitForFrame`, a repeat moves anyway once the last move is this old (no frame came). 200. |
| `interval`     | Least ms between two moves of a held arrow. Default 0.                                          |
| `accelerate`   | `{ after, step }`: held `after` ms, each repeat moves `step` items. Default: none.              |
| `longPress`    | Actions to the action a long press of their key dispatches. Default: none.                      |
| `longPressMs`  | Default 500.                                                                                    |
| `repeatWindow` | A key-down of the held key within this many ms is a repeat even without `repeat`. Default 250.  |
| `now`          | The clock (tests). Default `performance.now`.                                                   |

`keys.reset()` forgets held keys and a pending long press (a page change). The root entry does not
import this subpath: an app without it pays nothing for it (`pnpm size`: `focus-repeat`).

## Focus memory across pages: `@vie-stack/focus/memory`

A page's nodes are made again when the app comes back to it, so a group's own `memory` is gone.
`createFocusMemory` keeps, by key, the path from a page's group to the focused item (the `order`
of each node) and puts focus back on it:

```ts
import { createFocusMemory } from "@vie-stack/focus/memory";

const memory = createFocusMemory(focus);
// The page's group, each time the page is made (the Solid binding's `focusRef`):
memory.attach("home", group);
```

`attach(key, group)` saves on every move inside the group (not on moves caused by removals, so a
page taken down does not overwrite it) until the group leaves the tree, and restores what was
saved after the microtasks of the current turn (after the Solid binding's `autofocus`, which it
wins over). `save(key, group)` and `restore(key, group)` do it by hand; `forget(key)` drops it.
A step that no longer exists falls back to that group's own entry (its memory, else its first
item). For virtual lists, pass `reveal(group, order)`: called when an item is not made yet, it
makes it (`revealFocus` of `@js-stack/renderer/solid/nav` does it for its rows and columns).

## Old TV engines

Plain ES2017 with no built-in newer than Chromium 68 (`pnpm legacy` checks the built files). No
DOM, so the tests run in Vitest without a browser (`packages/focus/test/*.test.ts`). The engine
has no timers; `./repeat` uses `setTimeout` for long presses only, and `./memory` a microtask.

## Limits

- Groups of a few hundred children are fine; the spatial fallback scans every item of the scope.
- `rect` is called during a move, so keep it cheap (a stored box, not a layout read).
- `./repeat` drops repeats rather than queueing them: a held key on a device that draws slower than
  the repeat rate moves at the frame rate.
- `./memory` finds items by `order`: give the items of a page a stable `order` (their index) when
  the page can be made with items in another order.

## License

Dual licensed: [AGPL-3.0-only](LICENSE) for everyone, or a commercial license for those who cannot
meet the AGPL-3.0's terms (for example in a closed-source app or service). See
[COMMERCIAL-LICENSE.md](https://github.com/vie-stack/stack/blob/main/COMMERCIAL-LICENSE.md).
