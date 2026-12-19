// vs: plain-focus
// Held keys and long presses (@vie-stack/focus/repeat) on top of the plain focus engine.
import { createFocusEngine } from "@vie-stack/focus";
import { createKeyRepeat } from "@vie-stack/focus/repeat";

const focus = createFocusEngine();
const rail = focus.add({ group: { topology: "row", memory: true } });
for (let i = 0; i < 3; i++) focus.add({ parent: rail, order: i });
const keys = createKeyRepeat(focus, { longPress: { enter: "menu" } });
document.addEventListener("keydown", (e) => keys.keydown(e));
document.addEventListener("keyup", (e) => keys.keyup(e));
requestAnimationFrame(() => keys.drawn());
