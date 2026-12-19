// The parts of the NativeScript packages `./app` uses, for this repository's type check: the
// packages themselves are installed only in an app's nativescript/ project (`@nativescript/canvas`
// alone is 350 MB of native builds). An app type-checks against their own types.
declare module "@nativescript/canvas-polyfill" {}

declare module "@nativescript/core" {
  export class Color {
    constructor(color: string);
    readonly hex: string;
  }
  export class View {
    width: unknown;
    height: unknown;
    backgroundColor: unknown;
    on(event: string, handler: (...args: unknown[]) => void): void;
  }
  export class GridLayout extends View {
    addChild(view: View): void;
  }
  export const Application: {
    run(entry: { create(): View }): void;
    on(event: string, handler: (...args: unknown[]) => void): void;
    off(event: string, handler: (...args: unknown[]) => void): void;
    ios?: { window?: unknown };
  };
}

declare module "@nativescript/canvas" {
  import { View } from "@nativescript/core";
  export class Canvas extends View {
    getContext(type: string, options?: unknown): unknown;
  }
}
