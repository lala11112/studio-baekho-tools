import { useEffect, useState } from 'react';

/** "1분 12초" (or "12초"). Pure formatter, shared by the progress view and tests. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000)), minutes = Math.floor(total / 60), seconds = total % 60;
  if (minutes >= 60) return `${Math.floor(minutes / 60)}시간 ${minutes % 60}분`;
  return minutes ? `${minutes}분 ${seconds}초` : `${seconds}초`;
}

/**
 * Elapsed time since a task started. Owns its own 1s timer so a running task re-renders only this
 * word, not the whole studio.
 */
export function ElapsedTime({ since, title }: { since: string; title?: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <span title={title}>{formatElapsed(now - new Date(since).getTime())}</span>;
}
