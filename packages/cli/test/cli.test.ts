import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main, type MainOptions } from "@vie-stack/cli/node";
import { ALL_TOOLS, CONFIG, type Call, fakeRunner, makeApp, makeNativeScriptProject, output } from "./fixtures";

const SDB_ONE = "List of devices attached\n192.168.0.5:26101\tdevice\tUA43TU8000\n";

// The Tizen CLI writes the .wgt into the folder it packages.
function tizenTools(extra: (call: Call) => { stdout?: string; code?: number } | void = () => {}) {
  return (call: Call) => {
    if (call.command === "/sdk/tizen" && call.args[0] === "package")
      writeFileSync(join(call.args[call.args.length - 1], "News.wgt"), "wgt");
    if (call.command === "/sdk/sdb" && call.args[0] === "devices") return { stdout: SDB_ONE };
    if (call.command === "/sdk/sdb" && call.args[0] === "connect") return { stdout: `connected to ${call.args[1]}` };
    return extra(call);
  };
}

async function tvs(argv: string[], options: MainOptions) {
  const out = output();
  const code = await main(argv, { env: { PATH: "/usr/bin" }, home: "/nohome", os: "darwin", ...out, ...options });
  return { code, ...out };
}

const commands = (calls: Call[]) => calls.map((c) => [c.command, ...c.args].join(" "));

describe("tvs", () => {
  it("prints the help", async () => {
    const r = await tvs(["--help"], { runner: fakeRunner({}) });
    expect(r.code).toBe(0);
    expect(r.lines[0]).toContain("tvs init");
    expect((await tvs([], { runner: fakeRunner({}) })).code).toBe(1);
  });

  it("refuses unknown commands, platforms and options", async () => {
    const runner = fakeRunner(ALL_TOOLS);
    const dir = makeApp(CONFIG);
    for (const argv of [["deploy"], ["build"], ["build", "roku"], ["install", "all"], ["build", "tizen", "--nope"]]) {
      const r = await tvs(argv, { runner, cwd: dir });
      expect(r.code).toBe(1);
      expect(r.errors[0]).toMatch(/Unknown|needs a platform|Run tvs --help/);
    }
    expect(runner.calls).toEqual([]);
  });

  it("build tizen runs the web build, writes config.xml and signs with the profile", async () => {
    const dir = makeApp(CONFIG);
    const runner = fakeRunner(ALL_TOOLS, tizenTools());
    const r = await tvs(["build", "tizen"], { runner, cwd: dir });
    expect(r.errors).toEqual([]);
    expect(r.code).toBe(0);
    const stage = join(dir, "dist-tv/tizen/app");
    expect(commands(runner.calls)).toEqual(["vite build", `/sdk/tizen package -t wgt -s tv-profile -- ${stage}`]);
    // The web build runs in a shell in the app's root, with node_modules/.bin on the PATH.
    expect(runner.calls[0].options).toMatchObject({ cwd: dir, shell: true, stream: true });
    expect(runner.calls[0].options.env?.PATH?.startsWith(join(dir, "node_modules/.bin"))).toBe(true);
    expect(readFileSync(join(stage, "config.xml"), "utf8")).toContain('id="AbCdE12345.NewsMore"');
    expect(existsSync(join(stage, "index.html"))).toBe(true);
    expect(existsSync(join(stage, "icon.png"))).toBe(true);
    expect(readFileSync(join(dir, "dist-tv/NewsMore.wgt"), "utf8")).toBe("wgt");
    expect(r.lines.join("\n")).toContain("placeholder icon.png");
  });

  it("build tizen takes the active profile of the Tizen CLI's profiles file", async () => {
    const dir = makeApp({ ...CONFIG, tizen: { packageId: "AbCdE12345" } });
    const profiles = join(dir, "profiles.xml");
    writeFileSync(profiles, '<profiles active="from-cli" version="3.1"><profile name="from-cli"></profile></profiles>');
    const runner = fakeRunner(
      ALL_TOOLS,
      tizenTools((c) => (c.args[0] === "cli-config" ? { stdout: `default.profiles.path=${profiles}\n` } : undefined)),
    );
    const r = await tvs(["build", "tizen", "--skip-web"], { runner, cwd: dir });
    expect(r.code).toBe(0);
    expect(commands(runner.calls)[1]).toContain("package -t wgt -s from-cli --");
  });

  it("build tizen without a profile says how to make one, and fails when no .wgt was made", async () => {
    const dir = makeApp({ ...CONFIG, tizen: { packageId: "AbCdE12345" } });
    const none = await tvs(["build", "tizen", "--skip-web"], { runner: fakeRunner(ALL_TOOLS), cwd: dir });
    expect(none.code).toBe(1);
    expect(none.errors[0]).toContain("Certificate Manager");
    const silent = await tvs(["build", "tizen", "--skip-web", "--profile", "p"], {
      runner: fakeRunner(ALL_TOOLS, () => ({ stdout: "Some error" })),
      cwd: dir,
    });
    expect(silent.errors[0]).toContain("made no .wgt");
  });

  it("names the missing tool and how to get it", async () => {
    const dir = makeApp(CONFIG);
    const r = await tvs(["build", "tizen", "--skip-web"], { runner: fakeRunner({}), cwd: dir });
    expect(r.code).toBe(1);
    expect(r.errors[0]).toContain("tizen was not found on the PATH (or set TIZEN_CLI");
    expect(r.errors[0]).toContain("Tizen Studio");
  });

  it("finds a tool through its environment variable", async () => {
    const dir = makeApp(CONFIG);
    const runner = fakeRunner({}, (c) => {
      if (c.args[0] === "package") writeFileSync(join(c.args[c.args.length - 1], "a.wgt"), "");
    });
    const r = await tvs(["build", "tizen", "--skip-web"], { runner, cwd: dir, env: { TIZEN_CLI: "/opt/t/tizen" } });
    expect(r.code).toBe(0);
    expect(runner.calls[0].command).toBe("/opt/t/tizen");
  });

  it("stops when the web build fails", async () => {
    const dir = makeApp(CONFIG);
    const runner = fakeRunner(ALL_TOOLS, (c) => (c.command === "vite build" ? { code: 2 } : undefined));
    const r = await tvs(["build", "all"], { runner, cwd: dir });
    expect(r.code).toBe(1);
    expect(r.errors[0]).toContain("The web build (vite build) failed (exit 2)");
    expect(runner.calls).toHaveLength(1);
  });

  it("build all builds the web app once, then tizen and webos, not tvos", async () => {
    const dir = makeApp(CONFIG);
    const runner = fakeRunner(ALL_TOOLS, tizenTools());
    const r = await tvs(["build", "all"], { runner, cwd: dir });
    expect(r.code).toBe(0);
    expect(commands(runner.calls).filter((c) => c === "vite build")).toHaveLength(1);
    expect(existsSync(join(dir, "dist-tv/NewsMore.wgt"))).toBe(true);
    expect(existsSync(join(dir, "dist-tv/com.example.news_1.2.3_all.ipk"))).toBe(true);
    expect(r.lines.join("\n")).toContain("tvos is not part of all");
  });

  it("build webos uses ares-package when asked, and writes appinfo.json", async () => {
    const dir = makeApp({ ...CONFIG, webos: { packager: "auto" } });
    const runner = fakeRunner(ALL_TOOLS, (c) => {
      if (c.command === "/sdk/ares-package") writeFileSync(join(c.args[2], "com.example.news_1.2.3_all.ipk"), "ipk");
    });
    const r = await tvs(["build", "webos", "--skip-web"], { runner, cwd: dir });
    expect(r.code).toBe(0);
    const stage = join(dir, "dist-tv/webos/app");
    expect(commands(runner.calls)).toEqual([`/sdk/ares-package ${stage} --outdir ${join(dir, "dist-tv")} --no-minify`]);
    expect(JSON.parse(readFileSync(join(stage, "appinfo.json"), "utf8"))).toMatchObject({ id: "com.example.news" });
  });

  it("build webos falls back to the built-in packer without ares-package, unless ares is asked for", async () => {
    const dir = makeApp({ ...CONFIG, webos: {} });
    const r = await tvs(["build", "webos", "--skip-web"], { runner: fakeRunner({}), cwd: dir });
    expect(r.code).toBe(0);
    expect(r.lines.join("\n")).toContain("built-in packer");
    expect(readFileSync(join(dir, "dist-tv/com.example.news_1.2.3_all.ipk")).toString("ascii", 0, 8)).toBe("!<arch>\n");
    const ares = await tvs(["build", "webos", "--skip-web", "--packager", "ares"], {
      runner: fakeRunner({}),
      cwd: dir,
    });
    expect(ares.code).toBe(1);
    expect(ares.errors[0]).toContain("npm install -g @webos-tools/cli");
  });

  it("says to build first when the web app or the package is missing", async () => {
    const dir = makeApp({ ...CONFIG, web: { dir: "build" } });
    const noWeb = await tvs(["build", "webos", "--skip-web"], { runner: fakeRunner(ALL_TOOLS), cwd: dir });
    expect(noWeb.errors[0]).toContain(`There is no index.html in ${join(dir, "build")}`);
    const noConfig = await tvs(["build", "webos", "--config", "other.mjs"], {
      runner: fakeRunner(ALL_TOOLS),
      cwd: dir,
    });
    expect(noConfig.errors[0]).toContain("does not exist");
    const install = await tvs(["install", "webos"], { runner: fakeRunner(ALL_TOOLS), cwd: makeApp(CONFIG) });
    expect(install.errors[0]).toContain("run tvs build webos first");
  });

  it("install tizen picks the only connected TV", async () => {
    const dir = makeApp(CONFIG);
    mkdirSync(join(dir, "dist-tv"));
    writeFileSync(join(dir, "dist-tv/NewsMore.wgt"), "wgt");
    const runner = fakeRunner(ALL_TOOLS, tizenTools());
    const r = await tvs(["install", "tizen"], { runner, cwd: dir });
    expect(r.code).toBe(0);
    expect(commands(runner.calls)).toEqual([
      "/sdk/sdb devices",
      `/sdk/tizen install -n NewsMore.wgt -s 192.168.0.5:26101 -- ${join(dir, "dist-tv")}`,
    ]);
  });

  it("install tizen asks for --device when there are none or several", async () => {
    const dir = makeApp(CONFIG);
    mkdirSync(join(dir, "dist-tv"));
    writeFileSync(join(dir, "dist-tv/NewsMore.wgt"), "wgt");
    const none = await tvs(["install", "tizen"], {
      runner: fakeRunner(ALL_TOOLS, () => ({ stdout: "List of devices attached\n" })),
      cwd: dir,
    });
    expect(none.errors[0]).toContain("No Tizen TV is connected");
    const two = await tvs(["install", "tizen"], {
      runner: fakeRunner(ALL_TOOLS, () => ({ stdout: SDB_ONE + "10.0.0.2:26101 device X\n" })),
      cwd: dir,
    });
    expect(two.errors[0]).toContain("pass --device");
  });

  it("install tizen explains a refused signature", async () => {
    const dir = makeApp(CONFIG);
    mkdirSync(join(dir, "dist-tv"));
    writeFileSync(join(dir, "dist-tv/NewsMore.wgt"), "wgt");
    const runner = fakeRunner(
      ALL_TOOLS,
      tizenTools((c) =>
        c.args[0] === "install"
          ? { code: 1, stdout: "install failed[118, -12], reason: Check certificate error" }
          : undefined,
      ),
    );
    const r = await tvs(["install", "tizen", "--device", "192.168.0.5"], { runner, cwd: dir });
    expect(r.code).toBe(1);
    expect(r.errors[0]).toContain("Check certificate error");
    expect(r.errors[0]).toContain("DUID");
  });

  it("run tizen with a TV's IP connects once, builds, installs and launches", async () => {
    const dir = makeApp(CONFIG);
    const runner = fakeRunner(ALL_TOOLS, tizenTools());
    const r = await tvs(["run", "tizen", "--device", "192.168.0.9"], { runner, cwd: dir });
    expect(r.errors).toEqual([]);
    expect(commands(runner.calls)).toEqual([
      "vite build",
      `/sdk/tizen package -t wgt -s tv-profile -- ${join(dir, "dist-tv/tizen/app")}`,
      "/sdk/sdb connect 192.168.0.9:26101",
      `/sdk/tizen install -n NewsMore.wgt -s 192.168.0.9:26101 -- ${join(dir, "dist-tv")}`,
      "/sdk/tizen run -p AbCdE12345.NewsMore -s 192.168.0.9:26101",
    ]);
  });

  it("says how to reach a TV sdb cannot connect to", async () => {
    const dir = makeApp(CONFIG);
    const runner = fakeRunner(ALL_TOOLS, () => ({ stdout: "failed to connect to 192.168.0.9:26101" }));
    const r = await tvs(["run", "tizen", "--no-build", "--device", "192.168.0.9"], { runner, cwd: dir });
    expect(r.errors[0]).toMatch(/NOT_BUILT|run tvs build tizen first/);
    mkdirSync(join(dir, "dist-tv"));
    writeFileSync(join(dir, "dist-tv/NewsMore.wgt"), "wgt");
    const again = await tvs(["run", "tizen", "--no-build", "--device", "192.168.0.9"], { runner, cwd: dir });
    expect(again.errors[0]).toContain("Developer Mode");
  });

  it("run webos installs on the named ares device and launches", async () => {
    const dir = makeApp(CONFIG);
    const runner = fakeRunner(ALL_TOOLS);
    const r = await tvs(["run", "webos", "--skip-web", "--device", "livingroom"], { runner, cwd: dir });
    expect(r.errors).toEqual([]);
    const ipk = join(dir, "dist-tv/com.example.news_1.2.3_all.ipk");
    expect(commands(runner.calls)).toEqual([
      `/sdk/ares-install --device livingroom ${ipk}`,
      "/sdk/ares-launch --device livingroom com.example.news",
    ]);
  });

  it("run webos without --device uses the ares default device", async () => {
    const dir = makeApp(CONFIG);
    const runner = fakeRunner(ALL_TOOLS);
    await tvs(["run", "webos", "--skip-web"], { runner, cwd: dir });
    expect(commands(runner.calls)[1]).toBe("/sdk/ares-launch com.example.news");
  });

  it("tvos needs macOS", async () => {
    const dir = makeApp(CONFIG);
    const r = await tvs(["build", "tvos"], { runner: fakeRunner(ALL_TOOLS), cwd: dir, os: "linux" });
    expect(r.code).toBe(1);
    expect(r.errors[0]).toContain("only on macOS");
  });

  it("tvos needs a NativeScript project", async () => {
    const dir = makeApp(CONFIG);
    const r = await tvs(["build", "tvos"], { runner: fakeRunner(ALL_TOOLS), cwd: dir });
    expect(r.code).toBe(1);
    expect(r.errors[0]).toContain("no NativeScript project");
    expect(r.errors[0]).toContain("no WebView");
  });

  it("build and run tvos run the project's NativeScript CLI in nativescript/, without the web build", async () => {
    const dir = makeApp(CONFIG);
    const project = makeNativeScriptProject(dir);
    const runner = fakeRunner(ALL_TOOLS);
    expect((await tvs(["build", "tvos"], { runner, cwd: dir })).code).toBe(0);
    expect((await tvs(["run", "tvos"], { runner, cwd: dir })).code).toBe(0);
    expect((await tvs(["run", "tvos", "--device", "UDID-1"], { runner, cwd: dir })).code).toBe(0);
    // No `vite build`: the project's webpack build compiles src/ itself.
    expect(commands(runner.calls)).toEqual([
      "/sdk/pnpm exec ns build tvos",
      "/sdk/pnpm exec ns run tvos --emulator --no-hmr",
      "/sdk/pnpm exec ns run tvos --device UDID-1 --no-hmr",
    ]);
    for (const c of runner.calls) {
      expect(c.options.cwd).toBe(project);
      expect(c.options.env?.LC_ALL).toBe("en_US.UTF-8");
      expect(c.options.stream).toBe(true);
    }
    const install = await tvs(["install", "tvos"], { runner, cwd: dir });
    expect(install.errors[0]).toContain("use tvs run tvos");
  });

  it("tvos takes another project folder from tvos.project", async () => {
    const dir = makeApp({ ...CONFIG, tvos: { project: "apple" } });
    const project = makeNativeScriptProject(dir, "apple");
    const runner = fakeRunner(ALL_TOOLS);
    expect((await tvs(["build", "tvos"], { runner, cwd: dir })).code).toBe(0);
    expect(runner.calls[0].options.cwd).toBe(project);
  });

  it("tvos without the project's NativeScript CLI says to install the project", async () => {
    const dir = makeApp(CONFIG);
    makeNativeScriptProject(dir, "nativescript", false);
    // A global ns on the PATH is not used: the stable CLI has no tvOS.
    const runner = fakeRunner({ ...ALL_TOOLS, ns: "/usr/local/bin/ns" });
    const r = await tvs(["run", "tvos"], { runner, cwd: dir });
    expect(r.code).toBe(1);
    expect(r.errors[0]).toContain("ns was not found.");
    expect(r.errors[0]).toContain("pnpm install");
    expect(runner.calls).toEqual([]);
  });

  it("devices lists each SDK's devices and keeps going when one is missing", async () => {
    const runner = fakeRunner({ sdb: "/sdk/sdb", xcrun: "/sdk/xcrun" }, (c) => {
      if (c.command === "/sdk/sdb") return { stdout: SDB_ONE };
      if (c.command === "/sdk/xcrun")
        return {
          stdout: JSON.stringify({
            devices: {
              "com.apple.CoreSimulator.SimRuntime.tvOS-26-0": [{ udid: "U1", name: "Apple TV", state: "Booted" }],
            },
          }),
        };
    });
    const r = await tvs(["devices"], { runner });
    expect(r.code).toBe(0);
    const text = r.lines.join("\n");
    expect(text).toContain("Samsung Tizen:\n  192.168.0.5:26101  UA43TU8000  [device]");
    expect(text).toContain("LG webOS: ares-setup-device was not found");
    expect(text).toContain("U1  Apple TV (tvOS 26.0)  [Booted]");
  });

  it("doctor shows what is there, what is missing and how to get it", async () => {
    const runner = fakeRunner(
      { tizen: "/sdk/tizen", xcodebuild: "/usr/bin/xcodebuild", xcrun: "/usr/bin/xcrun" },
      (c) => (c.command === "/usr/bin/xcodebuild" ? { code: 1, stderr: "requires Xcode" } : undefined),
    );
    const r = await tvs(["doctor"], { runner });
    expect(r.code).toBe(0);
    const text = r.lines.join("\n");
    expect(text).toContain("Samsung Tizen (tizen): not ready");
    expect(text).toContain("ok       tizen: /sdk/tizen");
    expect(text).toContain("missing  sdb");
    expect(text).toContain("missing  ares-install");
    expect(text).toContain("broken   xcodebuild");
    expect(text).toContain("not only the Command Line Tools");
    const linux = await tvs(["doctor"], { runner: fakeRunner(ALL_TOOLS), os: "linux" });
    expect(linux.lines.join("\n")).toContain(
      "Apple TV (tvOS, experimental) (tvos): not ready\n  Apple TV apps build only on macOS",
    );
    expect(linux.lines.join("\n")).toContain("LG webOS (webos): ready");
  });

  it("doctor finds the NativeScript CLI in the config's tvos project", async () => {
    const dir = makeApp(CONFIG);
    const project = makeNativeScriptProject(dir);
    const r = await tvs(["doctor"], { runner: fakeRunner(ALL_TOOLS), cwd: dir });
    expect(r.lines.join("\n")).toContain(`ok       ns: ${join(project, "node_modules/.bin/ns")}`);
    const bare = await tvs(["doctor"], { runner: fakeRunner(ALL_TOOLS), cwd: makeApp(CONFIG) });
    expect(bare.lines.join("\n")).toContain("missing  ns: the NativeScript CLI of");
  });

  it("doctor counts webOS ready without ares-package (the built-in packer stands in)", async () => {
    const { "ares-package": _p, ...tools } = ALL_TOOLS;
    const r = await tvs(["doctor"], { runner: fakeRunner(tools) });
    expect(r.lines.join("\n")).toContain("LG webOS (webos): ready");
  });

  it("init writes tvs.config.ts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tvs-"));
    const r = await tvs(["init", "--id", "com.acme.tv", "--name", "Acme"], { runner: fakeRunner({}), cwd: dir });
    expect(r.code).toBe(0);
    const text = readFileSync(join(dir, "tvs.config.ts"), "utf8");
    expect(text).toContain('id: "com.acme.tv"');
    expect(text).toContain('name: "Acme"');
  });

  it("takes another platform object: the platform layer is pluggable", async () => {
    const dir = makeApp(CONFIG);
    const seen: string[] = [];
    const r = await tvs(["run", "fake", "--skip-web"], {
      runner: fakeRunner({}),
      cwd: dir,
      platforms: {
        fake: {
          name: "fake",
          title: "Fake TV",
          usesWebBuild: true,
          tools: () => [],
          build: async (ctx) => (seen.push(`build ${ctx.app.config.id}`), "/out/fake.pkg"),
          install: async (_ctx, o) => void seen.push(`install ${o.device}`),
          launch: async () => void seen.push("launch"),
          devices: async () => [],
        },
      },
    });
    expect(r.code).toBe(0);
    expect(seen).toEqual(["build com.example.news", "install undefined", "launch"]);
  });
});
