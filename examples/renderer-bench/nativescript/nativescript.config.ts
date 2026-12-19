import type { NativeScriptConfig } from "@nativescript/core";

export default {
  id: "dev.viestack.rendererbench",
  projectName: "RendererBench",
  appPath: "app",
  appResourcesPath: "App_Resources",
  bundler: "webpack",
  cli: {
    packageManager: "pnpm",
  },
} as NativeScriptConfig;
