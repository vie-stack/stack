/** What stands in place of a masked value. */
export const MASK = "[masked]";

// Names whose value is a secret, whatever holds it. `auth` and `authorization` but not `author`; `pin` and `otp` only as whole words.
const NAMES =
  /passw|passphrase|passcode|pwd|secret|token|auth(?!or(?!i[sz]))|credential|cookie|session|jwt|api[-_]?key|access[-_]?key|private[-_]?key|signature|card[-_]?(number|no)|(^|[-_])(pass|pin|otp|cvv|cvc|ssn|sid)($|[-_])/i;
// Names that are a secret in a URL and ordinary words elsewhere (`code: 404`).
const URL_NAMES = /^(code|key|sig|hash|hmac|state|nonce|ticket|x-amz-.*)$/i;

/** Whether values under this name are masked. `extra` adds names. */
export function isSensitive(name: string, extra?: RegExp): boolean {
  return NAMES.test(name) || (!!extra && extra.test(name));
}

const isSensitiveParam = (name: string, extra?: RegExp) => URL_NAMES.test(name) || isSensitive(name, extra);

// A long run of letters and digits together: a key somebody made, not a word, a number, a slug or an address.
const looksRandom = (value: string) => {
  const run = /[a-z\d+]{20,}/i.exec(value);
  return !!run && /\d/.test(run[0]) && /[a-z]/i.test(run[0]);
};

const KEEP = /^(undefined|null|true|false|NaN|\[masked\])$/i;

// The value after `name:` or `name=`: quoted (also with the escaped quotes of JSON inside JSON), else to the
// next separator, with the scheme of an Authorization header.
const VALUE =
  /^(?:\\"[\s\S]*?(?:\\"|$)|"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`[^`]*`?|(?:(?:Bearer|Basic|Digest|Token)\s+)?[^\s,;&}\])"']+)/i;

/**
 * Masks the secrets in a text: values of sensitive names (`password: x`, `"token":"x"`), Authorization
 * schemes, JSON Web Tokens, the login of a URL, and sensitive or random-looking values in its query and hash.
 */
export function maskText(text: string, extra?: RegExp): string {
  let out = text;
  // user:password@host
  if (out.indexOf("@") > 0) out = out.replace(/(\b[a-z][\w+.-]{0,20}:\/\/)[^\s/@?#]{1,512}@/gi, `$1${MASK}@`);
  if (out.indexOf("=") > 0) {
    out = out.replace(/([?&#;])([^=&#?\s"'<>;]{1,128})=([^&#\s"'<>\\]*)/g, (all, mark: string, name, value: string) => {
      if (!value || KEEP.test(value)) return all;
      return isSensitiveParam(decode(name as string), extra) || looksRandom(value) ? `${mark}${name}=${MASK}` : all;
    });
  }
  // Before the shapes below: a masked shape inside a named value would cut that value short.
  out = maskNamed(out, extra);
  out = out.replace(/\beyJ[\w-]{8,}(?:\.[\w-]*){0,4}/g, MASK);
  return out.replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/g, `$1 ${MASK}`);
}

// `name: value` and `name=value` anywhere. A loop, not one replace: after a harmless name the search goes on
// inside its value, where a secret may be nested.
function maskNamed(text: string, extra?: RegExp): string {
  const name = /([\w$-]{1,64})(\\?["'`]?\s{0,3}[:=]\s{0,3})/g;
  let out = "";
  let from = 0;
  let m: RegExpExecArray | null;
  while ((m = name.exec(text))) {
    // `TokenExpiredError: ...` is an error's name and its message.
    if (!isSensitive(m[1]!, extra) || /(error|exception)$/i.test(m[1]!)) continue;
    // "Unexpected token: x" is an error of a parser.
    if (/^token$/i.test(m[1]!) && /unexpected $/i.test(text.slice(Math.max(0, m.index - 11), m.index))) continue;
    const start = name.lastIndex;
    const rest = text.slice(start);
    const value = /cookie/i.test(m[1]!) ? /^[^\r\n"'}]+/.exec(rest) || VALUE.exec(rest) : VALUE.exec(rest);
    if (!value) continue;
    const bare = value[0].replace(/^\\?["'`]|\\?["'`]$/g, "");
    // An object or a list under a sensitive name: its own names are looked at next.
    if (!bare || KEEP.test(bare) || /^[[{]/.test(bare)) continue;
    const open = /^\\?["'`]/.exec(value[0]);
    const quote = open ? open[0] : "";
    out += text.slice(from, start) + quote + MASK + quote;
    from = name.lastIndex = start + value[0].length;
  }
  return out + text.slice(from);
}

function decode(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}
