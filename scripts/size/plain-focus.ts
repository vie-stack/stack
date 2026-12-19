// The focus engine with a rail of items and remote keys: the base for apps that use focus.
import { createFocusEngine, createKeyMap } from "@vie-stack/focus";

const focus = createFocusEngine();
const rail = focus.add({ group: { topology: "row", memory: true } });
for (let i = 0; i < 3; i++) focus.add({ parent: rail, order: i });
const keys = createKeyMap({});
document.addEventListener("keydown", (e) => focus.handleKey(e, keys));
