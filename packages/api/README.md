# @js-stack/api

**Docs: https://vie-stack.github.io/api/** (English) and https://vie-stack.github.io/vi/api/
(Vietnamese): this README in long form, one page per topic.

A small HTTP client on `fetch` for any JavaScript project: browsers (TV engines from Chromium 68
included), Node 18 and later, Deno, Bun and web workers. It needs no framework and has no
dependencies.

- **One config object per request**: `url` or `baseUrl` and `path`, `method`, `params`, `body`,
  `headers`, `timeout`, `responseType`.
- **Timeouts and cancellation**: every request has a timeout (30 s unless you set one), and an
  `AbortSignal` you pass cancels it. Timers and listeners are cleared on every path.
- **One error type**: every failure rejects with an `ApiError` whose `kind` is `timeout`,
  `network`, `http`, `abort` or `parse`, with the status and the response body.
- **Clients**: `createApiClient` keeps a base URL, headers, a timeout, auth and an error hook for
  many requests; your own `fetch` can be passed in.
- **Auth, opt-in** (`@js-stack/api/auth`): a token in a header, and on a 401 one shared refresh
  for every request that failed, then one retry each. Any scheme, any token storage.
- **Integrations, opt-in**: `@js-stack/api/solid` has `useFetchData` and `useMutateData` on
  `@tanstack/solid-query`. Other frameworks can get their own subpath later; the core does not
  change for them.

Each optional part is its own subpath, so an app pays only for what it imports:

| Import                | Size (min+gzip)                        |
| --------------------- | -------------------------------------- |
| `@js-stack/api`       | about 1.7 KB                           |
| `@js-stack/api/auth`  | about 0.5 KB more                      |
| `@js-stack/api/solid` | about 0.3 KB more, without solid-query |

`pnpm size` in this repository measures these numbers.

## Install

```bash
pnpm add @js-stack/api
```

That is all the core and `./auth` need. For the Solid hooks, also:

```bash
pnpm add solid-js @solidjs/web @tanstack/solid-query@^6.0.0-rc.6
```

`solid-js` and `@tanstack/solid-query` are optional peer dependencies: installing the package never
pulls them in.

## Requests: `fetchApi`

On the docs site: https://vie-stack.github.io/api/requests

`fetchApi(config, options?)` sends one request with the global `fetch` and resolves with the body,
read as JSON by default.

Plain JavaScript:

```js
import { fetchApi } from "@js-stack/api";

const user = await fetchApi({
  url: "https://api.example.com/users/42",
});
```

TypeScript, with a type for the data:

```ts
import { fetchApi } from "@js-stack/api";

interface User {
  id: number;
  name: string;
}

const users = await fetchApi<User[]>({
  baseUrl: "https://api.example.com",
  path: "/users",
  params: { page: 2, tag: ["new", "tv"] },
  timeout: 5000,
});
// GET https://api.example.com/users?page=2&tag=new&tag=tv
```

A JSON body, and a form:

```ts
await fetchApi({
  url: "/api/users",
  method: "POST",
  body: { name: "An" }, // sent as JSON
});

const form = new FormData();
form.append("avatar", file);
await fetchApi({ url: "/api/avatar", method: "PUT", body: form });
```

### The config: `ApiConfig`

| Field          | What it is                                                                                                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`          | The full URL, absolute or relative to the page. When set, `baseUrl` and `path` are not used.                                                                                                                        |
| `baseUrl`      | The start of the URL. Overrides the client's `baseUrl`.                                                                                                                                                             |
| `path`         | The path after `baseUrl`; one slash is kept between them. An absolute URL here is used as it is.                                                                                                                    |
| `method`       | The HTTP method. Default `GET`.                                                                                                                                                                                     |
| `params`       | The query string: values are encoded, `null` and `undefined` are left out, an array repeats the name. Added after a `?` already in the URL.                                                                         |
| `body`         | Plain objects, arrays, numbers, booleans and `null` go as JSON, with `Content-Type: application/json` unless you set one. Strings, `FormData`, `Blob`, `URLSearchParams`, `ArrayBuffer` and streams go as they are. |
| `headers`      | Headers of this request, over the client's.                                                                                                                                                                         |
| `timeout`      | Milliseconds before the request is aborted (kind `timeout`). Over the client's; `0` turns it off.                                                                                                                   |
| `responseType` | `json` (default), `text`, `blob` or `raw` (the `Response` itself, body not read).                                                                                                                                   |
| `auth`         | `false` sends the request without the client's auth.                                                                                                                                                                |

With `responseType: "json"`, an empty body (a 204, for example) resolves `undefined`.

### Options: `ApiOptions`

The second argument of `fetchApi`, the options of `createApiClient`, and the second argument of a
client's call:

| Option    | What it is                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------------ |
| `baseUrl` | The start of every URL whose config has no `url` and no `baseUrl`.                                                 |
| `fetch`   | The `fetch` to use. Default: the global one. Called without a `this`, so a method of another object needs `.bind`. |
| `timeout` | Milliseconds before a request times out. Default `30000`; `0` means never.                                         |
| `headers` | Headers of every request, or a function that returns them for each request (a language that changes, for example). |
| `auth`    | Auth for every request whose config does not say `auth: false` (see [Auth](#auth-js-stackapiauth)).                |
| `onError` | Called with every error before the request rejects with it. Not called for kind `abort`.                           |
| `signal`  | An `AbortSignal` that cancels the request (kind `abort`).                                                          |

### Timeouts and cancellation

The timeout covers the whole request: the response and the reading of its body (with `raw`, only
until the response comes). The caller's `signal` and the timeout abort the same request; the timer
and the listener on the signal are removed when the request ends, whatever the outcome.

```ts
const controller = new AbortController();
const { signal } = controller;
const search = fetchApi({ url: "/api/search", params: { q } }, { signal });
// The user typed again:
controller.abort(); // search rejects with kind "abort"
```

A signal that is already aborted rejects at once, and `fetch` is not called.

## Clients: `createApiClient`

On the docs site: https://vie-stack.github.io/api/clients

A client is `fetchApi` with options applied to every call. A call's own options override them; the
`headers` of both are merged, the call's winning.

```ts
import { createApiClient } from "@js-stack/api";

export const api = createApiClient({
  baseUrl: "https://api.example.com/v1",
  timeout: 10000,
  headers: () => ({ "Accept-Language": currentLanguage() }),
  onError: (error) => log(error.kind, error.status, error.url),
});

const user = await api<User>({ path: "/users/42" });
```

Your own `fetch` (a test double, a platform fetch, a logging wrapper):

```ts
const api = createApiClient({
  fetch: (url, init) => {
    console.log(init.method, url);
    return fetch(url, init);
  },
});
```

`fetchApi` is the client with no options: use it directly when one request needs nothing shared.
`buildUrl(config, baseUrl?)` gives the URL a config points at, query string included.

## Errors: `ApiError`

On the docs site: https://vie-stack.github.io/api/errors

Every failed request rejects with an `ApiError`:

| `kind`    | When                                                                                         |
| --------- | -------------------------------------------------------------------------------------------- |
| `timeout` | No complete response within the timeout. The request was aborted.                            |
| `network` | `fetch` failed: no connection, DNS, CORS, or the connection dropped while the body was read. |
| `http`    | The status is outside 200-299. `status` and `body` say what the server answered.             |
| `abort`   | The caller's `signal` aborted the request.                                                   |
| `parse`   | `responseType` is `json` and the body is not valid JSON. `body` holds the text.              |

Its fields:

| Field      | What it is                                                                           |
| ---------- | ------------------------------------------------------------------------------------ |
| `kind`     | One of the kinds above.                                                              |
| `status`   | The HTTP status, when a response came (`http`, `parse`).                             |
| `body`     | The response body: parsed JSON when the response says JSON, else text.               |
| `response` | The `Response`, when one came. Its body has been read.                               |
| `method`   | The request's method.                                                                |
| `url`      | The request's URL, query string included.                                            |
| `cause`    | The original error (from `fetch` or `JSON.parse`), when there is one.                |
| `message`  | A sentence that names the request, e.g. `Request GET /users/9 failed with HTTP 404.` |

`isApiError(error, kind?)` checks for one, of a kind if given. Both take a type for the body:

```ts
import { isApiError } from "@js-stack/api";

try {
  await api({ path: "/orders", method: "POST", body: order });
} catch (error) {
  if (isApiError<{ message: string }>(error, "http")) {
    const text = error.body?.message;
    show(error.status === 409 ? "Already ordered" : text);
  } else if (isApiError(error, "timeout")) {
    show("The server is slow, try again.");
  } else {
    throw error;
  }
}
```

## Auth: `@js-stack/api/auth`

On the docs site: https://vie-stack.github.io/api/auth

`createAuth(options)` makes the `auth` of a client. Your app keeps the tokens where it wants
(memory, `localStorage`, a secure store); auth only asks for them.

```ts
import { createApiClient } from "@js-stack/api";
import { createAuth } from "@js-stack/api/auth";

const auth = createAuth({
  getToken: () => localStorage.getItem("token"),
  refreshToken: async () => {
    const res = await api<{ token: string }>({
      path: "/auth/refresh",
      method: "POST",
      body: { refresh: localStorage.getItem("refresh") },
      auth: false, // the refresh call itself: no auth
    });
    localStorage.setItem("token", res.token);
  },
  onAuthError: () => logout(),
});

export const api = createApiClient({
  baseUrl: "https://api.example.com",
  auth,
});
```

What happens:

1. Each request reads `getToken()` and sends `Authorization: Bearer <token>` (no header when there
   is no token).
2. A request that gets a 401 asks for a refresh. While one is in flight, every other 401 waits for
   that same one: `refreshToken` is called once, however many requests failed together.
3. When it worked, each waiting request is sent again with the new token, once. A second 401
   rejects.
4. When it failed (rejected, or resolved `false`), `onAuthError` is called once and every waiting
   request rejects with its 401 `ApiError`.
5. A request that starts while a refresh is in flight waits for it, then goes out with the new
   token.
6. A 401 that comes after another request already refreshed the token is sent again with the new
   token, without another refresh.

The refresh request must not wait for itself. Send it with `auth: false`, or through a client
without auth. A request that `refreshToken` starts synchronously (before its first `await`) is
recognised and never triggers another refresh, but a request it starts later is not.

### Options

| Option         | What it is                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------------- |
| `getToken`     | Returns the current token (or a promise of it). `null`, `undefined` or `""`: no header.            |
| `refreshToken` | Gets a new token and stores it where `getToken` reads it. Reject or resolve `false` when it fails. |
| `onAuthError`  | Called once per failed refresh, with its error: log the user out here.                             |
| `scheme`       | The word before the token. Default `Bearer`; `""` sends the token alone.                           |
| `header`       | The header. Default `Authorization`.                                                               |
| `headers`      | `(token) => headers`, for any other scheme. Replaces `scheme` and `header`.                        |
| `isAuthError`  | Which errors mean the token is not valid. Default: kind `http` with status 401.                    |

Without `refreshToken`, a 401 calls `onAuthError` and rejects.

Other schemes:

```ts
// Authorization: Token abc
createAuth({ getToken, scheme: "Token" });

// X-Auth: abc
createAuth({ getToken, scheme: "", header: "X-Auth" });

// Any headers
createAuth({
  getToken,
  headers: (token) => ({ "X-Api-Key": token, "X-Device": id }),
});

// The server says 419 for an expired session
const isAuthError = (e: ApiError) => e.status === 419;
createAuth({ getToken, refreshToken, isAuthError });
```

The object also has `refresh()`, which refreshes now (or joins the refresh in flight) and resolves
`true` or `false`.

Any object with a `run(send)` method can be a client's `auth` (the `ApiAuth` type): `run` calls
`send(headers)` to send the request with those headers, and may call it again.

## Solid: `@js-stack/api/solid`

On the docs site: https://vie-stack.github.io/api/solid

Hooks on `@tanstack/solid-query` 6 (the version for Solid 2). Put a `QueryClientProvider` above
them, or pass `queryClient`.

### `useFetchData`

```tsx
import { useFetchData } from "@js-stack/api/solid";
import { api } from "./api";

function UserCard(props: { id: number }) {
  const user = useFetchData<User>({
    apiConfig: () => ({ path: `/users/${props.id}` }),
    queryOptions: { staleTime: 60000 },
    client: api,
  });
  return (
    <Show when={user.data} fallback={<p>Loading…</p>}>
      {(u) => <p>{u().name}</p>}
    </Show>
  );
}
```

| Option         | What it is                                                                                                                   |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `apiConfig`    | The request, or an accessor of it. With an accessor the query follows it: a new config is a new query key and a new request. |
| `queryOptions` | Options of `useQuery` (`enabled`, `staleTime`, `select`, ...) but `queryFn`, or an accessor of them. `queryKey` is optional. |
| `client`       | The client that sends the request. Default: `fetchApi`.                                                                      |
| `queryClient`  | An accessor of the `QueryClient`. Default: the provider's.                                                                   |

It returns what `useQuery` returns; `error` is an `ApiError`.

- **Query key**: `queryOptions.queryKey`, else `apiQueryKey(config)`:
  `[url, { method, params, body }]`, where `url` is `url`, or `baseUrl` and `path` joined. The
  client's `baseUrl` and the headers are not part of it.
- **Cancellation**: the query's `signal` is passed to the request, so a cancelled query (a new key,
  an unmounted component, `cancelQueries`) aborts it.

Invalidating every query of a URL, whatever its params:

```ts
queryClient.invalidateQueries({ queryKey: ["/users"] });
```

### `useMutateData`

```tsx
import { useMutateData } from "@js-stack/api/solid";

const save = useMutateData<User, Partial<User>>({
  apiConfig: { path: "/me", method: "PATCH" },
  mutationOptions: {
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/me"] });
    },
  },
  client: api,
});

await save.mutate({ name: "An" }); // PATCH /me with the JSON body
```

`apiConfig` is a config (the variables of `mutate` become its `body`) or a function of the
variables that returns the whole config:

```ts
const remove = useMutateData<void, number>({
  apiConfig: (id) => ({ path: `/items/${id}`, method: "DELETE" }),
  client: api,
});
```

`mutationOptions` takes the options of `useMutation` but `mutationFn`, or an accessor of them.

### `createApiHooks`

Both hooks bound to one client, so components do not pass `client`:

```ts
// api.ts
export const api = createApiClient({ baseUrl, auth });
export const { useFetchData, useMutateData } = createApiHooks(api);
```

## Other frameworks

The core knows nothing of any framework. An integration calls a client with the signal its
library gives and keys the cache by `apiQueryKey`, as `@js-stack/api/solid` does. Without one,
the same works by hand with any query library whose query function gets a signal:

```ts
const config = { path: `/users/${id}` };
const options = {
  queryKey: [config.path, { method: "GET" }],
  queryFn: ({ signal }) => api(config, { signal }),
};
```

A new integration is a new subpath next to `./solid`; the core and `./auth` stay as they are.

## Runtimes and old TV engines

The core and `./auth` use only `fetch`, `AbortController`, `Response`, `setTimeout` and
`encodeURIComponent`: browsers, Node 18 and later, Deno, Bun and web workers have them all. The
tests run them on Node's own `fetch` against a real HTTP server, and on a fake `fetch`.

The built files run on Chromium 68 (webOS and Tizen TVs): the build lowers newer syntax, and the
code calls no built-in newer than Chromium 68 (`pnpm legacy` checks both). `fetch` with
`AbortController` is in Chromium 66 and later.

`@tanstack/solid-query` and its `@tanstack/query-core` ship newer syntax (`?.`, `??`): an app for
old engines builds them with its own target (`microFederation({ preset: "tv" })` of
`@js-stack/micro/vite` does).

## Limits

- No retries other than the one after a refresh: use your query library's `retry`, or wrap the
  client.
- No upload or download progress: `fetch` has none. Use `responseType: "raw"` to read the body as
  a stream yourself.
- A `ReadableStream` body cannot be sent twice, so a request with one cannot be retried after a
  refresh.
- With `responseType: "raw"`, the timeout and the signal stop applying once the response has come.
- The `body` type of an `ApiError` (`ApiError<B>`) is not checked at run time.
- `@tanstack/solid-query` 6 is a release candidate today; the peer range follows it.

## License

Dual licensed: [AGPL-3.0-only](LICENSE) for everyone, or a commercial license for those who cannot
meet the AGPL-3.0's terms (for example in a closed-source app or service). See
[COMMERCIAL-LICENSE.md](https://github.com/vie-stack/stack/blob/main/COMMERCIAL-LICENSE.md).
