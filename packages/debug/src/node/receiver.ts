import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { isIP, type AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { join, resolve } from "node:path";
import { DEFAULT_PORT, RECEIVER_PATH, TOKEN_HEADER } from "../protocol";
import { createReport } from "../report";
import type { Recording } from "../types";

/** Options of {@link startReceiver}. */
export interface ReceiverOptions {
  /** The folder the reports go to. Default `.debug-reports` in the current folder. */
  out?: string;
  /** Default 4488. `0` takes a free one. */
  port?: number;
  /**
   * Listen on the local network, for a TV or a phone. Off by default: only this computer can send. With it,
   * every device needs a one-time code.
   */
  lan?: boolean;
  /** The largest recording taken, in bytes. Default 10,000,000. */
  maxBytes?: number;
  /** How many reports one run takes, so that nobody fills the disk. Default 200. */
  maxReports?: number;
  /** The most characters of `report.md`. Default: that of `createReport`. */
  maxChars?: number;
  /**
   * More page origins that may send without a code while the receiver listens on this computer only (an app
   * served under a name of its own). Pages of `localhost` always may.
   */
  allowOrigins?: string[];
  /** Called after each report was written. */
  onReport?: (report: { folder: string; recording: Recording }) => void;
  /** Called with each new one-time code (`lan`): the first at the start, a new one when it was used. */
  onCode?: (code: string) => void;
}

/** A running receiver. */
export interface Receiver {
  /** The addresses an app can send to. */
  urls: string[];
  /** The one-time code that works now (`lan`), or `undefined` when none is needed. */
  readonly code: string | undefined;
  /** The folder the reports go to. */
  out: string;
  close(): Promise<void>;
}

const MAX_WRONG_CODES = 20;
const PICTURES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

const isLocalName = (host: string) =>
  host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "[::1]";

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** A refusal: its HTTP status, and the code the sender's error gets. */
class Refusal extends Error {
  declare status: number;
  declare code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function readBody(req: IncomingMessage, max: number): Promise<string> {
  const tooLarge = () => new Refusal(413, "TOO_LARGE", `The recording is larger than ${max} bytes (--max-bytes).`);
  return new Promise((done, reject) => {
    if (Number(req.headers["content-length"]) > max) return reject(tooLarge());
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > max) {
        chunks.length = 0;
        reject(tooLarge());
        req.removeAllListeners("data");
      } else chunks.push(chunk);
    });
    req.on("end", () => done(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
    req.on("aborted", () => reject(new Refusal(400, "REFUSED", "The sender went away.")));
  });
}

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw new Refusal(400, "BAD_RECORDING", "The body is not JSON.");
  }
};

/**
 * Starts the receiver: a small server that takes recordings and writes each to a folder of its own, as
 * `report.md`, `recording.json` and, when the app gave a picture, `screenshot.<png|jpg|webp>`. For
 * development only. It never serves a file, and it chooses every name itself.
 */
export async function startReceiver(options: ReceiverOptions = {}): Promise<Receiver> {
  const out = resolve(options.out || ".debug-reports");
  const lan = !!options.lan;
  const maxBytes = options.maxBytes || 10000000;
  const maxReports = options.maxReports || 200;
  const allowed = options.allowOrigins || [];
  const tokens: string[] = [];
  let code: string | undefined;
  let wrong = 0;
  let written = 0;

  const newCode = () => {
    code = String(randomInt(0, 1000000)).padStart(6, "0");
    if (options.onCode) options.onCode(code);
  };

  /** Refuses a request no app of this developer would make, before anything of its body is read. */
  const admit = (req: IncomingMessage) => {
    const origin = req.headers.origin;
    if (lan) return;
    // Only this computer reaches the port, but any website open in its browser could try to use it: by its
    // own origin, or under a name of its own that points here.
    if (!isLocalName(hostOf(`http://${req.headers.host || ""}`)))
      throw new Refusal(
        403,
        "REFUSED",
        "The receiver listens on this computer only: send to localhost, or start it with --lan.",
      );
    if (origin !== undefined && !isLocalName(hostOf(origin)) && allowed.indexOf(origin) < 0)
      throw new Refusal(
        403,
        "REFUSED",
        `Pages of ${origin.slice(0, 100)} may not send. Start the receiver with --allow-origin, or with --lan and its code.`,
      );
  };

  const pair = async (req: IncomingMessage) => {
    if (!lan) throw new Refusal(404, "REFUSED", "This receiver needs no code.");
    if (wrong >= MAX_WRONG_CODES)
      throw new Refusal(429, "REFUSED", "Too many wrong codes. Start the receiver again to pair a device.");
    const body = parse(await readBody(req, 1000)) as { code?: unknown } | null;
    if (!code || !same(String((body && body.code) || "").trim(), code)) {
      wrong++;
      throw new Refusal(
        403,
        "BAD_CODE",
        "The code is wrong, or was used already. The receiver shows the one that works.",
      );
    }
    const token = randomBytes(24).toString("hex");
    tokens.push(token);
    newCode();
    return { token };
  };

  const take = async (req: IncomingMessage) => {
    if (lan) {
      const token = String(req.headers[TOKEN_HEADER] || "");
      if (!tokens.some((t) => same(t, token)))
        throw new Refusal(401, "NEEDS_CODE", "The receiver needs the code it shows.");
    }
    if (written >= maxReports)
      throw new Refusal(429, "REFUSED", `The receiver took ${maxReports} reports: start it again to take more.`);
    // Counted before the body comes, so that many at once stay within the limit too.
    written++;
    try {
      const recording = parse(await readBody(req, maxBytes)) as Recording;
      return { folder: write(recording) };
    } catch (error) {
      written--;
      throw error;
    }
  };

  const write = (recording: Recording): string => {
    const files: Array<[string, string | Buffer]> = [];
    const kept: Recording = { ...recording };
    const picture =
      recording && recording.screenshot && typeof recording.screenshot.data === "string"
        ? /^data:(image\/\w+);base64,([\w+/=]+)$/.exec(recording.screenshot.data)
        : null;
    if (recording && recording.screenshot) {
      const ending = picture && PICTURES[picture[1]!];
      delete kept.screenshot;
      if (picture && ending) {
        const file = `screenshot.${ending}`;
        files.push([file, Buffer.from(picture[2]!, "base64")]);
        kept.screenshot = { t: Number(recording.screenshot.t) || 0, file };
      }
    }
    let report: string;
    try {
      report = createReport(kept, { maxChars: options.maxChars });
    } catch (error) {
      throw new Refusal(400, "BAD_RECORDING", error instanceof Error ? error.message : "This is not a recording.");
    }
    files.push(["report.md", report], ["recording.json", JSON.stringify(kept, null, 1) + "\n"]);
    if (!existsSync(out)) {
      mkdirSync(out, { recursive: true, mode: 0o700 });
      // Reports hold what a person did and saw: git never picks them up.
      writeFileSync(join(out, ".gitignore"), "*\n");
    }
    // The name is ours alone: the time here, and a few random letters.
    const stamp = new Date()
      .toISOString()
      .slice(0, 19)
      .replace(/[^\d]+/g, "-");
    const folder = join(out, `${stamp}-${randomBytes(3).toString("hex")}`);
    mkdirSync(folder, { mode: 0o700 });
    for (const [name, data] of files) writeFileSync(join(folder, name), data, { flag: "wx", mode: 0o600 });
    if (options.onReport) options.onReport({ folder, recording: kept });
    return folder;
  };

  const answer = async (req: IncomingMessage, res: ServerResponse) => {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    try {
      admit(req);
      if (req.headers.origin) {
        res.setHeader("access-control-allow-origin", req.headers.origin);
        res.setHeader("vary", "origin");
      }
      const path = (req.url || "").split("?")[0];
      const what = path === RECEIVER_PATH + "pair" ? pair : path === RECEIVER_PATH + "report" ? take : undefined;
      if (!what) throw new Refusal(404, "REFUSED", "There is nothing here.");
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "access-control-allow-methods": "POST",
          "access-control-allow-headers": `content-type, ${TOKEN_HEADER}`,
          "access-control-allow-private-network": "true",
          "access-control-max-age": "600",
        });
        res.end();
        return;
      }
      if (req.method !== "POST") throw new Refusal(405, "REFUSED", "Send a recording with POST.");
      // Not a type a page can send without asking first (a preflight): a form cannot reach this.
      if (!/^application\/json\b/i.test(req.headers["content-type"] || ""))
        throw new Refusal(415, "REFUSED", "Send a recording as application/json.");
      reply(201, await what(req));
    } catch (error) {
      if (error instanceof Refusal) {
        reply(error.status, { code: error.code, message: error.message });
      } else {
        reply(500, { code: "REFUSED", message: "The receiver could not write the report. Its terminal says why." });
        console.error(error);
      }
    } finally {
      // What is left of a refused body is thrown away, not kept: a sender still sending would miss the answer.
      req.resume();
    }
  };

  const server = createServer({ requestTimeout: 60000, headersTimeout: 10000 }, (req, res) => void answer(req, res));
  server.maxConnections = 20;
  await new Promise<void>((done, reject) => {
    server.once("error", reject);
    server.listen(options.port === undefined ? DEFAULT_PORT : options.port, lan ? "0.0.0.0" : "127.0.0.1", done);
  });
  const { port } = server.address() as AddressInfo;
  const urls = [`http://localhost:${port}`];
  if (lan) {
    newCode();
    for (const list of Object.values(networkInterfaces()))
      for (const a of list || []) if (!a.internal && isIP(a.address) === 4) urls.push(`http://${a.address}:${port}`);
  }
  return {
    urls,
    out,
    get code() {
      return code;
    },
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}
