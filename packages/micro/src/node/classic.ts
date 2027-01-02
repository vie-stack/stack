// The classic output of the build preset (`microFederation({ classic: true })`, on with
// `preset: "webos4"`), for engines without ES modules and `import()` (Chrome 53). The federation
// plugin and Vite build ES modules in chunks; once they are written, this bundles them again into
// one plain script: one for the remote entry, one for each page.
import { existsSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, posix, relative, resolve, sep } from "node:path";
import { build, parseAst } from "vite";
import { hashed, splitRemote } from "./split";

/**
 * What stands for `import.meta` in a classic script: a parameter of the function around it. Its `url` is the
 * script's own address, and its `file`, when the script tag has one (`__jsStackFile`, set by
 * `@js-stack/hot-update/script`), gives the address of a file of the build. So the script's text needs no change
 * to run from another place than its files.
 */
export const SCRIPT_META = "__jsStackMeta";
export const ADDRESS = "__jsStackAddress";
const IMPORT = "__jsStackImport";
const NO_IMPORT = "__jsStackNoImport";

/** Options of {@link writeClassic}. */
export interface ClassicOptions {
  /** The build's output folder. */
  dir: string;
  /** The syntax to lower to (`chrome53`). */
  target: string | string[] | false;
  /** Vite's `build.minify`. */
  minify: boolean | "oxc" | "terser" | "esbuild";
  /** The JavaScript chunks the build wrote, relative to `dir`: they are deleted once bundled. */
  chunks: string[];
  /** The pages the build wrote, relative to `dir`. */
  pages: string[];
  /** The remote entry's file name, and the global it sets. Not set for an app that exposes nothing. */
  remote?: { file: string; global: string };
  /** The names of the federation manifests. */
  manifests: string[];
  /** Keep the chunks of the remote entry as scripts of their own (`./split`). */
  split?: boolean;
}

/** A node of the parsed code. */
export interface Node {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

export const slashes = (path: string) => path.split(sep).join("/");

/** Visits every node; one for which `visit` gives `true` is not entered. */
export function walk(node: Node, visit: (n: Node) => boolean | void): void {
  if (visit(node)) return;
  for (const key of Object.keys(node)) {
    const v = node[key];
    for (const c of Array.isArray(v) ? v : [v])
      if (c && typeof c === "object" && typeof (c as Node).type === "string") walk(c as Node, visit);
  }
}

const isMeta = (n: Node | undefined) =>
  !!n && n.type === "MetaProperty" && (n.meta as { name: string }).name === "import";

/** The text of a string literal, also of a template with nothing in it (minifiers write both). */
export function text(n: Node): string | undefined {
  if (n.type === "Literal" && typeof n.value === "string") return n.value;
  const quasis = n.type === "TemplateLiteral" && (n.quasis as unknown as { value: { cooked: string } }[]);
  return quasis && quasis.length === 1 ? quasis[0].value.cooked : undefined;
}

/** A replacement in a text. */
export type Edit = [start: number, end: number, by: string];

export function edited(code: string, edits: Edit[]): string {
  let out = code;
  for (const [start, end, by] of edits.sort((a, b) => b[0] - a[0])) out = out.slice(0, start) + by + out.slice(end);
  return out;
}

/**
 * Adds what replaces `import.meta`, and `new URL(x, import.meta.url)`, in the module `from`, when `n` is one: an
 * address asked for by the file's path in the output folder. `true`: `n` is done.
 */
export function addressEdits(n: Node, from: string, edits: Edit[], visit: (n: Node) => boolean | void): boolean {
  const address = `${ADDRESS}(${JSON.stringify(from)},`;
  if (isMeta(n)) {
    edits.push([n.start, n.end, `{url:${address}${JSON.stringify(posix.basename(from))})}`]);
    return true;
  }
  if (n.type !== "NewExpression" || (n.callee as { name?: string }).name !== "URL") return false;
  const [arg, base] = n.arguments as Node[];
  if (!base || base.type !== "MemberExpression" || !isMeta(base.object as Node)) return false;
  edits.push([n.start, arg.start, `new URL(${address}`]);
  edits.push([arg.end, n.end, "))"]);
  walk(arg, visit);
  return true;
}

const LOOP = /^(For|ForOf|ForIn|While|DoWhile)Statement$/;

/**
 * Removes `n` when it is the loop the federation plugin ends a remote entry with (`appendInitWarmup`): it adds a
 * `<link rel="modulepreload">` for each chunk, at `new URL(file, import.meta.url)`. Plain scripts are no modules, and
 * the files it names are gone or have another name. It is known by what it does, so a minified or lowered one is
 * found too. `true`: `n` is done.
 */
export function dropWarmup(n: Node, edits: Edit[]): boolean {
  if (!LOOP.test(n.type)) return false;
  let preloads = false;
  let ownAddress = false;
  walk(n.body as Node, (c) => {
    // What is in a loop or a function of its own is not this loop's.
    if (LOOP.test(c.type) || /Function/.test(c.type)) return true;
    if (isMeta(c)) ownAddress = true;
    if (c.type !== "AssignmentExpression" || text(c.right as Node) !== "modulepreload") return;
    const { type, property } = c.left as Node & { property: Node & { name?: string } };
    if (type === "MemberExpression" && (property.name === "rel" || text(property) === "rel")) preloads = true;
  });
  if (!preloads || !ownAddress) return false;
  edits.push([n.start, n.end, ";"]);
  return true;
}

/**
 * Replaces what a classic script cannot hold in the module `from` (its path in the output folder):
 *
 * - `import.meta`: its addresses stay relative to `from`.
 * - `import()` of a computed name: it finds the chunks (`chunks`, paths in the output folder) the
 *   module names in a string (the federation plugin's bootstrap does so), and rejects for the rest.
 * - A list of chunks to preload: they are no files any more, so it is empty.
 * - The federation plugin's loop of preload links: it is removed (`dropWarmup`).
 */
export function toClassic(code: string, from: string, chunks: string[] = []): string {
  if (!/\bimport\b/.test(code)) return code;
  const edits: Edit[] = [];
  const has = (path: string) => chunks.indexOf(path) >= 0;
  const named: Record<string, true> = {};
  const computed: number[] = [];
  const visit = (n: Node): boolean | void => {
    if (dropWarmup(n, edits)) return true;
    if (addressEdits(n, from, edits, visit)) return true;
    const value = text(n);
    if (value !== undefined && /^\.{1,2}\//.test(value) && has(posix.join(posix.dirname(from), value)))
      named[value] = true;
    if (n.type === "ImportExpression") {
      const spec = text(n.source as Node);
      if (spec === undefined || !/^\.{0,2}\//.test(spec)) computed.push(n.start);
    } else if (n.type === "ArrayExpression") {
      const items = (n.elements as (Node | null)[]).map((e) => (e ? text(e) : undefined));
      if (items.length && items.every((i) => i !== undefined && has(posix.join(posix.dirname(from), i)))) {
        edits.push([n.start, n.end, "[]"]);
        return true;
      }
    }
  };
  walk(parseAst(code) as unknown as Node, visit);
  const table = Object.keys(named).map((name) => `${JSON.stringify(name)}:()=>import(${JSON.stringify(name)})`);
  for (const start of computed)
    edits.push([start, start + "import".length, table.length ? `${IMPORT}({${table.join(",")}})` : NO_IMPORT]);
  return edited(code, edits);
}

/** Bundles ES modules of the output folder into one classic script, to be written as `file`. */
async function bundle(options: ClassicOptions, entries: string[], file: string, global?: string): Promise<string> {
  const entry = "\0js-stack-classic";
  // Modules are named by their real path.
  const root = realpathSync(options.dir);
  const path = (name: string) => JSON.stringify(slashes(resolve(root, name)));
  const result = await build({
    configFile: false,
    envDir: false,
    publicDir: false,
    root,
    logLevel: "warn",
    plugins: [
      {
        name: "js-stack-micro:classic",
        enforce: "pre",
        resolveId: (id) => (id === entry ? id : undefined),
        load: (id) =>
          id === entry
            ? global
              ? `export * from ${path(entries[0])};`
              : entries.map((e) => `import ${path(e)};`).join("\n")
            : undefined,
        transform(code, id) {
          if (id === entry) return;
          return { code: toClassic(code, slashes(relative(root, id.split("?")[0])), options.chunks), map: null };
        },
      },
    ],
    build: {
      write: false,
      target: options.target || undefined,
      minify: options.minify,
      modulePreload: false,
      rolldownOptions: {
        input: entry,
        // An app build drops the exports of its entries.
        preserveEntrySignatures: "strict",
        output: { format: "iife", name: "container", exports: "named", codeSplitting: false },
      },
    },
  });
  const output = (Array.isArray(result) ? result : [result as { output: { type: string; code?: string }[] }])[0].output;
  const code = (output.find((o) => o.type === "chunk") as { code: string }).code.trim();
  return [
    global ? `self[${JSON.stringify(global)}]=` : "",
    scriptHead(file),
    `function ${NO_IMPORT}(id){return Promise.reject(new TypeError("This build has no import(): "+id))}`,
    `function ${IMPORT}(files){return function(id){return files[id]?files[id]():${NO_IMPORT}(id)}}`,
    `\n${code}\n`,
    global ? "return container" : "",
    scriptTail(),
  ].join("");
}

/** What a script of the build, written as `file`, starts with: it finds the address of the other files. */
export function scriptHead(file: string): string {
  const up = "../".repeat(file.split("/").length - 1) || "./";
  return [
    `(function(${SCRIPT_META}){`,
    `function ${ADDRESS}(from,to){var u=new URL(to,"http://js-stack.invalid/"+from),p=u.href.slice(24),m=${SCRIPT_META};`,
    `return u.host!=="js-stack.invalid"?u.href:m.file?m.file(p):new URL(${JSON.stringify(up)}+p,m.url).href}`,
  ].join("");
}

/** What it ends with. The script's own address is known only while it runs, so it is read here, once. */
export function scriptTail(): string {
  return `})((function(s){return{url:s&&s.src||location.href,file:s&&s.__jsStackFile}})(document.currentScript));\n`;
}

/** Bundles the written build into classic scripts (see the top of this file). Gives the files it wrote. */
export async function writeClassic(options: ClassicOptions): Promise<Record<string, string>> {
  const { dir, remote } = options;
  const out: Record<string, string> = {};
  if (remote && options.split) Object.assign(out, await splitRemote({ ...options, remote }));
  else if (remote) out[remote.file] = await bundle(options, [remote.file], remote.file, remote.global);
  for (const page of options.pages) {
    const at = posix.dirname(page);
    let html = readFileSync(join(dir, page), "utf8");
    const entries: string[] = [];
    html = html.replace(/<script\b[^>]*\btype="module"[^>]*>\s*<\/script>\s*/g, (tag) => {
      const src = /\bsrc="([^"?#]+)/.exec(tag);
      const file = src && options.chunks.concat(moduleAssets(dir)).find((c) => sameFile(src[1], c, at));
      if (!file) throw new Error(`${page}: ${tag.trim()} names no script of the build, so it cannot be made classic.`);
      entries.push(file);
      return "";
    });
    html = html
      .replace(/<link\b[^>]*\brel="modulepreload"[^>]*>\s*/g, "")
      // A file: page has no origin to ask with, so a style sheet with this attribute does not load there.
      .replace(/(<link\b[^>]*?)\s+crossorigin(="[^"]*")?/g, "$1");
    if (entries.length) {
      const file = entries[entries.length - 1];
      const code = await bundle(options, entries, remote ? page : file);
      // A mini app's own page holds its script: the release of a mini app is its remote entry alone.
      const tag = remote
        ? `<script>${code.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--")}</script>`
        : `<script src="${posix.relative(at, file) || file}"></script>`;
      if (!remote) out[file] = code;
      html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, () => `${tag}\n</body>`) : html + tag;
    }
    out[page] = html;
  }
  for (const file of moduleAssets(dir).concat(options.chunks, remote ? [] : options.manifests)) {
    rmSync(join(dir, file), { force: true });
    rmSync(join(dir, file + ".map"), { force: true });
  }
  for (const file of Object.keys(out)) writeFileSync(join(dir, file), out[file]);
  if (!remote) return out;
  for (const name of options.manifests) {
    const file = join(dir, name);
    if (!existsSync(file)) continue;
    const json = JSON.parse(readFileSync(file, "utf8"));
    json.metaData.remoteEntry.type = "global";
    json.metaData.globalName = remote.global;
    // The chunks these lists name are in the remote entry now, or loaded by it alone.
    for (const part of [...(json.shared || []), ...(json.exposes || [])])
      if (part.assets && part.assets.js) part.assets.js = { async: [], sync: [] };
    writeFileSync(file, JSON.stringify(json));
  }
  return out;
}

/**
 * Puts what stands around the one statement of a script the build wrote inside of it: a plugin that lowers the
 * written files (Babel, for the syntax an old engine is slow with) adds its helpers there. They would be globals,
 * and run before the loader gives a chunk its place. The script's own function stays a function in the new one,
 * so that a helper's short name does not meet one of its own.
 */
export function enclose(code: string): string {
  const { body } = parseAst(code, { sourceType: "script" }) as unknown as { body: Node[] };
  if (body.length < 2) return code;
  for (const n of body) {
    const e = n.type === "ExpressionStatement" && (n.expression as Node);
    if (!e) continue;
    const around = `${code.slice(0, n.start)}\n${code.slice(n.end)}`.trim();
    const part = (p: unknown) => code.slice((p as Node).start, (p as Node).end);
    if (e.type === "CallExpression" && part(e.callee) === "document.currentScript.__jsStackChunk")
      return `${part(e.callee)}(function(){${around}\nreturn(${part((e.arguments as Node[])[0])}).apply(this,arguments)});\n`;
    if (e.type === "AssignmentExpression" && /^self[.[]/.test(part(e.left)))
      return `${part(e.left)}=(function(){${around}\nreturn ${part(e.right)}})();\n`;
  }
  return code;
}

/**
 * Looks at the scripts `writeClassic` wrote (`written`) once every plugin is done: one that another plugin
 * changed is enclosed again, and a chunk's file is named by the hash of what is in it now.
 */
export function settleClassic(dir: string, written: Record<string, string>, entry: string): void {
  const read = (file: string) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8") : undefined);
  const renamed: [string, string][] = [];
  for (const file of Object.keys(written)) {
    const code = file.endsWith(".js") && file !== entry ? read(file) : undefined;
    if (code === undefined || code === written[file]) continue;
    const own = enclose(code);
    const name = hashed(file.slice(0, -"-12345678.js".length), own);
    rmSync(join(dir, file));
    writeFileSync(join(dir, name), own);
    renamed.push([file, name]);
  }
  const before = read(entry);
  if (before === undefined || !written[entry]) return;
  let code = before === written[entry] ? before : enclose(before);
  for (const [from, to] of renamed) code = code.split(from).join(to);
  if (code !== before) writeFileSync(join(dir, entry), code);
}

/** The scripts the federation plugin writes as plain assets (the host's bootstrap). */
function moduleAssets(dir: string): string[] {
  const assets = join(dir, "assets");
  if (!existsSync(assets) || !statSync(assets).isDirectory()) return [];
  return readdirSync(assets)
    .filter((f) => /^mf-entry-bootstrap.*\.js$/.test(f))
    .map((f) => "assets/" + f);
}

/** Whether a page's `src` (under any `base`) is the file `file` of the build. */
function sameFile(src: string, file: string, at: string): boolean {
  return posix.normalize(posix.join(at, src)) === file || src === file || src.endsWith("/" + file);
}
