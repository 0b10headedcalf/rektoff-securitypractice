/** What the hint button knows when deciding whether the next hint unlocks. */
export interface HintContext {
  /** Hints already shown for this level. */
  revealed: number;
  /** Hints the level has. */
  total: number;
  /** Finished submissions for this level that did not pass (compile errors included). */
  failedAttempts: number;
  /** Time since the player opened this level. */
  elapsedMs: number;
  /** The level's estimated time to complete, if it has one. */
  estimatedMs: number | null;
}

/**
 * Decides whether the player may reveal the next hint.
 *
 * Returns null when the next hint is available, or a short sentence telling
 * the player why not yet (shown under the button, e.g. "Unlocks in 2 min").
 * Called every second, so time-based rules update on their own.
 */
export function hintLockReason(ctx: HintContext): string | null {
  if (ctx.revealed >= ctx.total) return "No more hints for this level.";

  // The first hint is always free. Each later hint unlocks after one more
  // failed submission, or after its share of the estimated time, whichever
  // comes first, so stuck players who have not submitted still get help.
  if (ctx.revealed === 0 || ctx.failedAttempts >= ctx.revealed) return null;

  const step = (ctx.estimatedMs ?? FALLBACK_ESTIMATE_MS) / ctx.total;
  const remainingMs = ctx.revealed * step - ctx.elapsedMs;
  if (remainingMs <= 0) return null;

  const minutes = Math.ceil(remainingMs / 60_000);
  return `Next hint unlocks after another submission, or in ${minutes} min.`;
}

/** Used when a level has no estimate. */
const FALLBACK_ESTIMATE_MS = 10 * 60_000;
