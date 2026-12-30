// vs: plain-debug
// Copy, download, share and send (with the report they need) on top of the recorder.
import { createRecorder } from "@js-stack/debug";
import { copyReport, downloadRecording, sendRecording, shareReport } from "@js-stack/debug/export";

const recorder = createRecorder({ app: { name: "Shop", version: "1.0.0" }, keepLast: { seconds: 60 } });
recorder.start();
recorder.mark("ready", { items: 3 });
Object.assign(window, {
  copy: () => recorder.export().then((recording) => copyReport(recording)),
  download: () => recorder.export().then((recording) => downloadRecording(recording)),
  share: () => recorder.export().then((recording) => shareReport(recording)),
  send: () => recorder.export().then((recording) => sendRecording(recording, { url: "http://localhost:4488" })),
});
