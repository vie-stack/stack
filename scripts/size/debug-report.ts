// vs: plain-debug
// The Markdown report on top of the recorder.
import { createRecorder } from "@js-stack/debug";
import { createReport } from "@js-stack/debug/report";

const recorder = createRecorder({ app: { name: "Shop", version: "1.0.0" }, keepLast: { seconds: 60 } });
recorder.start();
recorder.mark("ready", { items: 3 });
Object.assign(window, { exportBug: () => recorder.export().then((recording) => createReport(recording)) });
