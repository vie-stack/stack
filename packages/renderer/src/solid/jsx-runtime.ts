// The JSX types of @js-stack/renderer/solid: `jsxImportSource: "@js-stack/renderer/solid"` (or a
// `@jsxImportSource @js-stack/renderer/solid` comment) makes TypeScript read them from here. Solid 2
// has no JSX namespace of its own: each renderer declares one. Types only; nothing runs.
import type { Element as SolidElement } from "solid-js";
import type { ElementProps } from "../solid";

/** The JSX of `<view>` and `<text>` on the renderer. */
export namespace JSX {
  /** What a JSX expression evaluates to. */
  export type Element = SolidElement;
  /** An intrinsic name or a component. */
  export type ElementType = keyof IntrinsicElements | ((props: any) => Element) | (new (props: any) => object);
  /** `children` takes the JSX children. */
  export interface ElementChildrenAttribute {
    children: object;
  }
  /** Props of every element. */
  export interface IntrinsicAttributes {
    ref?: unknown;
  }
  /** `<view>` (a box, an image) and `<text>`. */
  export interface IntrinsicElements {
    view: ElementProps;
    text: ElementProps;
  }
}
