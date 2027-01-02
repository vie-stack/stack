// The classic output in several files (`microFederation({ preset: "webos4", split: true })`): the chunks Vite
// wrote for a mini app become plain scripts, one for each, and `remoteEntry.js` a small one that loads them.
//
// Nothing of it is in the host: each remote entry carries its loader. A chunk does nothing until the loader's
// script tag runs it, and gives it its code: no eval, and no global but the container.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { posix, resolve } from "node:path";
import { build, parseAst } from "vite";
import {
  ADDRESS,
  addressEdits,
  dropWarmup,
  edited,
  scriptHead,
  scriptTail,
  slashes,
  text,
  walk,
  type Edit,
  type Node,
} from "./classic";

/** Options of {@link MicroFederationOptions}'s `split`. */
export interface SplitOptions {
  /**
   * More packages to keep in the libraries' files, apart from the mini app's code: a part of their files' path
   * (`"/src/vendor/"`), or a pattern. Those in `node_modules` are always there.
   */
  libraries?: (string | RegExp)[];
}

/** The names of the libraries' chunks. */
const LIBS = "libs";
const LAZY_LIBS = "libs-lazy";
/** More scripts than this are worth a warning. */
const MANY = 20;
const REQUIRE = "__jsStackRequire";
const IMPORT = "__jsStackImport";
/** The list of chunks in the remote entry: `{ name: [file, ...the names of its static imports] }`. */
const CHUNKS = "__jsStackChunks";

/** What a plugin's `buildEnd` is given of the module graph. */
interface Graph {
  getModuleIds(): Iterable<string>;
  getModuleInfo(
    id: string,
  ): { isEntry: boolean; importedIds: readonly string[]; dynamicallyImportedIds: readonly string[] } | null;
}

/**
 * The group of the libraries, for Vite's `codeSplitting.groups`: what is in `node_modules` or named by
 * `libraries`, in one file for what the start needs and one for what only lazy parts do. Not what only a shared
 * package's fallback uses (Solid, when the host has it): it is in files of its own, which are not run then. It is
 * the last group, so one of the app's own goes first. `read` is given the module graph before the group is used.
 */
export function librariesGroup(options: SplitOptions, root: string) {
  const patterns = options.libraries || [];
  // The app itself may be under a `node_modules`.
  const own = slashes(realpathSync(root)) + "/";
  const inNodeModules = (id: string) => {
    const path = slashes(id);
    return (
      !/^\0?virtual:/.test(id) && /\/node_modules\//.test(path.startsWith(own) ? path.slice(own.length - 1) : path)
    );
  };
  const isLibrary = (id: string) =>
    inNodeModules(id) || patterns.some((p) => (typeof p === "string" ? slashes(id).includes(p) : p.test(slashes(id))));
  let start = new Set<string>();
  let all = new Set<string>();
  return {
    read(graph: Graph) {
      /** What `from` leads to, but for the shared packages' fallbacks. */
      const reach = (from: Iterable<string>, lazy: boolean) => {
        const found = new Set(from);
        for (const id of found) {
          const info = graph.getModuleInfo(id);
          for (const next of info ? info.importedIds.concat(lazy ? info.dynamicallyImportedIds : []) : [])
            if (!next.includes("__prebuild__")) found.add(next);
        }
        return found;
      };
      // Not the mini app's own page, which is in no release.
      const entries = Array.from(graph.getModuleIds()).filter(
        (id) => !id.endsWith(".html") && graph.getModuleInfo(id)?.isEntry,
      );
      start = reach(entries, false);
      all = reach(start, true);
    },
    group: {
      name: (id: string) => (!isLibrary(id) || !all.has(id) ? null : start.has(id) ? LIBS : LAZY_LIBS),
    },
  };
}

/** Options of {@link splitRemote}. */
export interface SplitRemoteOptions {
  /** The build's output folder, with the ES chunks Vite wrote. */
  dir: string;
  /** The syntax Vite lowered to: the minifier must write no newer one. */
  target: string | string[] | false;
  /** Vite's `build.minify`. */
  minify: boolean | "oxc" | "terser" | "esbuild";
  /** The JavaScript chunks the build wrote, relative to `dir`. */
  chunks: string[];
  /** The remote entry's file name, and the global it sets. */
  remote: { file: string; global: string };
}

/** The file `path` with the hash of what is in it. */
export const hashed = (path: string, code: string) =>
  `${path}-${createHash("sha256").update(code).digest("base64url").slice(0, 8)}.js`;

/** A chunk's name. Of a module of the federation plugin, without what the folder and the build give it. */
const nameOf = (file: string) =>
  posix
    .basename(file)
    .replace(/\.js$/, "")
    .replace(/_*mfe_internal__.*?__mf_owner__\d+/, "")
    .replace(/^_virtual_mf[-_]*(?=\w)/, "")
    .replace(/_+$/, "") || "chunk";

/** The value of `n` as the path of a chunk, when it is one written in the file `from`. */
function chunkAt(n: Node | undefined, from: string, chunks: string[]): string | undefined {
  const spec = n && text(n);
  if (spec === undefined || !/^\.{1,2}\//.test(spec)) return undefined;
  const path = posix.join(posix.dirname(from), spec);
  return chunks.indexOf(path) >= 0 ? path : undefined;
}

/** The static imports and the `import()`s of an ES chunk: the paths of the chunks they lead to. */
function importsOf(code: string, from: string, chunks: string[]) {
  const fixed: string[] = [];
  const lazy: string[] = [];
  walk(parseAst(code) as unknown as Node, (n) => {
    const at =
      n.type === "ImportExpression" ? lazy : /^(Import|Export\w*)Declaration$/.test(n.type) ? fixed : undefined;
    const path = at && chunkAt((n.source as Node | null) || undefined, from, chunks);
    if (path && at.indexOf(path) < 0) at.push(path);
  });
  return { fixed, lazy };
}

/**
 * Replaces what a plain script cannot hold in the ES chunk `from`: `import()` asks the loader by the chunk's
 * name (any other address is refused there), `import.meta` gives addresses from the script's own, and a list of
 * chunks to preload is empty. The federation plugin's loop of preload links is removed.
 */
export function toSplit(code: string, from: string, chunks: string[], name: (file: string) => string): string {
  const edits: Edit[] = [];
  const visit = (n: Node): boolean | void => {
    if (dropWarmup(n, edits)) return true;
    if (addressEdits(n, from, edits, visit)) return true;
    if (n.type === "ImportExpression") {
      const source = n.source as Node;
      const path = chunkAt(source, from, chunks);
      edits.push([n.start, n.start + "import".length, IMPORT]);
      if (path) edits.push([source.start, source.end, JSON.stringify(name(path))]);
      return !!path;
    }
    if (n.type === "ArrayExpression") {
      const items = n.elements as (Node | null)[];
      if (items.length && items.every((i) => i && chunkAt(i, from, chunks))) {
        edits.push([n.start, n.end, "[]"]);
        return true;
      }
    }
  };
  walk(parseAst(code) as unknown as Node, visit);
  return edited(code, edits);
}

/**
 * Turns the ES chunks the remote entry leads to into plain scripts. Gives the files to write, by path.
 *
 * A chunk names the others by a name with no hash, and only the remote entry knows which file has which name.
 * So a file changes only when its own code does, and its name has the hash of what is in it: an update of the
 * app's code leaves the files of its libraries as they are.
 */
export async function splitRemote(options: SplitRemoteOptions): Promise<Record<string, string>> {
  const { remote, chunks } = options;
  // Modules are named by their real path.
  const root = realpathSync(options.dir);
  const source: Record<string, string> = {};
  const fixed: Record<string, string[]> = {};
  const wanted = [remote.file];
  for (const file of wanted) {
    if (!existsSync(resolve(root, file))) throw new Error(`${file} is not in ${options.dir}.`);
    source[file] = readFileSync(resolve(root, file), "utf8");
    const found = importsOf(source[file], file, chunks);
    fixed[file] = found.fixed;
    for (const next of found.fixed.concat(found.lazy)) if (wanted.indexOf(next) < 0) wanted.push(next);
  }
  const names: Record<string, string> = {};
  for (const file of wanted.slice().sort()) {
    const base = nameOf(file);
    let name = base;
    for (let i = 2; Object.values(names).indexOf(name) >= 0; i++) name = base + i;
    names[file] = name;
  }
  const name = (file: string) => names[file];

  const result = await build({
    configFile: false,
    envDir: false,
    publicDir: false,
    root,
    logLevel: "warn",
    plugins: [
      {
        name: "js-stack-micro:split",
        enforce: "pre",
        transform(code, id) {
          const file = slashes(id.split("?")[0]).slice(slashes(root).length + 1);
          if (names[file]) return { code: toSplit(code, file, chunks, name), map: null };
        },
      },
    ],
    build: {
      write: false,
      target: options.target || undefined,
      minify: options.minify,
      modulePreload: false,
      rolldownOptions: {
        input: wanted.map((file) => resolve(root, file)),
        treeshake: false,
        // No comment with the build folder's path: the same code must give the same file on any computer.
        experimental: { attachDebugInfo: "none" },
        preserveEntrySignatures: "allow-extension",
        // One script for each chunk, as they were.
        output: {
          format: "cjs",
          exports: "named",
          preserveModules: true,
          preserveModulesRoot: root,
          entryFileNames: "[name].js",
          chunkFileNames: "[name].js",
          minifyInternalExports: false,
        },
      },
    },
  });
  type Output = { output: { type: string; fileName: string; code?: string }[] };
  const { output } = (Array.isArray(result) ? result[0] : result) as Output;
  const out: Record<string, string> = {};
  const list: Record<string, string[]> = {};
  let main = "";
  for (const chunk of output) {
    if (chunk.type !== "chunk") continue;
    const file = chunk.fileName;
    if (!names[file]) throw new Error(`The chunk ${file} was not expected in the split build.`);
    const edits: Edit[] = [];
    walk(parseAst(chunk.code!) as unknown as Node, (n) => {
      if (n.type !== "CallExpression" || (n.callee as { name?: string }).name !== "require") return;
      const path = chunkAt((n.arguments as Node[])[0], file, chunks);
      if (path) edits.push([n.start, n.end, `${REQUIRE}(${JSON.stringify(name(path))})`]);
    });
    const body = `function(${REQUIRE},exports,${ADDRESS},${IMPORT}){"use strict";\n${edited(chunk.code!, edits).trim()}\n}`;
    const imports = fixed[file].map(name);
    if (file === remote.file) {
      main = body;
      list[name(file)] = ["", ...imports];
      continue;
    }
    const code = `document.currentScript.__jsStackChunk(${body});\n`;
    const target = hashed(posix.join(posix.dirname(file), name(file)), code);
    out[target] = code;
    list[name(file)] = [target, ...imports];
  }
  const sorted: Record<string, string[]> = {};
  for (const key of Object.keys(list).sort()) sorted[key] = list[key];
  const app = JSON.stringify(remote.global);
  const count = Object.keys(sorted).length;
  if (count > MANY)
    console.warn(
      `[js-stack] "${remote.global}" is ${count} scripts: an old TV reads each one at a start. Aim for ${MANY} or fewer, ` +
        `with groups in build.rolldownOptions.output.codeSplitting.`,
    );
  out[remote.file] = [
    `self[${app}]=`,
    scriptHead(remote.file),
    `var ${CHUNKS}=${JSON.stringify(sorted)};\n`,
    // Outside the loader, whose names it must not see.
    `var __jsStackMain=${main};\n`,
    loader(app, JSON.stringify(name(remote.file))),
    scriptTail(),
  ].join("");
  return out;
}

/**
 * The loader in the remote entry, ES5. `load` gets one script, once; one that did not come, or threw, is asked
 * for again by the next `import()`. A chunk runs when all it imports, and what that imports, is there.
 */
const loader = (app: string, entry: string) => `return(function(){
var code={},loads={},made={},has=function(o,k){return Object.prototype.hasOwnProperty.call(o,k)};
function load(name){return loads[name]||(loads[name]=new Promise(function(resolve,reject){
var s=document.createElement("script");
s.async=false;
s.__jsStackChunk=function(f){code[name]=f};
s.onload=s.onerror=function(){
if(s.parentNode)s.parentNode.removeChild(s);
if(code[name])return resolve();
delete loads[name];
reject(new Error("Mini app "+${JSON.stringify(app)}+": its file "+${CHUNKS}[name][0]+" did not load or run."))};
s.src=${ADDRESS}("",${CHUNKS}[name][0]);
(document.head||document.documentElement).appendChild(s)}))}
function run(name){
if(made[name])return made[name];
var exports=made[name]={};
try{code[name](run,exports,${ADDRESS},${IMPORT})}catch(e){delete made[name];throw e}
return exports}
function ${IMPORT}(name){
if(!has(${CHUNKS},name))return Promise.reject(new TypeError("This build has no import(): "+name));
var all=[name];
for(var i=0;i<all.length;i++)${CHUNKS}[all[i]].slice(1).forEach(function(n){if(all.indexOf(n)<0)all.push(n)});
return Promise.all(all.map(load)).then(function(){return run(name)})}
code[${entry}]=__jsStackMain;
loads[${entry}]=Promise.resolve();
function call(name){return function(){var a=arguments;return ${IMPORT}(${entry}).then(function(m){return m[name].apply(m,a)})}}
return{init:call("init"),get:call("get")}})()
`;
