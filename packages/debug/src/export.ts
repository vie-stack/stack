// Getting a recording out of the app, opt-in: import { sendRecording } from "@js-stack/debug/export".
// Nothing here runs by itself: the app, or a person through the overlay, calls it.
import { DebugError, isDebugError, type DebugErrorCode } from "./errors";
import { RECEIVER_PATH, TOKEN_HEADER } from "./protocol";
import { createReport, type ReportOptions } from "./report";
import type { Recording } from "./types";

/** Copies the report to the clipboard. Rejects with `UNSUPPORTED` where there is none (a TV). */
export async function copyReport(recording: Recording, options?: ReportOptions): Promise<void> {
  const text = createReport(recording, options);
  const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
  if (clipboard && clipboard.writeText) {
    try {
      await clipboard.writeText(text);
      return;
    } catch {
      // Refused (no permission, the page is not focused): the older way may still work.
    }
  }
  if (!copyBySelection(text)) throw new DebugError("UNSUPPORTED", "This browser has no clipboard for the page.");
}

function copyBySelection(text: string): boolean {
  if (typeof document === "undefined" || !document.execCommand) return false;
  const focused = document.activeElement as HTMLElement | null;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("data-js-stack-debug", "");
  area.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0";
  document.body.appendChild(area);
  try {
    area.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(area);
    if (focused && focused.focus) focused.focus();
  }
}

const fileName = (recording: Recording, end: string) =>
  `debug-${recording.startedAt.slice(0, 19).replace(/[^\d]+/g, "-")}${end}`;

/** Downloads the report (`.md`) or the whole recording (`.json`) as a file. */
export function downloadRecording(
  recording: Recording,
  what: "report" | "json" = "report",
  options?: ReportOptions,
): void {
  if (typeof document === "undefined" || typeof URL === "undefined" || !URL.createObjectURL)
    throw new DebugError("UNSUPPORTED", "This browser cannot download a file from the page.");
  const json = what === "json";
  const text = json ? JSON.stringify(recording) : createReport(recording, options);
  const url = URL.createObjectURL(new Blob([text], { type: json ? "application/json" : "text/markdown" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName(recording, json ? ".json" : ".md");
  link.setAttribute("data-js-stack-debug", "");
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** Whether the device has a share sheet. */
export const canShare = (): boolean => typeof navigator !== "undefined" && typeof navigator.share === "function";

/** Opens the share sheet of a phone with the report as a file, or as text where files cannot be shared. */
export async function shareReport(recording: Recording, options?: ReportOptions): Promise<void> {
  if (!canShare()) throw new DebugError("UNSUPPORTED", "This device has no share sheet for the page.");
  const text = createReport(recording, options);
  const title = "Bug report";
  let data: ShareData = { title, text };
  if (typeof File === "function" && navigator.canShare) {
    const files = [new File([text], fileName(recording, ".txt"), { type: "text/plain" })];
    if (navigator.canShare({ files })) data = { title, files };
  }
  try {
    await navigator.share(data);
  } catch (error) {
    // Closing the sheet is an answer, not a failure.
    if (!error || (error as Error).name !== "AbortError") throw error;
  }
}

/** Options of {@link sendRecording}. */
export interface SendOptions {
  /** The address the receiver printed, such as `http://192.168.1.20:4488`. */
  url: string;
  /** The code the receiver printed. Needed once per device, when the receiver listens on the network. */
  code?: string;
  /** Milliseconds before it gives up. Default 30000. */
  timeout?: number;
}

/** What the receiver answered. */
export interface SendResult {
  /** The folder it wrote on the developer's machine. */
  folder: string;
}

/**
 * Sends the recording to the receiver on a developer's machine (`js-stack-debug receive`), which writes
 * `report.md` and `recording.json`. Only to `url`, and only when called.
 *
 * Rejects with `NEEDS_CODE` when the receiver wants its code: ask the person for it and call again.
 */
export async function sendRecording(recording: Recording, options: SendOptions): Promise<SendResult> {
  const base = (options.url || "").replace(/\/+$/, "");
  if (!/^https?:\/\/[^/]/i.test(base))
    throw new DebugError("BAD_ADDRESS", `"${options.url}" is not the address of a receiver: it starts with http://.`);
  const timeout = options.timeout || 30000;
  const body = JSON.stringify(recording);
  const send = async () => (await post(base, "report", body, timeout, readToken(base))) as unknown as SendResult;
  const pair = async () => {
    const answer = await post(base, "pair", JSON.stringify({ code: options.code }), timeout);
    keepToken(base, String(answer.token));
  };
  if (options.code && !readToken(base)) {
    try {
      await pair();
    } catch (error) {
      // A receiver of this computer only wants no code.
      if (!isDebugError(error, "REFUSED")) throw error;
    }
    return send();
  }
  try {
    return await send();
  } catch (error) {
    // The receiver was started again since: the token is of the one before.
    if (!options.code || !isDebugError(error, "NEEDS_CODE")) throw error;
  }
  await pair();
  return send();
}

const CODES: DebugErrorCode[] = ["NEEDS_CODE", "BAD_CODE", "TOO_LARGE", "BAD_RECORDING"];

// XMLHttpRequest: it has a timeout on every engine, where fetch needs a newer AbortController.
function post(
  base: string,
  path: string,
  body: string,
  timeout: number,
  token?: string,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const failed = (why: string) => () =>
      reject(new DebugError("NETWORK", `The receiver at ${base} ${why}. Is it running, and on the same network?`));
    const xhr = new XMLHttpRequest();
    xhr.open("POST", base + RECEIVER_PATH + path);
    xhr.timeout = timeout;
    xhr.setRequestHeader("content-type", "application/json");
    if (token) xhr.setRequestHeader(TOKEN_HEADER, token);
    xhr.onerror = failed("could not be reached");
    xhr.ontimeout = failed("did not answer in time");
    xhr.onabort = failed("did not get the whole recording");
    xhr.onload = () => {
      let answer: Record<string, unknown> = {};
      try {
        answer = JSON.parse(xhr.responseText) as Record<string, unknown>;
      } catch {
        // Not the receiver: the status says enough.
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(answer);
      const code = CODES.filter((c) => c === answer.code)[0] || "REFUSED";
      reject(new DebugError(code, String(answer.message || `The receiver answered HTTP ${xhr.status}.`)));
    };
    xhr.send(body);
  });
}

// The token a code was exchanged for, so that an app that starts again needs no new code. It is worth
// something only to that receiver, until it stops.
const tokenKey = (base: string) => `js-stack-debug:${base}`;
const memory: Record<string, string> = {};

function readToken(base: string): string | undefined {
  try {
    return localStorage.getItem(tokenKey(base)) || memory[base];
  } catch {
    return memory[base];
  }
}

function keepToken(base: string, token: string): void {
  memory[base] = token;
  try {
    localStorage.setItem(tokenKey(base), token);
  } catch {
    // No storage: kept until the page closes.
  }
}
