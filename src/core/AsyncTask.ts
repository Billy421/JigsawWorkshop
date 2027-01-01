export type ProgressCallback = (completed: number, total: number) => void;

interface SchedulerLike {
  yield?: () => Promise<void>;
}

/**
 * Yields control back to the browser event loop so pending input and repaints
 * (e.g. loading spinner and progress bar updates) can run smoothly during heavy work.
 * Uses `scheduler.yield()` when supported, falling back to `setTimeout(..., 0)`.
 */
export function yieldToMain(): Promise<void> {
  const g = globalThis as typeof globalThis & { scheduler?: SchedulerLike };
  if (g.scheduler && typeof g.scheduler.yield === 'function') {
    return g.scheduler.yield();
  }
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Waits until the browser has painted at least one animation frame so a newly shown
 * loading overlay is guaranteed to be visible on screen before heavy work begins.
 */
export async function waitForPaint(): Promise<void> {
  if (typeof requestAnimationFrame === 'function') {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    });
  }
  await yieldToMain();
}

export interface TaskYielder {
  /** Yields to the main thread if the current slice exceeded the time budget. */
  maybeYield: () => Promise<boolean>;
  /** Resets the current slice deadline (e.g. after an external await). */
  reset: () => void;
}

/**
 * Creates a time-sliced cooperative yielder with a default 40 ms frame budget
 * (safely under the 50 ms long-task threshold).
 */
export function createTaskYielder(budgetMs = 40): TaskYielder {
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let deadline = now() + budgetMs;

  return {
    async maybeYield(): Promise<boolean> {
      if (now() >= deadline) {
        await yieldToMain();
        deadline = now() + budgetMs;
        return true;
      }
      return false;
    },
    reset(): void {
      deadline = now() + budgetMs;
    },
  };
}
