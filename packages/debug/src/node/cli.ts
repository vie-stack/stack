import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createReport } from "../report";
import type { Recording } from "../types";
import { startReceiver, type Receiver } from "./receiver";

/** The CLI's help text. */
export const USAGE = `js-stack-debug: takes bug recordings of @js-stack/debug on a developer's machine.

  js-stack-debug receive [--out <dir>] [--port <port>] [--lan] [--allow-origin <origin>]...
                         [--max-bytes <n>] [--max-reports <n>] [--max-chars <n>]
      Waits for recordings and writes each to <out>/<time>-<random>/ as report.md, recording.json and,
      when the app gave a picture, screenshot.png. --out defaults to .debug-reports (it ignores itself
      in git), --port to 4488. Only this computer can send, from pages of localhost and of each
      --allow-origin. With --lan, devices of the local network can too, each after giving the one-time
      code shown here. Stop it with Ctrl+C.

  js-stack-debug report <recording.json> [--out <file>] [--max-chars <n>]
      Writes the report of a recording again, with another size limit: to <file>, or here.`;

/** What {@link main} may be given instead of the real terminal. */
export interface CliOptions {
  log?: (text: string) => void;
  /** Called with the running receiver, so that a test can stop it. */
  onReceiver?: (receiver: Receiver) => void;
}

const positive = (name: string, value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} takes a whole number, not "${value}".`);
  return n;
};

/** Runs the CLI with its arguments (without `node` and the script). Resolves with the exit code. */
export async function main(argv: string[], options: CliOptions = {}): Promise<number> {
  const log = options.log || console.log;
  const [command, ...rest] = argv;
  if (!command || command === "help" || command === "--help" || command === "-h") {
    log(USAGE);
    return command ? 0 : 1;
  }
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      out: { type: "string" },
      port: { type: "string" },
      lan: { type: "boolean" },
      "allow-origin": { type: "string", multiple: true },
      "max-bytes": { type: "string" },
      "max-reports": { type: "string" },
      "max-chars": { type: "string" },
    },
    strict: true,
  });
  const maxChars = positive("max-chars", values["max-chars"]);

  if (command === "report") {
    const file = positionals[0];
    if (!file) throw new Error("report needs a recording.json. Run js-stack-debug --help.");
    const report = createReport(JSON.parse(readFileSync(file, "utf8")) as Recording, { maxChars });
    if (values.out) writeFileSync(values.out, report);
    else log(report);
    return 0;
  }
  if (command !== "receive") throw new Error(`There is no command "${command}". Run js-stack-debug --help.`);

  let started = false;
  const showCode = (code: string) => log(`Code for the next device: ${code}`);
  const receiver = await startReceiver({
    out: values.out,
    port: positive("port", values.port),
    lan: values.lan,
    allowOrigins: values["allow-origin"],
    maxBytes: positive("max-bytes", values["max-bytes"]),
    maxReports: positive("max-reports", values["max-reports"]),
    maxChars,
    onCode: (code) => started && showCode(code),
    onReport: ({ folder }) => log(`New report: ${join(folder, "report.md")}`),
  });
  started = true;
  log(`Waiting for recordings, written to ${receiver.out}`);
  for (const url of receiver.urls) log(`  ${url}`);
  if (receiver.code) {
    log("Anyone on this network can reach it: a device sends only after it gave the code, which works once.");
    showCode(receiver.code);
  } else log("Only apps on this computer can send. For a TV or a phone, start it with --lan.");
  if (options.onReceiver) options.onReceiver(receiver);
  await new Promise<void>((done) => {
    const close = receiver.close;
    receiver.close = async () => {
      await close();
      done();
    };
    const stop = () => void receiver.close();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  return 0;
}
