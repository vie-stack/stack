import { keyAction } from "@vie-stack/focus";
import { listen } from "./patch";
import { sameTarget, type Session } from "./session";
import { eventElement, isTextField } from "./target";
import type {
  ChoiceRecord,
  FocusRecord,
  KeyRecord,
  PointerRecord,
  ScrollRecord,
  Target,
  TargetRequest,
  TypingRecord,
} from "./types";

// A pause this long ends a run of typing, or one turn of the wheel.
const RUN = 1000;
// Keys that leave a text field or send it.
const LEAVES = /^(Enter|Tab|Escape|GoBack|BrowserBack)$/;
// The name of a key, not the text it writes: "Enter", "F9", "ColorF3Blue".
const NAMED = /^[A-Z][A-Za-z0-9]+$/;
const MODIFIERS = /^(Shift|Control|Alt|AltGraph|Meta|OS|CapsLock|NumLock|Fn|Dead|Process)$/;

/** Where a mouse, a pen or a finger was. */
interface Place {
  clientX: number;
  clientY: number;
  button?: number;
  detail?: number;
}

/** Records presses, clicks, keys, typing, choices, scrolls and the focus. */
export function recordInput(session: Session): void {
  const { window: win, options } = session;
  if (!win || !win.document) return;
  const doc = win.document;
  const parts = options.record || {};
  const on = <E extends Event>(type: string, handler: (event: E) => void, target: EventTarget = win) =>
    session.undo.push(listen(target, type, (event: E) => session.run(() => session.skipped(event) || handler(event))));
  const describe = (kind: TargetRequest["kind"], event: Event, x?: number, y?: number) =>
    session.target({ kind, event, element: eventElement(event), x, y });

  let typing: TypingRecord | undefined;
  const type = (target: Target | undefined, count: number, deleted: number) => {
    const t = session.now();
    if (typing && t - (typing.until || typing.t) < RUN * 5 && sameTarget(typing.target, target)) {
      typing.until = t;
      typing.count += count;
      if (deleted) typing.deleted = (typing.deleted || 0) + deleted;
      return;
    }
    typing = { t, type: "typing", count };
    if (deleted) typing.deleted = deleted;
    if (target) typing.target = target;
    session.add(typing);
  };

  if (parts.pointer !== false) {
    const pointer = (action: PointerRecord["action"], e: Event, at: Place, device?: string) => {
      const target = describe("pointer", e, at.clientX, at.clientY);
      const byKey = action === "click" && at.detail === 0 && e.isTrusted;
      if (target && target.typing === "key") {
        // Which key it was shows in the place too: only that one was pressed.
        // A click a key made was counted with the key.
        if (action === "click" && !byKey) type(target, 1, 0);
        return;
      }
      typing = undefined;
      const record: PointerRecord = { t: session.now(), type: "pointer", action };
      if (device === "mouse" || device === "touch" || device === "pen") record.pointer = device;
      if (!byKey) {
        record.x = Math.round(at.clientX);
        record.y = Math.round(at.clientY);
      }
      if (at.button && at.button > 0) record.button = at.button;
      if (target) record.target = target;
      if (byKey) record.by = "key";
      else if (!e.isTrusted) record.by = "script";
      session.add(record);
    };
    const pointed = (action: PointerRecord["action"]) => (e: PointerEvent) => pointer(action, e, e, e.pointerType);
    if ("PointerEvent" in win) {
      on("pointerdown", pointed("down"));
      on("pointerup", pointed("up"));
      on("pointercancel", pointed("cancel"));
    } else {
      // Chromium before 55: a touch comes with its own events, then with a mouse's made from it.
      let touched = -RUN;
      const touch = (action: PointerRecord["action"]) => (e: TouchEvent) => {
        touched = session.now();
        if (e.changedTouches[0]) pointer(action, e, e.changedTouches[0], "touch");
      };
      const mouse = (action: PointerRecord["action"]) => (e: MouseEvent) => {
        if (session.now() - touched > RUN) pointer(action, e, e, "mouse");
      };
      on("touchstart", touch("down"));
      on("touchend", touch("up"));
      on("touchcancel", touch("cancel"));
      on("mousedown", mouse("down"));
      on("mouseup", mouse("up"));
    }
    on("click", pointed("click"));
    on("contextmenu", pointed("contextmenu"));
    on<Event>("change", (e) => {
      const el = eventElement(e) as HTMLSelectElement | null;
      if (!el || el.tagName !== "SELECT") return;
      const record: ChoiceRecord = { t: session.now(), type: "choice", index: el.selectedIndex, of: el.options.length };
      const target = describe("pointer", e);
      if (target) record.target = target;
      session.add(record);
    });
  }

  if (parts.keys !== false) {
    let last: { record: KeyRecord; id: string } | undefined;
    on<KeyboardEvent>("keydown", (e) => {
      const name = e.key && e.key !== "Unidentified" ? e.key : "";
      if (MODIFIERS.test(name) || e.keyCode === 229) return;
      const id = `${e.code}|${name}|${e.keyCode}`;
      if (e.repeat && last && last.id === id) {
        last.record.repeats = (last.record.repeats || 0) + 1;
        last.record.until = session.now();
        return;
      }
      last = undefined;
      const target = describe("key", e);
      const action = keyAction(e);
      // What is not the name of a key is text, also when it is longer than one letter (an emoji, a composed one).
      const character = !!name && name !== " " && !NAMED.test(name);
      // AltGr is Ctrl+Alt on some systems, and Alt writes letters on others: those are text.
      const shortcut = e.metaKey || (e.ctrlKey && !e.altKey) || (e.altKey && !character);
      if (target && target.typing === "key") {
        // Where the arrows went tells which key was pressed: only the presses are counted. Back is a step.
        if (action !== "back" || name === "Backspace") {
          if (action === "enter" || character) type(target, 1, 0);
          return;
        }
      } else if (target && target.typing) {
        // In a field, only the keys that leave it or send it have a name: "input" counts the text.
        if (!shortcut && !LEAVES.test(name) && e.keyCode !== 461 && e.keyCode !== 10009) return;
      }
      // A remote may send a digit as a key code alone.
      const digit = !name && e.keyCode >= 48 && e.keyCode <= 90;
      if (!shortcut && !options.characterKeys && (character || digit)) {
        type(target, 1, 0);
        return;
      }
      typing = undefined;
      const record: KeyRecord = {
        t: session.now(),
        type: "key",
        key: name === " " ? "Space" : name || (digit ? String.fromCharCode(e.keyCode) : `keyCode ${e.keyCode}`),
      };
      if (e.code) record.code = e.code;
      if (e.keyCode) record.keyCode = e.keyCode;
      // PageUp and Alt share their codes with a remote's channel and menu keys: a name wins over a code.
      if (action && !character && (!name || keyAction({ key: name }) === action || e.keyCode > 180)) {
        const plain = action.toLowerCase();
        if (record.key.toLowerCase() !== plain && record.key.toLowerCase() !== "arrow" + plain) record.action = action;
      }
      const modifiers = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Meta"]
        .filter(Boolean)
        .join("+");
      if (modifiers) record.modifiers = modifiers;
      if (target) record.target = target;
      session.add(record);
      last = { record, id };
    });
    on<KeyboardEvent>("keyup", (e) => {
      const name = e.key && e.key !== "Unidentified" ? e.key : "";
      if (last && last.id === `${e.code}|${name}|${e.keyCode}`) {
        last.record.held = Math.round(session.now() - last.record.t);
        last = undefined;
      }
    });
    // The length of each field, to know how much an "input" added without keeping any text.
    const lengths = new WeakMap<Element, number>();
    const lengthOf = (el: Element) => {
      const value = (el as HTMLInputElement).value;
      return typeof value === "string" ? value.length : (el.textContent || "").length;
    };
    on<InputEvent>("input", (e) => {
      const el = eventElement(e);
      if (!el) return;
      const target = describe("key", e);
      if (!target || target.typing !== "field") return;
      const length = lengthOf(el);
      const before = lengths.get(el);
      lengths.set(el, length);
      const kind = e.inputType || "";
      const change = before === undefined ? (kind.startsWith("delete") ? -1 : 1) : length - before;
      if (change < 0 || kind.startsWith("delete")) type(target, 0, 1);
      else type(target, change, 0);
    });
    on<FocusEvent>("focusin", (e) => {
      const el = eventElement(e);
      if (el && isTextField(el)) lengths.set(el, lengthOf(el));
    });
  }

  if (parts.focus !== false) {
    let last: Target | undefined;
    on<FocusEvent>("focusin", (e) => {
      const target = describe("focus", e);
      if (!target || sameTarget(last, target)) return;
      last = target;
      const record: FocusRecord = { t: session.now(), type: "focus", target };
      session.add(record);
    });
  }

  if (parts.scroll !== false) {
    // Reading a scroll position can force a layout: once a gesture, 200 ms after its last event.
    let open: { record: ScrollRecord; element: Element; timer: ReturnType<typeof setTimeout> } | undefined;
    const close = () => {
      if (!open) return;
      const { record, element, timer } = open;
      clearTimeout(timer);
      open = undefined;
      session.run(() => {
        record.x = Math.round(element.scrollLeft);
        record.y = Math.round(element.scrollTop);
      });
    };
    on<Event>("scroll", (e) => {
      const node = e.target as Node | null;
      const element = !node || node.nodeType !== 1 ? doc.scrollingElement || doc.documentElement : (node as Element);
      if (open && open.element === element) {
        clearTimeout(open.timer);
        open.record.until = session.now();
        open.timer = setTimeout(close, 200);
        return;
      }
      close();
      const record: ScrollRecord = { t: session.now(), type: "scroll", action: "scroll", x: 0, y: 0 };
      const target = session.target({ kind: "scroll", event: e, element });
      if (target) record.target = target;
      open = { record: session.add(record), element, timer: setTimeout(close, 200) };
    });
    session.undo.push(() => {
      if (!open) return;
      const { record, element, timer } = open;
      clearTimeout(timer);
      record.x = Math.round(element.scrollLeft);
      record.y = Math.round(element.scrollTop);
      open = undefined;
    });
    // The wheel matters where nothing scrolls: a canvas that moves its own content.
    let wheel: { record: ScrollRecord; element: Element | null } | undefined;
    on<WheelEvent>("wheel", (e) => {
      const element = eventElement(e);
      if (!element || element.tagName !== "CANVAS") return;
      const t = session.now();
      const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
      if (!wheel || wheel.element !== element || t - (wheel.record.until || wheel.record.t) > RUN) {
        const record: ScrollRecord = { t, type: "scroll", action: "wheel", x: 0, y: 0 };
        const target = describe("scroll", e, e.clientX, e.clientY);
        if (target) record.target = target;
        wheel = { record: session.add(record), element };
      } else wheel.record.until = t;
      wheel.record.x += Math.round(e.deltaX * unit);
      wheel.record.y += Math.round(e.deltaY * unit);
    });
  }
}
