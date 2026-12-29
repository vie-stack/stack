import { patch } from "./patch";
import { RECEIVER_PATH } from "./protocol";
import { cut } from "./serialize";
import type { Session } from "./session";
import type { NetworkRecord } from "./types";

/** Records `fetch` and `XMLHttpRequest`: method, address, status, time, failure. Never a body or a header. */
export function recordNetwork(session: Session): void {
  const scope = (session.window || (typeof self === "undefined" ? undefined : self)) as
    { fetch?: unknown; XMLHttpRequest?: { prototype?: XMLHttpRequest }; location?: Location } | undefined;
  // Node, Deno and Bun have a global fetch and no window.
  const holder = scope || (typeof global === "undefined" ? undefined : (global as { fetch?: unknown }));
  if (!holder) return;

  const begin = (via: NetworkRecord["via"], method: string, url: string): NetworkRecord | undefined => {
    let record: NetworkRecord | undefined;
    session.run(() => {
      if (url.indexOf(RECEIVER_PATH) >= 0) return;
      // The picture or file a data: address holds is a body.
      const address = /^(data|blob):/i.test(url) ? url.slice(0, 40) + "…" : cut(url, 1000);
      record = session.add({ t: session.now(), type: "network", via, method: method.toUpperCase(), url: address });
    });
    return record;
  };
  const end = (record: NetworkRecord | undefined, status: number, failure?: string) => {
    if (!record || record.duration !== undefined) return;
    record.duration = Math.round(session.now() - record.t);
    if (failure) record.failure = cut(failure, 300);
    else record.status = status;
  };

  session.undo.push(
    patch(
      holder,
      "fetch",
      (original) =>
        function (this: unknown, ...args: unknown[]) {
          let record: NetworkRecord | undefined;
          if (session.live) {
            const input = args[0] as string | URL | Request;
            const init = args[1] as RequestInit | undefined;
            const request = typeof input === "object" && input && "url" in input ? input : undefined;
            session.run(() => {
              const method = (init && init.method) || (request && request.method) || "GET";
              record = begin("fetch", String(method), request ? request.url : String(input));
            });
          }
          const answer = original.apply(this, args) as Promise<Response>;
          if (!record) return answer;
          // The app gets this promise, not the first one: one the app does not handle still ends in
          // "unhandledrejection", which a handler of ours on the first one would hide.
          return answer.then(
            (response) => {
              end(record, response.status);
              return response;
            },
            (error: unknown) => {
              const e = error as { name?: string; message?: string } | null;
              end(record, 0, e && e.name === "AbortError" ? "aborted" : String((e && e.message) || e));
              throw error;
            },
          );
        },
    ),
  );

  const proto = scope && scope.XMLHttpRequest && scope.XMLHttpRequest.prototype;
  if (!proto) return;
  const opened = new WeakMap<XMLHttpRequest, [string, string]>();
  session.undo.push(
    patch(
      proto,
      "open",
      (original) =>
        function (this: XMLHttpRequest, ...args: unknown[]) {
          if (session.live) session.run(() => opened.set(this, [String(args[0]), String(args[1])]));
          return original.apply(this, args) as unknown;
        },
    ),
  );
  session.undo.push(
    patch(
      proto,
      "send",
      (original) =>
        function (this: XMLHttpRequest, ...args: unknown[]) {
          const request = session.live ? opened.get(this) : undefined;
          const record = request && begin("xhr", request[0], request[1]);
          if (record) {
            session.run(() => {
              const once = (type: string, failure?: string) => {
                const done = () => {
                  this.removeEventListener(type, done);
                  end(record, this.status, failure);
                };
                this.addEventListener(type, done);
              };
              once("load");
              once("error", "network error");
              once("abort", "aborted");
              once("timeout", "timeout");
            });
          }
          return original.apply(this, args) as unknown;
        },
    ),
  );
}
