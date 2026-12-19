// The boot of the bench on Apple TV. Its web entry, ../../src/viestack/main.tsx, runs unchanged:
// it makes its renderer with createRenderer(), which gets the Canvas view runTvApp binds, and its
// key listeners hear the Siri Remote.
import { runTvApp } from "@vie-stack/nativescript/app";

runTvApp({
  entry: () => import(/* webpackChunkName: "main" */ "../../src/viestack/main"),
  // The page's query string, as on the web: "?stats" shows the renderer's overlay.
  search: "",
  // The bench is one screen with no way back inside it, and its key handler prevents the default
  // of every key it knows: Menu always goes to the system, which shows the Home screen.
  menu: "system",
  onPress: (p) => console.log(`remote ${p.button} ${p.phase}${p.toSystem ? " (to the system)" : ""}`),
});
