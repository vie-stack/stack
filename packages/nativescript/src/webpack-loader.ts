// The webpack loader `withVieStack` (`@vie-stack/nativescript/webpack`) puts on .tsx and .jsx files:
// Solid JSX compiled by @solidjs/compiler, as the web build's Vite plugin does, then TypeScript's
// types stripped. Node only.
import { createRequire } from "node:module";
import { join } from "node:path";

/** Options of the loader. */
export interface JsxLoaderOptions {
  /** The module the compiled JSX imports its renderer from. Default `"@js-stack/renderer/solid"`. */
  moduleName?: string;
  /** Per file, in place of `moduleName`: the files of a page on another renderer, say. */
  moduleNames?: { test: string; moduleName: string }[];
  /** The compiler's output mode. Default `"universal"` (a custom renderer, as `@js-stack/renderer/solid`). */
  generate?: "universal" | "dom";
}

/** The part of webpack's loader context the loader reads. */
export interface LoaderContext {
  resourcePath: string;
  rootContext: string;
  sourceMap?: boolean;
  getOptions(): JsxLoaderOptions;
  async(): (error: Error | null, code?: string, map?: unknown) => void;
}

interface Compiler {
  transformAsync(
    code: string,
    options: { filename: string; moduleName: string; generate: string; sourceMap: boolean },
  ): Promise<{ code: string; map?: unknown }>;
}

interface TypeScript {
  transpileModule(
    code: string,
    options: { fileName: string; compilerOptions: Record<string, unknown> },
  ): { outputText: string };
  ScriptTarget: Record<string, number>;
  ModuleKind: Record<string, number>;
}

/** The module the JSX of `file` imports its renderer from. */
export function moduleNameFor(file: string, options: JsxLoaderOptions = {}): string {
  const path = file.replace(/\\/g, "/");
  for (const m of options.moduleNames || []) if (new RegExp(m.test).test(path)) return m.moduleName;
  return options.moduleName || "@js-stack/renderer/solid";
}

/** Loads a package from the app's project first, then from beside this package. */
function load<T>(name: string, root: string): T {
  try {
    return createRequire(join(root, "package.json"))(name) as T;
  } catch {
    return createRequire(import.meta.url)(name) as T;
  }
}

/** Compiles one file: the Solid JSX, then (for .tsx) the types stripped. */
export async function compileJsx(
  code: string,
  file: string,
  root: string,
  options: JsxLoaderOptions = {},
  sourceMap = false,
): Promise<{ code: string; map?: unknown }> {
  const compiler = load<Compiler>("@solidjs/compiler", root);
  const out = await compiler.transformAsync(code, {
    filename: file,
    moduleName: moduleNameFor(file, options),
    generate: options.generate || "universal",
    sourceMap: sourceMap && !file.endsWith(".tsx"),
  });
  if (!file.endsWith(".tsx")) return { code: out.code, map: out.map };
  const ts = load<TypeScript>("typescript", root);
  const js = ts.transpileModule(out.code, {
    fileName: file.replace(/\.tsx$/, ".ts"),
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ESNext,
      isolatedModules: true,
      verbatimModuleSyntax: false,
      useDefineForClassFields: false,
    },
  });
  return { code: js.outputText.replace(/\n\/\/# sourceMappingURL=.*$/, "") };
}

/** The loader. */
export default function vieStackJsxLoader(this: LoaderContext, source: string): void {
  const done = this.async();
  compileJsx(source, this.resourcePath, this.rootContext, this.getOptions() || {}, !!this.sourceMap).then(
    (r) => done(null, r.code, r.map),
    (error: Error) => done(error),
  );
}
