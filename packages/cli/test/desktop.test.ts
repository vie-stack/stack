import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { TvsConfig } from "@vie-stack/cli";
import {
  crateName,
  desktopBundles,
  desktopScaffold,
  main,
  type MainOptions,
  mergeJson,
  resolveConfig,
  tauriConfig,
} from "@vie-stack/cli/node";
import { ALL_TOOLS, CONFIG, type Call, fakeRunner, makeApp, makeTauriProject, output } from "./fixtures";

const DESKTOP = { ...CONFIG, desktop: {} };

async function tvs(argv: string[], options: MainOptions) {
  const out = output();
  const code = await main(argv, { env: { PATH: "/usr/bin" }, home: "/nohome", os: "darwin", ...out, ...options });
  return { code, ...out };
}

const commands = (calls: Call[]) => calls.map((c) => [c.command, ...c.args].join(" "));

// `tauri build` writes its packages under src-tauri/target/release/bundle, as the real one does.
function tauriTools(srcTauri: string) {
  return (call: Call) => {
    if (!call.command.endsWith("/tauri") || call.args[0] !== "build") return;
    const bundle = join(srcTauri, "target/release/bundle");
    const write = (rel: string) => {
      mkdirSync(join(bundle, rel, ".."), { recursive: true });
      writeFileSync(join(bundle, rel), "pkg");
    };
    write("macos/News & More.app/Contents/Info.plist");
    write("dmg/News & More_1.2.3_aarch64.dmg");
    write("dmg/bundle_dmg.sh");
    write("deb/news_1.2.3_amd64.deb");
    write("appimage/news_1.2.3_amd64.AppImage");
    write("nsis/News & More_1.2.3_x64-setup.exe");
  };
}

describe("tvs build <desktop>", () => {
  it("build mac runs the web build, writes tauri.conf.json, runs tauri build and copies the packages", async () => {
    const dir = makeApp(DESKTOP);
    const srcTauri = makeTauriProject(dir);
    const runner = fakeRunner(ALL_TOOLS, tauriTools(srcTauri));
    const r = await tvs(["build", "mac"], { runner, cwd: dir });
    expect(r.errors).toEqual([]);
    expect(r.code).toBe(0);
    const tauri = join(dir, "node_modules/.bin/tauri");
    expect(commands(runner.calls)).toEqual(["vite build", `${tauri} build --bundles app,dmg`]);
    const build = runner.calls[1].options;
    expect(build).toMatchObject({ cwd: srcTauri, stream: true });
    // cargo's folder first on the PATH (the Tauri CLI runs cargo), then the app's node_modules/.bin.
    expect(build.env?.PATH?.split(":").slice(0, 2)).toEqual(["/sdk", join(dir, "node_modules/.bin")]);
    const conf = JSON.parse(readFileSync(join(srcTauri, "tauri.conf.json"), "utf8"));
    expect(conf).toMatchObject({
      productName: "News & More",
      version: "1.2.3",
      identifier: "com.example.news",
      build: { frontendDist: "../../dist", devUrl: "http://localhost:1420" },
    });
    const out = join(dir, "dist-tv/mac");
    expect(existsSync(join(out, "News & More.app/Contents/Info.plist"))).toBe(true);
    expect(existsSync(join(out, "News & More_1.2.3_aarch64.dmg"))).toBe(true);
    expect(existsSync(join(out, "bundle_dmg.sh"))).toBe(false);
    expect(existsSync(join(out, "news_1.2.3_amd64.deb"))).toBe(false);
    expect(r.lines).toContain(`macOS desktop: ${out}`);
  });

  it("build desktop is the platform of this computer, with the packages of desktop.bundle its OS makes", async () => {
    const dir = makeApp({ ...CONFIG, desktop: { bundle: ["dmg", "msi", "appimage", "rpm"] } });
    const srcTauri = makeTauriProject(dir);
    const runner = fakeRunner(ALL_TOOLS, tauriTools(srcTauri));
    const linux = await tvs(["build", "desktop", "--skip-web"], { runner, cwd: dir, os: "linux" });
    expect(linux.code).toBe(0);
    expect(commands(runner.calls)).toEqual([`${join(dir, "node_modules/.bin/tauri")} build --bundles appimage,rpm`]);
    expect(existsSync(join(dir, "dist-tv/linux/news_1.2.3_amd64.AppImage"))).toBe(true);
    expect(linux.lines).toContain(`Linux desktop: ${join(dir, "dist-tv/linux")}`);
  });

  it("each desktop platform has its default packages", async () => {
    const config: TvsConfig = { id: "com.example.a", name: "A", version: "1.0.0" };
    expect(desktopBundles(config, "mac")).toEqual(["app", "dmg"]);
    expect(desktopBundles(config, "windows")).toEqual(["nsis"]);
    expect(desktopBundles(config, "linux")).toEqual(["deb", "appimage"]);
    expect(desktopBundles({ ...config, desktop: { bundle: ["msi", "deb"] } }, "windows")).toEqual(["msi"]);
    expect(() => desktopBundles({ ...config, desktop: { bundle: ["msi"] } }, "mac")).toThrow(
      /has no package macOS makes: add one of app, dmg/,
    );
  });

  it("says that a desktop target builds only on its own OS", async () => {
    const dir = makeApp(DESKTOP);
    makeTauriProject(dir);
    const runner = fakeRunner(ALL_TOOLS);
    const win = await tvs(["build", "windows"], { runner, cwd: dir });
    expect(win.code).toBe(1);
    expect(win.errors[0]).toContain("Windows apps build only on Windows: Tauri does not build for another OS");
    expect(win.errors[0]).toContain("on this machine, tvs build mac");
    const mac = await tvs(["run", "mac"], { runner, cwd: dir, os: "linux" });
    expect(mac.errors[0]).toContain("macOS apps build only on macOS");
    const none = await tvs(["build", "desktop"], { runner, cwd: dir, os: "freebsd" });
    expect(none.errors[0]).toContain("There is no desktop platform for freebsd");
    expect(runner.calls).toEqual([]);
  });

  it("says to run tvs init desktop when the app has no Tauri project", async () => {
    const dir = makeApp(DESKTOP);
    const r = await tvs(["build", "mac", "--skip-web"], { runner: fakeRunner(ALL_TOOLS), cwd: dir });
    expect(r.code).toBe(1);
    expect(r.errors[0]).toContain("There is no Tauri project");
    expect(r.errors[0]).toContain("tvs init desktop");
  });

  it("takes another project folder from desktop.project", async () => {
    const dir = makeApp({ ...CONFIG, desktop: { project: "apps/desktop" } });
    const srcTauri = makeTauriProject(dir, { folder: "apps/desktop" });
    const runner = fakeRunner(ALL_TOOLS, tauriTools(srcTauri));
    expect((await tvs(["build", "mac", "--skip-web"], { runner, cwd: dir })).code).toBe(0);
    expect(runner.calls[0].options.cwd).toBe(srcTauri);
    const conf = JSON.parse(readFileSync(join(srcTauri, "tauri.conf.json"), "utf8"));
    expect(conf.build.frontendDist).toBe("../../../dist");
  });

  it("prefers the app's own Tauri CLI, else one on the PATH, else says how to add it", async () => {
    const dir = makeApp(DESKTOP);
    const srcTauri = makeTauriProject(dir, { cli: false });
    const global = fakeRunner({ ...ALL_TOOLS, tauri: "/usr/local/bin/tauri" }, tauriTools(srcTauri));
    expect((await tvs(["build", "mac", "--skip-web"], { runner: global, cwd: dir })).code).toBe(0);
    expect(global.calls[0].command).toBe("/usr/local/bin/tauri");
    const missing = await tvs(["build", "mac", "--skip-web"], { runner: fakeRunner(ALL_TOOLS), cwd: dir });
    expect(missing.errors[0]).toContain("tauri was not found.");
    expect(missing.errors[0]).toContain("pnpm add -D @tauri-apps/cli@^2");
  });

  it("names Rust when cargo is missing", async () => {
    const dir = makeApp(DESKTOP);
    makeTauriProject(dir);
    const { cargo: _c, rustc: _r, ...tools } = ALL_TOOLS;
    const r = await tvs(["build", "mac", "--skip-web"], { runner: fakeRunner(tools), cwd: dir });
    expect(r.errors[0]).toContain("rustc was not found on the PATH (or set RUSTC");
    expect(r.errors[0]).toContain("rustup");
  });

  it("makes the icons from the config's icon, or a placeholder, when the project has none", async () => {
    const dir = makeApp({ ...DESKTOP, icon: "icon.png" });
    writeFileSync(join(dir, "icon.png"), "png");
    const srcTauri = makeTauriProject(dir, { icons: false });
    const runner = fakeRunner(ALL_TOOLS, tauriTools(srcTauri));
    expect((await tvs(["build", "mac", "--skip-web"], { runner, cwd: dir })).code).toBe(0);
    const tauri = join(dir, "node_modules/.bin/tauri");
    expect(commands(runner.calls)[0]).toBe(
      `${tauri} icon ${join(dir, "icon.png")} --output ${join(srcTauri, "icons")}`,
    );

    const bare = makeApp(DESKTOP);
    const bareSrc = makeTauriProject(bare, { icons: false });
    const r = await tvs(["build", "mac", "--skip-web"], {
      runner: fakeRunner(ALL_TOOLS, tauriTools(bareSrc)),
      cwd: bare,
    });
    expect(r.lines.join("\n")).toContain("placeholder icon");
    expect(readFileSync(join(bare, "dist-tv/app-icon.png")).toString("ascii", 1, 4)).toBe("PNG");
  });

  it("fails clearly when the web build or the packages are missing", async () => {
    const dir = makeApp({ ...DESKTOP, web: { dir: "build" } });
    makeTauriProject(dir);
    const noWeb = await tvs(["build", "mac", "--skip-web"], { runner: fakeRunner(ALL_TOOLS), cwd: dir });
    expect(noWeb.errors[0]).toContain(`There is no index.html in ${join(dir, "build")}`);
    const noPkg = makeApp(DESKTOP);
    makeTauriProject(noPkg);
    const r = await tvs(["build", "mac", "--skip-web"], { runner: fakeRunner(ALL_TOOLS), cwd: noPkg });
    expect(r.errors[0]).toContain("tauri build made no package");
  });

  it("explains a missing WebKitGTK when tauri build fails on it", async () => {
    const dir = makeApp(DESKTOP);
    makeTauriProject(dir);
    const runner = fakeRunner(ALL_TOOLS, (c) =>
      c.args[0] === "build" ? { code: 101, stderr: "Package webkit2gtk-4.1 was not found" } : undefined,
    );
    const r = await tvs(["build", "linux", "--skip-web"], { runner, cwd: dir, os: "linux" });
    expect(r.errors[0]).toContain("tauri build failed (exit 101)");
    expect(r.errors[0]).toContain("libwebkit2gtk-4.1-dev");
  });

  it("build all adds this computer's desktop platform when the app has a Tauri project", async () => {
    const dir = makeApp(DESKTOP);
    const runner = fakeRunner(ALL_TOOLS, (c) => {
      if (c.command === "/sdk/tizen" && c.args[0] === "package")
        writeFileSync(join(c.args[c.args.length - 1], "News.wgt"), "wgt");
    });
    const without = await tvs(["build", "all"], { runner, cwd: dir });
    expect(without.code).toBe(0);
    expect(without.lines).toContain(
      "mac is not part of all: the app has no Tauri project (tvs init desktop writes one).",
    );
    expect(without.lines).toContain("windows is not part of all: it builds only on Windows.");
    expect(without.lines).toContain("tvos is not part of all: run tvs build tvos on a Mac.");

    const srcTauri = makeTauriProject(dir);
    const tools = tauriTools(srcTauri);
    const all = fakeRunner(ALL_TOOLS, (c) => {
      if (c.command === "/sdk/tizen" && c.args[0] === "package")
        writeFileSync(join(c.args[c.args.length - 1], "News.wgt"), "wgt");
      return tools(c);
    });
    const r = await tvs(["build", "all"], { runner: all, cwd: dir });
    expect(r.errors).toEqual([]);
    const list = commands(all.calls);
    expect(list.filter((c) => c === "vite build")).toHaveLength(1);
    expect(list[list.length - 1]).toBe(`${join(dir, "node_modules/.bin/tauri")} build --bundles app,dmg`);
    expect(r.lines).toContain(`macOS desktop: ${join(dir, "dist-tv/mac")}`);
    expect(r.lines).toContain("linux is not part of all: it builds only on Linux.");
  });
});

describe("tvs run <desktop>", () => {
  it("runs tauri dev with the dev server started in the app's root, and no build first", async () => {
    const dir = makeApp({ ...CONFIG, desktop: { devCommand: "vite --port 5190", devUrl: "http://localhost:5190" } });
    const srcTauri = makeTauriProject(dir);
    const runner = fakeRunner(ALL_TOOLS);
    const r = await tvs(["run", "mac"], { runner, cwd: dir });
    expect(r.errors).toEqual([]);
    const overlay = join(dir, "dist-tv/mac/tauri.dev.json");
    expect(commands(runner.calls)).toEqual([`${join(dir, "node_modules/.bin/tauri")} dev --config ${overlay}`]);
    expect(runner.calls[0].options).toMatchObject({ cwd: srcTauri, stream: true });
    expect(JSON.parse(readFileSync(overlay, "utf8"))).toEqual({
      build: { beforeDevCommand: { script: "vite --port 5190", cwd: dir, wait: false } },
    });
    const conf = JSON.parse(readFileSync(join(srcTauri, "tauri.conf.json"), "utf8"));
    expect(conf.build.devUrl).toBe("http://localhost:5190");
    expect(r.lines).toContain("Started on macOS desktop.");
  });

  it("takes desktop on this computer, and starts no dev server with devCommand false", async () => {
    const dir = makeApp({ ...CONFIG, desktop: { devCommand: false } });
    makeTauriProject(dir);
    const runner = fakeRunner(ALL_TOOLS);
    expect((await tvs(["run", "desktop"], { runner, cwd: dir, os: "linux" })).code).toBe(0);
    const overlay = JSON.parse(readFileSync(join(dir, "dist-tv/linux/tauri.dev.json"), "utf8"));
    expect(overlay).toEqual({ build: { beforeDevCommand: "" } });
  });

  it("install of a desktop platform says where the package is", async () => {
    const dir = makeApp(DESKTOP);
    const r = await tvs(["install", "mac"], { runner: fakeRunner(ALL_TOOLS), cwd: dir });
    expect(r.code).toBe(1);
    expect(r.errors[0]).toContain(`writes it to ${join(dir, "dist-tv/mac")}`);
  });
});

describe("tvs init desktop", () => {
  it("writes the Tauri project and its tauri.conf.json, and keeps the files that exist", async () => {
    const dir = makeApp(DESKTOP);
    const r = await tvs(["init", "desktop"], { runner: fakeRunner({}), cwd: dir });
    expect(r.code).toBe(0);
    const src = join(dir, "desktop/src-tauri");
    for (const f of [
      "Cargo.toml",
      "build.rs",
      "src/lib.rs",
      "src/main.rs",
      "src/plugins.rs",
      ".gitignore",
      "tauri.conf.json",
    ])
      expect(existsSync(join(src, f))).toBe(true);
    expect(readFileSync(join(src, "Cargo.toml"), "utf8")).toContain('name = "news-more"');
    writeFileSync(join(src, "src/main.rs"), "// mine");
    await tvs(["init", "desktop"], { runner: fakeRunner({}), cwd: dir });
    expect(readFileSync(join(src, "src/main.rs"), "utf8")).toBe("// mine");
    await tvs(["init", "desktop", "--force"], { runner: fakeRunner({}), cwd: dir });
    expect(readFileSync(join(src, "src/main.rs"), "utf8")).toContain("news_more_lib::run()");
    expect(readFileSync(join(src, "src/lib.rs"), "utf8")).toContain("tauri::generate_context!()");
  });

  it("needs tvs.config.ts first, and refuses other init targets", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tvs-"));
    const r = await tvs(["init", "desktop"], { runner: fakeRunner({}), cwd: dir });
    expect(r.errors[0]).toContain("Run tvs init");
    const other = await tvs(["init", "roku"], { runner: fakeRunner({}), cwd: dir });
    expect(other.errors[0]).toContain('Unknown init target "roku"');
  });
});

describe("tvs doctor and devices for desktops", () => {
  it("checks Rust, the Tauri CLI and the Command Line Tools on macOS", async () => {
    const dir = makeApp(DESKTOP);
    makeTauriProject(dir);
    const runner = fakeRunner(ALL_TOOLS, (c) => (c.command === "/sdk/xcode-select" ? { code: 2 } : undefined));
    const r = await tvs(["doctor"], { runner, cwd: dir });
    const text = r.lines.join("\n");
    expect(text).toContain("macOS desktop (mac): not ready");
    expect(text).toContain("ok       rustc: /sdk/rustc");
    expect(text).toContain("ok       cargo: /sdk/cargo");
    expect(text).toContain(`ok       tauri: ${join(dir, "node_modules/.bin/tauri")}`);
    expect(text).toContain("broken   xcode-select: /sdk/xcode-select");
    expect(text).toContain("xcode-select --install");
    expect(text).toContain("Windows desktop (windows): not ready\n  Windows apps build only on Windows");
    const ok = await tvs(["doctor"], { runner: fakeRunner(ALL_TOOLS), cwd: dir });
    expect(ok.lines.join("\n")).toContain("macOS desktop (mac): ready");
  });

  it("checks WebKitGTK through pkg-config on Linux", async () => {
    const runner = fakeRunner(ALL_TOOLS, (c) => (c.command === "/sdk/pkg-config" ? { code: 1 } : undefined));
    const text = (await tvs(["doctor"], { runner, os: "linux" })).lines.join("\n");
    expect(text).toContain("Linux desktop (linux): not ready");
    expect(text).toContain("broken   pkg-config: /sdk/pkg-config");
    expect(text).toContain("sudo apt install libwebkit2gtk-4.1-dev");
    expect(text).toContain("missing  tauri");
  });

  it("checks the MSVC build tools and WebView2 on Windows", async () => {
    const base = mkdtempSync(join(tmpdir(), "tvs-pf-"));
    const vswhere = join(base, "Microsoft Visual Studio", "Installer", "vswhere.exe");
    mkdirSync(join(vswhere, ".."), { recursive: true });
    writeFileSync(vswhere, "");
    const runner = fakeRunner(ALL_TOOLS, (c) => {
      if (c.command === vswhere) return { stdout: "" };
      if (c.command === "/sdk/reg") return { code: 1 };
    });
    const r = await tvs(["doctor"], { runner, os: "win32", env: { PATH: "", "ProgramFiles(x86)": base } });
    const text = r.lines.join("\n");
    expect(text).toContain("Windows desktop (windows): not ready");
    expect(text).toContain("broken   vswhere");
    expect(text).toContain("Desktop development with C++");
    expect(text).toContain("broken   reg");
    expect(text).toContain("WebView2 Runtime");
    expect(commands(runner.calls)).toContain(
      `${vswhere} -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`,
    );
    const ready = fakeRunner(ALL_TOOLS, (c) =>
      c.command === vswhere ? { stdout: "C:\\BuildTools\n" } : { stdout: "pv REG_SZ 131.0.2903.70" },
    );
    const ok = await tvs(["doctor"], { runner: ready, os: "win32", env: { PATH: "", "ProgramFiles(x86)": base } });
    expect(ok.lines.join("\n")).toMatch(/ok {7}vswhere[\s\S]*ok {7}reg/);
  });

  it("devices lists this computer for its own desktop platform", async () => {
    const r = await tvs(["devices"], { runner: fakeRunner({}) });
    const text = r.lines.join("\n");
    expect(text).toContain("macOS desktop:\n  local  this computer (macOS)");
    expect(text).toContain("Windows desktop: no devices");
  });
});

describe("tauriConfig", () => {
  const app = (config: TvsConfig) => resolveConfig(config, "/apps/news/tvs.config.ts");

  it("writes the app's name, version, identifier, window, frontend, dev server and icons", () => {
    const conf = tauriConfig(
      app({
        id: "com.example.news",
        name: "News",
        version: "2.0.1",
        description: "Daily news",
        vendor: "Example",
        web: { dir: "build", entry: "tv.html" },
        desktop: { identifier: "com.example.newsdesk", window: { width: 1920, height: 1080, fullscreen: true } },
      }),
    );
    expect(conf).toEqual({
      productName: "News",
      version: "2.0.1",
      identifier: "com.example.newsdesk",
      build: { frontendDist: "../../build", devUrl: "http://localhost:1420" },
      app: {
        windows: [{ title: "News", url: "tv.html", width: 1920, height: 1080, resizable: true, fullscreen: true }],
      },
      bundle: {
        active: true,
        targets: "all",
        icon: ["icons/32x32.png", "icons/128x128.png", "icons/128x128@2x.png", "icons/icon.icns", "icons/icon.ico"],
        shortDescription: "Daily news",
        publisher: "Example",
      },
    });
  });

  it("merges desktop.tauri over the generated fields", () => {
    const conf = tauriConfig(
      app({
        id: "com.example.news",
        name: "News",
        version: "1.0.0",
        desktop: { tauri: { bundle: { category: "Video", targets: ["dmg"] }, app: { security: { csp: null } } } },
      }),
    );
    expect(conf.bundle).toMatchObject({ active: true, category: "Video", targets: ["dmg"] });
    expect(conf.app).toMatchObject({ security: { csp: null } });
    expect((conf.app as { windows: unknown[] }).windows).toHaveLength(1);
  });

  it("mergeJson merges objects and replaces the rest", () => {
    expect(mergeJson({ a: { b: 1, c: [1] }, d: 1 }, { a: { c: [2] }, d: { e: 1 } })).toEqual({
      a: { b: 1, c: [2] },
      d: { e: 1 },
    });
  });

  it("names the Rust package after the app, and writes the minimal main", () => {
    expect(crateName({ id: "a.b", name: "News & More", version: "1.0.0" })).toBe("news-more");
    expect(crateName({ id: "a.b", name: "4K Live", version: "1.0.0" })).toBe("app-4k-live");
    expect(crateName({ id: "a.b", name: "日本", version: "1.0.0" })).toBe("app");
    const files = desktopScaffold({ id: "a.b", name: "News", version: "1.2.0" });
    expect(Object.keys(files)).toEqual([
      "src-tauri/Cargo.toml",
      "src-tauri/build.rs",
      "src-tauri/src/lib.rs",
      "src-tauri/src/main.rs",
      "src-tauri/.gitignore",
    ]);
    expect(files["src-tauri/Cargo.toml"]).toContain('version = "1.2.0"');
    expect(files["src-tauri/Cargo.toml"]).toContain('tauri = { version = "2"');
    expect(files["src-tauri/src/lib.rs"]).toContain("plugins::add(tauri::Builder::default())");
    expect(files["src-tauri/src/lib.rs"]).toContain("#[cfg_attr(mobile, tauri::mobile_entry_point)]");
    expect(files["src-tauri/src/main.rs"]).toContain("news_lib::run()");
    expect(files["src-tauri/Cargo.toml"]).toContain('crate-type = ["staticlib", "cdylib", "rlib"]');
  });
});
