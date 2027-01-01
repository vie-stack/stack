import { posix } from "node:path";
import { parse } from "acorn";
import type { Link } from "../types";

/** What {@link findLinks} found in one file. */
export interface FoundLinks {
  links: Link[];
  /** Problems that make the release unsafe or broken (the build fails on them). */
  errors: string[];
  /** Things worth knowing that do not stop the build (computed `import()` specifiers). */
  warnings: string[];
}

/** How {@link findLinks} maps a specifier to a file of the release. */
export interface ResolveContext {
  /** Every path of the release. */
  paths: Set<string>;
  /** The mini app's absolute public path when it was built with one (`http://.../`): specifiers under it are files too. */
  publicPath?: string;
  /** The file is a plain script, not an ES module: the remote entry of a script release. */
  script?: boolean;
}

/** What `@js-stack/micro/vite` writes for `import.meta` in a plain script (its `src/node/classic.ts`). */
export const SCRIPT_META = "__jsStackMeta";

/** The names `@js-stack/micro/vite` writes in a remote of several plain scripts (its `src/node/split.ts`). */
const CHUNKS = "__jsStackChunks";
const CHUNK_CALLS = ["__jsStackRequire", "__jsStackImport"];
const CHUNK_START = "document.currentScript.__jsStackChunk(function(";

interface Node {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

/**
 * Finds where a JavaScript (ES module) or CSS file of a release points at other files: static
 * and dynamic imports, `new URL(x, import.meta.url)`, `import.meta`, CSS `url()`. JavaScript is
 * parsed (acorn), not scanned, so strings and comments that look like imports are left alone.
 * A plain script (`ctx.script`) has no `import.meta`: there it is `new URL(x, __jsStackMeta.url)`, as
 * `@js-stack/micro/vite` writes it, and any `import()` is an error (it would load unverified code).
 */
export function findLinks(path: string, text: string, ctx: ResolveContext): FoundLinks {
  if (/\.css$/i.test(path)) return cssLinks(path, text, ctx);
  const out: FoundLinks = { links: [], errors: [], warnings: [] };
  let ast: Node;
  try {
    ast = parse(text, {
      ecmaVersion: "latest",
      sourceType: ctx.script ? "script" : "module",
      allowHashBang: true,
    }) as unknown as Node;
  } catch (error) {
    out.errors.push(
      `${path}: not ${ctx.script ? "a plain script" : "an ES module"} the CLI can parse (${(error as Error).message})`,
    );
    return out;
  }
  const target = (spec: string, kind: string, at: number): string | undefined => {
    const t = resolve(path, spec, ctx);
    if (t.path) return t.path;
    out.errors.push(`${path}:${line(text, at)}: ${kind} of ${JSON.stringify(spec)}: ${t.error}`);
    return undefined;
  };
  const literal = (n: Node | undefined): string | undefined => {
    if (!n) return undefined;
    if (n.type === "Literal" && typeof n.value === "string") return n.value;
    if (n.type === "TemplateLiteral" && (n.expressions as Node[]).length === 0) {
      return ((n.quasis as { value: { cooked: string } }[])[0] || { value: { cooked: "" } }).value.cooked;
    }
    return undefined;
  };
  const isMetaUrl = (n: Node | undefined) =>
    !!n &&
    n.type === "MemberExpression" &&
    ((n.object as Node).type === "MetaProperty" ||
      (!!ctx.script && (n.object as { name?: string }).name === SCRIPT_META)) &&
    !n.computed &&
    (n.property as { name?: string }).name === "url";

  const visit = (n: Node): void => {
    switch (n.type) {
      case "ImportDeclaration":
      case "ExportNamedDeclaration":
      case "ExportAllDeclaration": {
        const source = n.source as Node | null;
        if (source) {
          const t = target(literal(source) as string, "import", source.start);
          if (t) out.links.push(["s", source.start, source.end, t]);
        }
        if (n.declaration) visit(n.declaration as Node);
        return;
      }
      case "ImportExpression": {
        const source = n.source as Node;
        if (ctx.script) {
          out.errors.push(`${path}:${line(text, n.start)}: import() in a plain script: build it into the script`);
          return;
        }
        const spec = literal(source);
        if (spec === undefined) {
          out.warnings.push(
            `${path}:${line(text, n.start)}: import() with a computed specifier is left as it is ` +
              `(it cannot reach a file of the release: those are only reachable through rewritten imports)`,
          );
          visit(source);
          return;
        }
        const t = target(spec, "import()", source.start);
        if (t) out.links.push(["d", source.start, source.end, t]);
        return;
      }
      case "NewExpression": {
        const args = n.arguments as Node[];
        if ((n.callee as { name?: string }).name === "URL" && args.length === 2 && isMetaUrl(args[1])) {
          const inner = findIn(args[0]);
          if (inner.length === 0) {
            out.links.push(["u", n.start, n.end, "", args[0].start, args[0].end]);
            return;
          }
        }
        break;
      }
      case "MetaProperty":
        if ((n.meta as { name: string }).name === "import") out.links.push(["m", n.start, n.end]);
        return;
    }
    for (const key of Object.keys(n)) {
      const v = n[key];
      if (Array.isArray(v)) {
        for (const c of v) if (c && typeof c.type === "string") visit(c);
      } else if (v && typeof v === "object" && typeof (v as Node).type === "string") visit(v as Node);
    }
  };
  // Whether a subtree holds anything that would be a link (then `new URL` is not rewritten as one).
  const findIn = (n: Node): Node[] => {
    const hits: Node[] = [];
    const walk = (x: Node) => {
      if (x.type === "MetaProperty" || x.type === "ImportExpression") hits.push(x);
      for (const key of Object.keys(x)) {
        const v = x[key];
        if (Array.isArray(v)) {
          for (const c of v) if (c && typeof c.type === "string") walk(c);
        } else if (v && typeof v === "object" && typeof (v as Node).type === "string") walk(v as Node);
      }
    };
    walk(n);
    return hits;
  };
  visit(ast);
  out.links.sort((a, b) => a[1] - b[1]);
  return out;
}

/**
 * Checks a remote of several plain scripts (`code`: the text of each, by path): the list of chunks in the remote
 * entry has every script of the release and no other, each one does nothing until the loader gives it its code
 * a place, and names only chunks of the list. Gives what is wrong.
 */
export function chunkErrors(entry: string, code: Record<string, string>): string[] {
  const errors: string[] = [];
  let list: Record<string, string[]> | undefined;
  const each = (n: Node, visit: (n: Node) => void) => {
    visit(n);
    for (const key of Object.keys(n)) {
      const v = n[key];
      for (const c of Array.isArray(v) ? v : [v])
        if (c && typeof c === "object" && typeof (c as Node).type === "string") each(c as Node, visit);
    }
  };
  const trees: Record<string, Node> = {};
  for (const path of Object.keys(code)) {
    try {
      trees[path] = parse(code[path], { ecmaVersion: "latest", sourceType: "script" }) as unknown as Node;
    } catch {
      // `findLinks` says so.
      return errors;
    }
  }
  each(trees[entry], (n) => {
    if (list || n.type !== "VariableDeclarator" || (n.id as { name?: string }).name !== CHUNKS || !n.init) return;
    try {
      list = JSON.parse(code[entry].slice((n.init as Node).start, (n.init as Node).end));
    } catch {}
  });
  const others = Object.keys(code).filter((path) => path !== entry);
  if (!list) {
    for (const path of others)
      errors.push(
        `${path}: "${entry}" is one plain script and would load this one by URL, unverified. Build every chunk into ` +
          `it (preset "webos4" of @js-stack/micro/vite does), or build with its split option`,
      );
    return errors;
  }
  const has = (name: unknown): name is string => Object.prototype.hasOwnProperty.call(list, String(name));
  const byPath: Record<string, string> = {};
  for (const name of Object.keys(list)) {
    const [path, ...imports] = list[name];
    byPath[path || entry] = name;
    if (path && !code[path])
      errors.push(`${entry}: its chunk "${name}" is "${path}", which is not a file of the release`);
    for (const i of imports)
      if (!has(i)) errors.push(`${entry}: its chunk "${name}" imports "${i}", which it does not have`);
  }
  for (const path of Object.keys(code)) {
    const name = byPath[path];
    if (name === undefined) {
      errors.push(`${path}: "${entry}" has no such chunk`);
      continue;
    }
    if (path !== entry) {
      const { body } = trees[path] as unknown as { body: Node[] };
      const only = body.length === 1 && body[0].type === "ExpressionStatement" && (body[0].expression as Node);
      if (!only || only.type !== "CallExpression" || !code[path].startsWith(CHUNK_START))
        errors.push(`${path}: it is not a chunk as the split option of @js-stack/micro/vite writes it`);
    }
    each(trees[path], (n) => {
      if (n.type !== "CallExpression") return;
      const at = CHUNK_CALLS.indexOf((n.callee as { name?: string }).name || "");
      const arg = (n.arguments as Node[])[0];
      const target =
        at < 0 || !arg
          ? undefined
          : arg.type === "Literal"
            ? arg.value
            : arg.type === "TemplateLiteral" && !(arg.expressions as Node[]).length
              ? (arg.quasis as { value: { cooked: string } }[])[0].value.cooked
              : undefined;
      if (typeof target !== "string") return;
      if (!has(target))
        errors.push(
          `${path}:${line(code[path], n.start)}: import of ${JSON.stringify(target)}, which is no chunk of the release`,
        );
      else if (at === 0 && list![name].indexOf(target, 1) < 0)
        errors.push(`${path}:${line(code[path], n.start)}: "${entry}" does not load "${target}" before it`);
    });
  }
  return errors;
}

const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]*))\s*\)/g;

function cssLinks(path: string, text: string, ctx: ResolveContext): FoundLinks {
  const out: FoundLinks = { links: [], errors: [], warnings: [] };
  CSS_URL.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CSS_URL.exec(text))) {
    const spec = m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3];
    if (!spec || /^(data:|blob:|#)/i.test(spec)) continue;
    if (/^[a-z][a-z0-9+.-]*:/i.test(spec) && !(ctx.publicPath && spec.indexOf(ctx.publicPath) === 0)) continue;
    // In CSS a plain name is relative to the file (no bare specifiers).
    const rel = /^(\.{1,2}\/|\/|[a-z][a-z0-9+.-]*:)/i.test(spec) ? spec : "./" + spec;
    const t = resolve(path, rel, ctx);
    if (t.path) out.links.push(["c", m.index, m.index + m[0].length, t.path]);
    else out.errors.push(`${path}:${line(text, m.index)}: url(${spec}): ${t.error}`);
  }
  return out;
}

/** Maps a specifier written in `from` to a path of the release. */
export function resolve(from: string, spec: string, ctx: ResolveContext): { path?: string; error?: string } {
  let rel: string | undefined;
  if (ctx.publicPath && spec.indexOf(ctx.publicPath) === 0) rel = spec.slice(ctx.publicPath.length);
  else if (/^\.{1,2}\//.test(spec)) rel = posix.join(posix.dirname(from), spec);
  else if (spec.charAt(0) === "/") rel = spec.slice(1);
  else if (/^[a-z][a-z0-9+.-]*:/i.test(spec)) {
    return { error: "an absolute URL outside the release: its code would not be verified" };
  } else return { error: "a bare specifier: the release must be fully bundled" };
  const clean = posix.normalize(rel.split(/[?#]/)[0]);
  if (clean.indexOf("../") === 0 || clean === "..") return { error: "a path outside the release folder" };
  if (!ctx.paths.has(clean)) return { error: `"${clean}" is not a file of the release` };
  return { path: clean };
}

function line(text: string, at: number) {
  let n = 1;
  for (let i = 0; i < at && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}
