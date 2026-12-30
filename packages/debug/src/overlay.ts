// Buttons on the screen, opt-in: import { mountOverlay } from "@js-stack/debug/overlay".
// Record, mark the bug, export: by touch, mouse, keyboard and TV remote (arrows, OK, Back).
import { keyAction } from "@vie-stack/focus";
import { DebugError } from "./errors";
import { canShare, copyReport, downloadRecording, sendRecording, shareReport } from "./export";
import type { ReportOptions } from "./report";
import type { Recorder } from "./types";

/** A way out of the app that the overlay can offer. */
export type OverlayExport = "copy" | "download" | "share" | "send";

/** The words of the overlay, for an app in another language. */
export interface OverlayTexts {
  title: string;
  record: string;
  stop: string;
  bug: string;
  note: string;
  copy: string;
  download: string;
  share: string;
  send: string;
  close: string;
  erase: string;
  recording: string;
  stopped: string;
  marked: string;
  working: string;
  copied: string;
  downloaded: string;
  shared: string;
  sent: string;
  code: string;
}

const TEXTS: OverlayTexts = {
  title: "Debug recorder",
  record: "Record",
  stop: "Stop",
  bug: "Mark bug",
  note: "What went wrong? (optional)",
  copy: "Copy report",
  download: "Download report",
  share: "Share report",
  send: "Send to developer",
  close: "Close",
  erase: "Erase",
  recording: "Recording",
  stopped: "Not recording",
  marked: "Bug marked. Now export it.",
  working: "Working…",
  copied: "Report copied.",
  downloaded: "Report downloaded.",
  shared: "Report shared.",
  sent: "Sent.",
  code: "Type the 6-digit code the receiver shows",
};

/** Options of {@link mountOverlay}. */
export interface OverlayOptions {
  /** The receiver to send to. Without it there is no "Send" button, and nothing can be sent. */
  send?: { url: string; code?: string };
  /** The exports to offer. Default: those the device can do ("copy" and "download" not on a TV). */
  exports?: OverlayExport[];
  /**
   * Keys that open and close the panel: names of `event.key`, or actions of a remote as
   * `@vie-stack/focus` names them. Default `["F9", "blue"]` (the blue button). `[]` turns it off.
   */
  openKeys?: string[];
  /** Show the small button in the corner. Default `true`; without it only `openKeys` and `open()` open the panel. */
  button?: boolean;
  /** The corner of the button and the panel. Default `"bottom-right"`. */
  corner?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  /** Options of the report that is copied, downloaded or shared. */
  report?: ReportOptions;
  /** Words to replace, for another language. */
  texts?: Partial<OverlayTexts>;
  /** Where to put it. Default `document.body`. */
  parent?: HTMLElement;
}

/** The overlay on the page. */
export interface Overlay {
  /** Its element. The recorder leaves out what happens in it. */
  readonly element: HTMLElement;
  open(): void;
  close(): void;
  /** Takes it off the page. The recorder goes on. */
  destroy(): void;
}

const TV = /\b(Web0S|webOS|Tizen|SMART-TV|SmartTV|HbbTV|Android TV)\b/i;

const BASE = "font:16px/1.4 system-ui,-apple-system,Roboto,sans-serif;box-sizing:border-box;";
const BUTTON =
  BASE +
  "display:block;width:100%;margin:6px 0 0;padding:10px 14px;border:2px solid transparent;border-radius:8px;background:#2c3440;color:#fff;text-align:left;cursor:pointer;outline:none;";

/**
 * Puts the overlay on the page: a small button that opens a panel to record, mark the bug (with a note) and
 * export. While the panel is open its keys do not reach the app.
 *
 * ```ts
 * mountOverlay(recorder, { send: { url: "http://192.168.1.20:4488" } });
 * ```
 */
export function mountOverlay(recorder: Recorder, options: OverlayOptions = {}): Overlay {
  const text: OverlayTexts = { ...TEXTS, ...options.texts };
  const openKeys = options.openKeys || ["F9", "blue"];
  const corner = (options.corner || "bottom-right").split("-") as ["top" | "bottom", "left" | "right"];
  const tv = TV.test(navigator.userAgent);
  const exports =
    options.exports || (["copy", "download", "share", "send"] as const).filter((e) => (e === "send" ? true : !tv));

  const element = document.createElement("div");
  element.setAttribute("data-js-stack-debug", "");
  element.style.cssText = `position:fixed;${corner[0]}:16px;${corner[1]}:16px;z-index:2147483647;`;

  let panel: HTMLElement | undefined;
  let status: HTMLElement | undefined;
  let focusedBefore: HTMLElement | null = null;
  let note = "";
  let returning = false;

  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, css: string, content?: string) => {
    const el = document.createElement(tag);
    el.style.cssText = css;
    if (content) el.textContent = content;
    return el;
  };
  const highlight = (el: HTMLElement) => {
    el.addEventListener("focus", () => (el.style.borderColor = "#5aa9ff"));
    el.addEventListener("blur", () => (el.style.borderColor = "transparent"));
  };
  const button = (label: string, press: () => void) => {
    const el = make("button", BUTTON, label);
    el.type = "button";
    highlight(el);
    el.addEventListener("click", press);
    return el;
  };
  const say = (message: string) => {
    if (status) status.textContent = message;
  };

  const small = button("●", () => overlay.open());
  small.setAttribute("aria-label", text.title);
  small.style.width = "44px";
  small.style.margin = "0";
  small.style.textAlign = "center";
  small.style.opacity = "0.75";
  const showSmall = () => {
    small.style.color = recorder.recording ? "#ff5a5a" : "#9aa4b2";
    small.style.display = options.button === false || panel ? "none" : "block";
  };

  const focusables = () =>
    panel ? (Array.prototype.slice.call(panel.querySelectorAll("button,input")) as HTMLElement[]) : [];

  const run = (work: () => Promise<string>) => {
    say(text.working);
    work().then(say, (error: unknown) => {
      if (error instanceof DebugError && (error.code === "NEEDS_CODE" || error.code === "BAD_CODE")) {
        askCode(error.code === "BAD_CODE" ? error.message : "");
        return;
      }
      say(error instanceof Error ? error.message : String(error));
    });
  };
  const send = (code?: string) =>
    run(async () => {
      const { folder } = await sendRecording(await recorder.export(), { ...options.send!, ...(code ? { code } : {}) });
      return `${text.sent} ${folder}`;
    });
  const actions: Record<OverlayExport, () => void> = {
    copy: () => run(async () => (await copyReport(await recorder.export(), options.report), text.copied)),
    download: () =>
      run(async () => (downloadRecording(await recorder.export(), "report", options.report), text.downloaded)),
    share: () => run(async () => (await shareReport(await recorder.export(), options.report), text.shared)),
    send: () => send(),
  };

  const fill = (children: HTMLElement[], focus = 0) => {
    if (!panel) return;
    panel.textContent = "";
    status = make("div", BASE + "min-height:22px;margin-top:8px;color:#c6d0dc;word-break:break-word;");
    status.setAttribute("role", "status");
    for (const child of children) panel.appendChild(child);
    panel.appendChild(status);
    const list = focusables();
    if (list[focus]) list[focus]!.focus();
  };

  const showMenu = (message?: string, focus?: number) => {
    const title = make("div", BASE + "font-weight:600;", text.title);
    const input = make("input", BUTTON + "cursor:text;background:#161b22;");
    input.type = "text";
    input.placeholder = text.note;
    input.setAttribute("aria-label", text.note);
    input.value = note;
    input.addEventListener("input", () => (note = input.value));
    highlight(input);
    const toggle = button(recorder.recording ? text.stop : text.record, () => {
      if (recorder.recording) recorder.stop();
      else recorder.start();
      showMenu(undefined, 0);
    });
    const list: HTMLElement[] = [title, toggle];
    if (recorder.recording) {
      list.push(
        input,
        button(text.bug, () => {
          recorder.bug(note.trim() || undefined);
          note = "";
          input.value = "";
          say(text.marked);
        }),
      );
    }
    for (const name of exports) {
      if ((name === "send" && !options.send) || (name === "share" && !canShare())) continue;
      list.push(button(text[name], actions[name]));
    }
    list.push(button(text.close, () => overlay.close()));
    // The panel opens on "Mark bug": the reason it was opened.
    fill(list, focus === undefined ? (recorder.recording ? 2 : 0) : focus);
    say(message || (recorder.recording ? text.recording : text.stopped));
  };

  // A TV has no keyboard to type a code with: a pad for the arrows and OK. Number keys work too.
  let typed: ((digit: string) => void) | undefined;
  const askCode = (message: string) => {
    if (!panel) return;
    let code = "";
    const shown = make("div", BASE + "margin:8px 0;font-size:24px;letter-spacing:6px;", "______");
    const pad = make("div", "display:flex;flex-wrap:wrap;margin:0 -3px;");
    const put = (digit: string) => {
      code = (code + digit).slice(0, 6);
      shown.textContent = (code + "______").slice(0, 6);
      if (code.length === 6) {
        typed = undefined;
        showMenu(text.working);
        send(code);
      }
    };
    typed = put;
    for (const digit of "1234567890") {
      const key = button(digit, () => put(digit));
      key.style.width = "calc(33.33% - 6px)";
      key.style.margin = "6px 3px 0";
      key.style.textAlign = "center";
      pad.appendChild(key);
    }
    const erase = button(text.erase, () => {
      code = code.slice(0, -1);
      shown.textContent = (code + "______").slice(0, 6);
    });
    const back = button(text.close, () => showMenu());
    fill([make("div", BASE + "font-weight:600;", text.code), shown, pad, erase, back]);
    say(message);
  };

  // The nearest button in the direction of an arrow, by where they are on the screen.
  const move = (direction: string) => {
    const list = focusables();
    const from = (document.activeElement as HTMLElement).getBoundingClientRect();
    const sideways = direction === "left" || direction === "right";
    const sign = direction === "left" || direction === "up" ? -1 : 1;
    let best: HTMLElement | undefined;
    let bestScore = Infinity;
    for (const el of list) {
      const to = el.getBoundingClientRect();
      const dx = to.left + to.width / 2 - from.left - from.width / 2;
      const dy = to.top + to.height / 2 - from.top - from.height / 2;
      const along = (sideways ? dx : dy) * sign;
      if (along <= 2) continue;
      const across = Math.abs(sideways ? dy : dx);
      if (sideways && across > to.height / 2) continue;
      const score = along + across * 2;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    if (best) best.focus();
  };

  const isOpenKey = (e: KeyboardEvent) => {
    const action = keyAction(e);
    return openKeys.indexOf(e.key) >= 0 || (!!action && openKeys.indexOf(action) >= 0);
  };
  const inside = (e: Event) => element.contains(e.target as Node | null);
  // Keys pressed while the panel had them: their repeats and their release are not the app's either, also
  // when the press closed the panel.
  const taken: Record<number, boolean> = {};
  const onKey = (e: KeyboardEvent) => {
    const wasTaken = taken[e.keyCode];
    if (e.type === "keyup") taken[e.keyCode] = false;
    else if (panel || isOpenKey(e)) taken[e.keyCode] = true;
    if (!panel && wasTaken && (e.type === "keyup" || e.repeat)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (isOpenKey(e)) {
      if (e.type === "keydown" && !e.repeat) {
        if (panel) overlay.close();
        else overlay.open();
      }
    } else if (!panel) return;
    else if (e.type === "keydown") {
      const active = document.activeElement;
      const field = active && active.tagName === "INPUT";
      const action = keyAction(e);
      if (typed && /^\d$/.test(e.key)) typed(e.key);
      else if (action === "up" || action === "down" || ((action === "left" || action === "right") && !field))
        move(action);
      else if (action === "back" && !(field && e.key === "Backspace")) {
        if (typed) {
          typed = undefined;
          showMenu();
        } else overlay.close();
      } else {
        // Enter, Tab, text: the browser's own way, but not the app's.
        e.stopImmediatePropagation();
        if (!inside(e)) e.preventDefault();
        return;
      }
    } else {
      e.stopImmediatePropagation();
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  const overlay: Overlay = {
    element,
    open() {
      if (panel) return;
      focusedBefore = document.activeElement as HTMLElement | null;
      panel = make(
        "div",
        BASE +
          "width:300px;max-width:calc(100vw - 32px);max-height:calc(100vh - 32px);overflow:auto;padding:14px;border-radius:12px;background:#0d1117;color:#fff;box-shadow:0 8px 32px rgba(0,0,0,.5);",
      );
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-label", text.title);
      element.appendChild(panel);
      showMenu();
      showSmall();
    },
    close() {
      if (!panel) return;
      element.removeChild(panel);
      panel = undefined;
      status = undefined;
      typed = undefined;
      showSmall();
      returning = true;
      if (focusedBefore && focusedBefore !== document.body && focusedBefore.focus) focusedBefore.focus();
      returning = false;
    },
    destroy() {
      overlay.close();
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
      stopIgnoring();
      if (element.parentNode) element.parentNode.removeChild(element);
    },
  };
  // What a person does with the recorder is not a step to the bug.
  const stopIgnoring = recorder.ignore(
    (e) => returning || inside(e) || (e.type.startsWith("key") && (!!panel || isOpenKey(e as KeyboardEvent))),
  );
  // Presses on the overlay stay in it: the app under it may listen on the window.
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend", "click", "wheel"])
    element.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("keyup", onKey, true);
  element.appendChild(small);
  showSmall();
  (options.parent || document.body).appendChild(element);
  return overlay;
}
