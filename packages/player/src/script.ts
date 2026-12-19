// Loading a library from a script tag, once. Not an entry point: hls, shaka and ima import it.

const loading: Record<string, Promise<unknown> | undefined> = {};

/**
 * The library `global()` returns, from the page when it is already there, else from a script tag
 * of `url`, added once however many players ask at the same time. A failed load (offline,
 * blocked) removes its tag and can be tried again.
 */
export function loadScript<T>(url: string, global: () => T | undefined, name: string): Promise<T> {
  const found = global();
  if (found) return Promise.resolve(found);
  const pending =
    loading[url] ||
    (loading[url] = new Promise<T>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url;
      script.async = true;
      script.onload = () => {
        // From now on the global answers.
        loading[url] = undefined;
        const lib = global();
        if (lib) resolve(lib);
        else reject(new Error(`${url} loaded but did not define ${name}`));
      };
      script.onerror = () => {
        loading[url] = undefined;
        script.remove();
        reject(new Error(`${name} did not load from ${url}`));
      };
      document.head.appendChild(script);
    }));
  return pending as Promise<T>;
}
