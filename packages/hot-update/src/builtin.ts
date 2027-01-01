// Back to the built-in version of a mini app, on the app's own decision:
//
//   import { goBackToBuiltin } from "@js-stack/hot-update/builtin";
//   if (!(await goBackToBuiltin(updates))) location.reload();
import type { HotUpdate } from "./hot-update";

/**
 * Goes back to the built-in version: no stored version of this mini app is run any more, and what only they
 * use is deleted. A check that is running is waited for, so that what it stores goes too.
 *
 * Resolves `true` when the built-in version is what runs in this launch: it runs already, or no version was
 * loaded yet. Resolves `false` when a stored version runs now: it goes on, its files in memory, and the
 * built-in one runs from the next launch (or after a reload of the page).
 *
 * A later check takes what the channel names again, also the version that was dropped: publish the built-in
 * version on the channel, or do not check. Versions marked bad stay so.
 */
export async function goBackToBuiltin(updates: HotUpdate): Promise<boolean> {
  let now = true;
  await updates.edit((state, launch, builtin) => {
    state.active = state.pending = state.partial = state.lastGood = null;
    state.failedStarts = 0;
    state.timedOut = false;
    if (launch.source === "builtin") return;
    if (!builtin) now = false;
    else {
      launch.source = "builtin";
      launch.version = builtin;
      delete launch.applied;
    }
  });
  return now;
}
