// The build plugin of `@js-stack/renderer/dom`'s fixed CSS, for rolldown (the package's build) and for an app's
// Vite that runs the renderer from source (it is a rolldown plugin, which Vite 8 takes as it is).
// `src/dom.ts` (`@js-stack/renderer/dom`) writes its fixed CSS with StyleX: compiled here, at the
// package's build, into class names and one CSS string. The string replaces `__DOM_CSS__` in the module
// and is written to `dist/dom.css`; the StyleX import is taken out, so no StyleX code ships. No other
// module is touched: the WebGL renderer has no CSS.
export function domStyles() {
  let css = "";
  return {
    name: "dom-stylex",
    transform: {
      filter: { id: /[\\/]src[\\/]dom\.ts$/ },
      async handler(code, id) {
        if (!/[\\/]src[\\/]dom\.ts$/.test(id)) return null;
        const babel = await import("@babel/core");
        const stylex = (await import("@stylexjs/babel-plugin")).default;
        const out = await babel.transformAsync(code, {
          filename: id,
          babelrc: false,
          configFile: false,
          parserOpts: { plugins: ["typescript"] },
          plugins: [
            [
              stylex,
              { dev: false, test: false, runtimeInjection: false, classNamePrefix: "jsr", treeshakeCompensation: true },
            ],
          ],
        });
        css = stylex.processStylexRules(out.metadata.stylex ?? [], { useLayers: false });
        let js = out.code.replace(/^import \* as stylex from "@stylexjs\/stylex";\n/m, "");
        if (/stylex\./.test(js.replace(/\/\/.*$/gm, ""))) throw new Error("dom.ts: StyleX was not fully compiled");
        js = js.replace(/^declare const __DOM_CSS__: string;\n/m, "").replace(/\b__DOM_CSS__\b/, JSON.stringify(css));
        return { code: js, map: null };
      },
    },
    generateBundle() {
      if (css) this.emitFile({ type: "asset", fileName: "dom.css", source: css });
    },
  };
}
