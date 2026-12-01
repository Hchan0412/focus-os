export type TimedSessionInterval = {
  startedAt: string;
  endedAt: string | null;
};

function intervalSeconds(interval: TimedSessionInterval, now: number) {
  const startedAt = Date.parse(interval.startedAt);
  const endedAt = interval.endedAt ? Date.parse(interval.endedAt) : now;
  if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt)) return 0;
  return Math.max(0, Math.floor((endedAt - startedAt) / 1_000));
}

export function activeSecondsAt(
  intervals: readonly TimedSessionInterval[],
  now: number,
) {
  return intervals.reduce(
    (total, interval) => total + intervalSeconds(interval, now),
    0,
  );
}

export function longestIntervalSeconds(
  intervals: readonly TimedSessionInterval[],
  now: number,
) {
  return intervals.reduce(
    (maximum, interval) => Math.max(maximum, intervalSeconds(interval, now)),
    0,
  );
}

export function suggestedTimeReached(
  activeSeconds: number,
  suggestedMinutes: number,
) {
  return activeSeconds >= suggestedMinutes * 60;
}

export function formatElapsedSeconds(totalSeconds: number) {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safeSeconds / 3_600);
  const minutes = Math.floor((safeSeconds % 3_600) / 60);
  const seconds = safeSeconds % 60;
  if (hours > 0)
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
