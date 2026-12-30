// vs: plain-debug
// The overlay, with everything it exports, on top of the recorder.
import { createRecorder } from "@js-stack/debug";
import { mountOverlay } from "@js-stack/debug/overlay";

const recorder = createRecorder({ app: { name: "Shop", version: "1.0.0" }, keepLast: { seconds: 60 } });
recorder.start();
recorder.mark("ready", { items: 3 });
mountOverlay(recorder, { send: { url: "http://localhost:4488" } });
