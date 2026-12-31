import { createSignal, onSettled, Show } from "solid-js";
import type { More } from "./More";

/** The props the host passes. `onReady` tells the host (and hot-update) that the mini app works. */
export interface HelloProps {
  who?: string;
  onReady?: () => void;
}

// Set by the release script of the example host (examples/host/scripts/release.mjs): the version
// this build shows, and a "broken" build that never reports ready (to show a rollback).
const VERSION = import.meta.env.VITE_HELLO_VERSION || "dev";
const BROKEN = import.meta.env.VITE_HELLO_BROKEN === "1";

/** The mini app's screen: a greeting and a counter, so you can see it is live. */
export function Hello(props: HelloProps) {
  const [count, setCount] = createSignal(0);
  const [more, setMore] = createSignal<{ View?: typeof More; error?: string }>({});
  // A file of its own in most builds. When it does not load, the screen goes on, and the next press asks again.
  const loadMore = () =>
    import("./More").then(
      (m) => setMore({ View: m.More }),
      (error) => setMore({ error: String(error && error.message) }),
    );
  onSettled(() => {
    if (!BROKEN && props.onReady) props.onReady();
  });
  return (
    <section class="hello" data-version={VERSION}>
      <h2>Hello, {props.who || "TV"}!</h2>
      <p>
        This screen comes from the hello mini app <b class="version">v{VERSION}</b>, loaded at runtime from its
        mf-manifest.json.
      </p>
      <button onClick={() => setCount((c) => c + 1)}>Pressed {count()} times</button>
      <button class="load-more" onClick={loadMore}>
        More
      </button>
      <Show when={more().View} keyed>
        {(View) => <View version={VERSION} />}
      </Show>
      <Show when={more().error}>
        <p class="more-error">More did not load: {more().error}</p>
      </Show>
    </section>
  );
}
