// The recorder alone (@js-stack/debug): the base its opt-in parts are measured against. It must hold no
// module of an opt-in subpath (report, export, overlay, node) and nothing of another package but the
// remote's key names of @vie-stack/focus.
import { createRecorder } from "@js-stack/debug";

const recorder = createRecorder({ app: { name: "Shop", version: "1.0.0" }, keepLast: { seconds: 60 } });
recorder.start();
recorder.mark("ready", { items: 3 });
Object.assign(window, { exportBug: () => recorder.export() });
