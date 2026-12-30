import type { DebugSource, Target, TargetRequest } from "./types";

const MAX_LABEL = 80;
const INPUT_BUTTONS = /^(button|submit|reset|image|checkbox|radio|range|color|file|hidden)$/i;
const CONTROL =
  "a[href],button,input,select,textarea,summary,label,option,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=radio],[role=switch]";
// Elements made to react without saying what they are. Often a control, sometimes the whole page.
const REACTS = "[tabindex],[onclick]";

/** The attribute that keeps an element and everything in it out of a recording. */
export const PRIVATE_ATTRIBUTE = "data-debug-private";

/** The element an event started on, inside open shadow roots too. */
export function eventElement(event: Event): Element | null {
  const path = event.composedPath ? event.composedPath() : [];
  const node = (path[0] || event.target) as Node | null;
  if (!node || typeof node.nodeType !== "number") return null;
  return node.nodeType === 1 ? (node as Element) : node.parentElement;
}

/** Whether a person types text into this element. */
export function isTextField(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === "textarea") return true;
  if (tag === "input") return !INPUT_BUTTONS.test(el.getAttribute("type") || "text");
  if ((el as HTMLElement).isContentEditable) return true;
  const role = el.getAttribute("role");
  return role === "textbox" || role === "searchbox";
}

const clean = (text: string | null | undefined, max = MAX_LABEL) => {
  const out = (text || "")
    .slice(0, max * 5)
    .replace(/\s+/g, " ")
    .trim();
  return out.length > max ? out.slice(0, max) + "…" : out;
};

/** One letter or digit: the label of a key on an on-screen keyboard or a PIN pad. */
export function isKeyLabel(label: string | undefined): boolean {
  return !!label && label.length === 1 && (/\d/.test(label) || label.toLowerCase() !== label.toUpperCase());
}

// The text of an element, without that of the fields and menus in it (a label around its select).
function textOf(node: Node, max = 400): string {
  let out = "";
  for (let c = node.firstChild; c && out.length < max; c = c.nextSibling) {
    if (c.nodeType === 3) out += c.nodeValue;
    else if (
      c.nodeType === 1 &&
      !/^(select|textarea|script|style)$/i.test((c as Element).tagName) &&
      !isTextField(c as Element)
    )
      out += " " + textOf(c, max - out.length) + " ";
  }
  return out;
}

function labelOf(el: Element, field: boolean): string {
  const attr = (name: string) => clean(el.getAttribute(name));
  const named = attr("aria-label");
  if (named) return named;
  const by = el.getAttribute("aria-labelledby");
  const doc = el.ownerDocument;
  if (by && doc) {
    const text = clean(
      by
        .split(/\s+/)
        .map((id) => {
          const named = doc.getElementById(id);
          return named ? textOf(named) : "";
        })
        .join(" "),
    );
    if (text) return text;
  }
  if (field || /^(input|select)$/i.test(el.tagName)) {
    // Never the value, nor the text of an editable element: that is what the person typed.
    const labels = (el as HTMLInputElement).labels;
    const label = labels && labels.length ? clean(textOf(labels[0]!)) : "";
    if (label) return label;
    const type = el.getAttribute("type") || "";
    if (/^(submit|button|reset)$/i.test(type)) return attr("value") || attr("title");
    return attr("placeholder") || attr("title") || attr("name");
  }
  const image = attr("alt") || attr("title");
  if (image) return image;
  // The text of a control, or of an element that holds only text. Not of a container: that is the page.
  const whole = /^(html|body|canvas|video|iframe)$/i.test(el.tagName);
  const container = !matches(el, CONTROL) && el.childElementCount > 0;
  if (whole || (container && !matches(el, REACTS))) return "";
  const text = clean(textOf(el));
  if (container && text.length > MAX_LABEL) return "";
  if (text) return text;
  const img = el.querySelector && el.querySelector("[alt],[aria-label],title");
  return img ? clean(img.getAttribute("alt") || img.getAttribute("aria-label") || img.textContent) : "";
}

const matches = (el: Element, selector: string) => {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
};

const closest = (el: Element, selector: string): Element | null => (el.closest ? el.closest(selector) : null);

/** A short CSS selector for an element: from the nearest ancestor with an id, at most 5 levels. */
export function selectorOf(el: Element): string {
  const parts: string[] = [];
  let node: Element | null = el;
  for (let i = 0; node && i < 5; i++) {
    const tag = node.tagName.toLowerCase();
    if (node.id) {
      parts.unshift(`${tag}#${node.id}`);
      break;
    }
    const parent: Element | null = node.parentElement;
    let part = tag;
    if (parent && tag !== "body") {
      let same = 0;
      let index = 0;
      for (let c = parent.firstElementChild; c; c = c.nextElementSibling) {
        if (c.tagName !== node.tagName) continue;
        same++;
        if (c === node) index = same;
      }
      if (same > 1) part += `:nth-of-type(${index})`;
    }
    parts.unshift(part);
    if (tag === "body" || tag === "html") break;
    node = parent;
  }
  return parts.join(" > ");
}

/** Describes an element: the control it is in (the button around an icon), else the element itself. */
export function describeElement(element: Element): Target {
  if (closest(element, `[${PRIVATE_ATTRIBUTE}]`)) return { component: "private area", typing: "key" };
  let el = element;
  let field = isTextField(el);
  if (!field) {
    // Text inside an editable element, and the icon inside a button.
    for (let up: Element | null = el; up; up = up.parentElement) {
      if (isTextField(up)) {
        el = up;
        field = true;
        break;
      }
    }
    if (!field) el = closest(el, CONTROL) || closest(el, REACTS) || el;
  }
  const tag = el.tagName.toLowerCase();
  const type = tag === "input" ? el.getAttribute("type") : null;
  const role = el.getAttribute("role");
  const target: Target = { component: role || (tag === "a" ? "link" : type ? `${type} input` : tag) };
  const label = labelOf(el, field);
  const id = el.id || el.getAttribute("data-testid") || el.getAttribute("data-test-id");
  if (label) target.label = label;
  if (id) target.id = clean(id);
  target.path = selectorOf(el);
  if (field) target.typing = "field";
  return target;
}

/** Keeps what a target may say: nothing that tells which key of an on-screen keyboard it is. */
export function protect(target: Target, characterKeys: boolean): Target {
  if (target.typing === "key" || (!characterKeys && !target.typing && isKeyLabel(target.label)))
    return { component: target.component || "on-screen key", typing: "key" };
  const out: Target = {};
  if (target.component) out.component = clean(target.component);
  if (target.label) out.label = clean(target.label);
  if (target.id) out.id = clean(String(target.id));
  if (target.path) out.path = clean(target.path, 200);
  if (target.typing) out.typing = "field";
  return out;
}

/** Asks the sources, last added first, then the DOM. A source that throws is skipped. */
export function resolveTarget(
  sources: readonly DebugSource[],
  request: TargetRequest,
  characterKeys: boolean,
  onFailure: (error: unknown) => void,
): Target | undefined {
  // A private element, or a real text field, is never up to a source.
  const own = request.element ? describeElement(request.element) : undefined;
  if (own && own.typing) return protect(own, characterKeys);
  for (let i = sources.length - 1; i >= 0; i--) {
    const source = sources[i]!;
    if (!source.describeTarget) continue;
    try {
      const target = source.describeTarget(request);
      if (target) return protect(target, characterKeys);
    } catch (error) {
      onFailure(error);
    }
  }
  return own && protect(own, characterKeys);
}
