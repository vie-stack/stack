// vs: plain-focus
// Focus memory across pages (@vie-stack/focus/memory) on top of the plain focus engine.
import { createFocusEngine, createKeyMap } from "@vie-stack/focus";
import { createFocusMemory } from "@vie-stack/focus/memory";

const focus = createFocusEngine();
const rail = focus.add({ group: { topology: "row", memory: true } });
for (let i = 0; i < 3; i++) focus.add({ parent: rail, order: i });
const keys = createKeyMap({});
document.addEventListener("keydown", (e) => focus.handleKey(e, keys));
createFocusMemory(focus).attach("home", rail);
