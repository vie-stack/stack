// vs: plain-renderer
// The Solid 2 binding (with focus) on top of the plain renderer. Solid itself is external, like in
// the other apps; the compiled JSX of an app calls these helpers.
import { createRenderer } from "@js-stack/renderer";
import { createElement, insert, render, setProp } from "@js-stack/renderer/solid";
import { createFocusEngine } from "@vie-stack/focus";

const renderer = createRenderer({ target: document.body });
const card = renderer.createNode({ x: 64, y: 64, w: 240, h: 360, color: 0x202030ff, radius: 12 });
card.insert(renderer.createNode({ y: 372, text: "Title", fontSize: 28 }));
renderer.root.insert(card);
render(
  () => {
    const view = createElement("view");
    setProp(view, "focusable", true);
    insert(view, "Title");
    return view;
  },
  renderer,
  createFocusEngine(),
);
