/**
 * Lets one tap through, then ignores more for `ms`. Shared by all Done buttons: a finished row
 * leaves the list and the next one slides under the finger, so a quick double tap would
 * otherwise complete the wrong quest.
 */
export function tapGuard(ms: number, now: () => number = Date.now): () => boolean {
  let last = -Infinity;
  return () => {
    const t = now();
    if (t - last < ms) return false;
    last = t;
    return true;
  };
}
