import { spawn } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { TvsError } from "./errors";

/** Options of one run of an external tool. */
export interface RunOptions {
  /** The working folder. */
  cwd?: string;
  /** The environment (the whole of it). Default: this process's. */
  env?: NodeJS.ProcessEnv;
  /** Print the tool's output as it comes instead of capturing it (stdout and stderr are then empty). */
  stream?: boolean;
  /** Run `command` as a shell command line (`args` must then be empty). */
  shell?: boolean;
}

/** How an external tool ended. */
export interface RunResult {
  /** The exit code (1 when the tool could not start or was killed). */
  code: number;
  /** What it wrote to stdout (empty with `stream`). */
  stdout: string;
  /** What it wrote to stderr (empty with `stream`). */
  stderr: string;
}

/**
 * Runs external tools and finds them. `tvs` reaches the SDKs only through this, so tests pass a
 * fake one and no SDK is needed.
 */
export interface ToolRunner {
  /** Runs `command` with `args`. Never rejects for a non-zero exit: look at `code`. */
  run(command: string, args: string[], options?: RunOptions): Promise<RunResult>;
  /** The full path of `name` on the `PATH`, or `undefined`. */
  which(name: string, env?: NodeJS.ProcessEnv): string | undefined;
  /** Whether a file exists. */
  exists(path: string): boolean;
}

/** The runner on this machine: `child_process.spawn` and the `PATH`. */
export function createRunner(): ToolRunner {
  const win = process.platform === "win32";
  return {
    run(command, args, options = {}) {
      return new Promise((resolve) => {
        // Windows runs the SDKs' .cmd and .bat files only through a shell.
        const shell = options.shell || (win && /\.(cmd|bat)$/i.test(command));
        const child = spawn(command, args, {
          cwd: options.cwd,
          env: options.env,
          shell,
          stdio: options.stream ? "inherit" : ["ignore", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        child.stdout?.on("data", (d: Buffer) => (stdout += d.toString()));
        child.stderr?.on("data", (d: Buffer) => (stderr += d.toString()));
        child.on("error", (error) => resolve({ code: 1, stdout, stderr: stderr + error.message }));
        child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
      });
    },
    which(name, env = process.env) {
      const exts = win ? (env.PATHEXT || ".EXE;.CMD;.BAT").split(";").concat("") : [""];
      for (const dir of (env.PATH || env.Path || "").split(delimiter)) {
        if (!dir) continue;
        for (const ext of exts) {
          const file = join(dir, name + ext);
          try {
            accessSync(file, constants.X_OK);
            return file;
          } catch {}
        }
      }
      return undefined;
    },
    exists: existsSync,
  };
}

/** An SDK tool `tvs` calls, and how to find it. */
export interface ToolSpec {
  /** The command's name, such as `"sdb"` or `"ares-install"`. */
  name: string;
  /** What it is for, shown by `tvs doctor`. */
  role: string;
  /** An environment variable that holds its full path, checked first. */
  env?: string;
  /** Places to look after the `PATH`, relative to the home folder. */
  homePaths?: string[];
  /** How to get it, shown when it is missing. */
  hint: string;
  /** Not needed for the platform to be ready (`tvs doctor` still lists it), such as an emulator. */
  optional?: boolean;
  /**
   * Finds the tool in place of the usual search (`env`, the `PATH`, `homePaths`): for a tool that
   * must be the project's own, such as the NativeScript CLI in `nativescript/node_modules/.bin`.
   */
  find?: (host: Host) => string | undefined;
  /**
   * A deeper check for `tvs doctor`, once the file is found: resolves with what is wrong (such as
   * the xcodebuild shim of the Command Line Tools without Xcode), or `undefined`.
   */
  verify?: (path: string, host: Host) => Promise<string | undefined>;
}

/** Where `tvs` looks for things on this machine. */
export interface Host {
  /** Runs and finds tools. */
  runner: ToolRunner;
  /** The environment. */
  env: NodeJS.ProcessEnv;
  /** The home folder. */
  home: string;
  /** The operating system (`process.platform`). */
  os: NodeJS.Platform;
  /** Prints a line. */
  log: (line: string) => void;
}

/** The full path of a tool, or `undefined` when it is not installed. */
export function findTool(spec: ToolSpec, host: Host): string | undefined {
  if (spec.find) return spec.find(host);
  const fromEnv = spec.env && host.env[spec.env];
  if (fromEnv) return fromEnv;
  const onPath = host.runner.which(spec.name, host.env);
  if (onPath) return onPath;
  const ext = host.os === "win32" ? [".bat", ".cmd", ".exe", ""] : [""];
  for (const rel of spec.homePaths ?? [])
    for (const e of ext) {
      const file = join(host.home, rel + e);
      if (host.runner.exists(file)) return file;
    }
  return undefined;
}

/** The full path of a tool; throws `TOOL_MISSING` with how to get it. */
export function requireTool(spec: ToolSpec, host: Host): string {
  const path = findTool(spec, host);
  if (!path) {
    const where = spec.env ? ` (or set ${spec.env} to its full path)` : "";
    const place = spec.find ? "" : ` on the PATH${where}`;
    throw new TvsError("TOOL_MISSING", `${spec.name} was not found${place}. ${spec.hint}`);
  }
  return path;
}

/** The last lines of a tool's output, for an error message. */
export function tail(result: RunResult, lines = 12): string {
  const text = (result.stdout + "\n" + result.stderr).trim();
  return text.split("\n").slice(-lines).join("\n");
}

/**
 * Runs a tool and throws `TOOL_FAILED` when it exits with an error, with the end of its output and
 * `hint(output)` when that gives one.
 */
export async function runTool(
  host: Host,
  path: string,
  args: string[],
  options: RunOptions & { label: string; hint?: (output: string) => string | undefined } = { label: "" },
): Promise<RunResult> {
  host.log(`$ ${[path, ...args].join(" ")}`);
  const result = await host.runner.run(path, args, { env: host.env, ...options });
  if (result.code !== 0) {
    const output = tail(result);
    const hint = options.hint?.(result.stdout + result.stderr);
    throw new TvsError(
      "TOOL_FAILED",
      `${options.label || path} failed (exit ${result.code}).` +
        (output ? `\n${output}` : "") +
        (hint ? `\n${hint}` : ""),
    );
  }
  return result;
}
