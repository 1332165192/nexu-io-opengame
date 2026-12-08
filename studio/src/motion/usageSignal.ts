import { useEffect, useRef } from 'react';

/** Fired after an action that spends credits was accepted or finished, so the header quota can be read again. */
export const USAGE_CHANGED_EVENT = 'motion:usage-changed';
/** Bursts of usage signals (a batch of generations, a run that ends right after it starts) collapse into one read. */
export const USAGE_REFRESH_DELAY_MS = 800;

type JobState = { id: string; state: string };
const pending = (state: string | undefined) => state === 'queued' || state === 'running';

/** True when a generation that was queued or running in `previous` has now settled (completed, failed or cancelled). */
export function generationsSettled(previous: readonly JobState[], next: readonly JobState[]): boolean {
  const before = new Map(previous.map(job => [job.id, job.state]));
  return next.some(job => pending(before.get(job.id)) && !pending(job.state));
}

export function notifyUsageChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(USAGE_CHANGED_EVENT));
}

/**
 * Calls `refresh` once, shortly after the last usage signal, while `enabled`.
 * The caller decides what a refresh reads (the header asks for billing so quota and balance are current).
 */
export function useUsageRefresh(enabled: boolean, refresh: () => unknown, delayMs = USAGE_REFRESH_DELAY_MS): void {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onUsage = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; void latest.current(); }, delayMs);
    };
    window.addEventListener(USAGE_CHANGED_EVENT, onUsage);
    return () => {
      window.removeEventListener(USAGE_CHANGED_EVENT, onUsage);
      if (timer !== null) clearTimeout(timer);
    };
  }, [enabled, delayMs]);
}
