export type TimedInterval = {
  startsAt: string;
  endsAt: string;
};

type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function zonedParts(date: Date, timezone: string): ZonedParts {
  const values = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .filter(({ type }) => type !== "literal")
      .map(({ type, value }) => [type, Number(value)]),
  );
  return values as ZonedParts;
}

function partsAsUtc(parts: ZonedParts) {
  return Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
}

function timezoneOffsetAt(timestamp: number, timezone: string) {
  return partsAsUtc(zonedParts(new Date(timestamp), timezone)) - timestamp;
}

export function formatDateInTimeZone(date: Date, timezone: string) {
  const parts = zonedParts(date, timezone);
  return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(
    2,
    "0",
  )}-${String(parts.day).padStart(2, "0")}`;
}

export function isoToLocalTime(value: string, timezone: string) {
  const parts = zonedParts(new Date(value), timezone);
  return `${String(parts.hour).padStart(2, "0")}:${String(
    parts.minute,
  ).padStart(2, "0")}`;
}

export function localDateTimeToIso(
  localDate: string,
  localTime: string,
  timezone: string,
) {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate);
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(localTime);
  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  )
    return null;

  const desired = Date.UTC(year, month - 1, day, hour, minute);
  let candidate = desired;
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      candidate = desired - timezoneOffsetAt(candidate, timezone);
    }
    const actual = zonedParts(new Date(candidate), timezone);
    if (
      actual.year !== year ||
      actual.month !== month ||
      actual.day !== day ||
      actual.hour !== hour ||
      actual.minute !== minute
    )
      return null;
  } catch {
    return null;
  }
  return new Date(candidate).toISOString();
}

export function mergeTimedIntervals(
  intervals: readonly TimedInterval[],
): TimedInterval[] {
  const ordered = intervals
    .map((interval) => ({
      startsAt: Date.parse(interval.startsAt),
      endsAt: Date.parse(interval.endsAt),
    }))
    .filter(
      ({ startsAt, endsAt }) =>
        Number.isFinite(startsAt) &&
        Number.isFinite(endsAt) &&
        endsAt > startsAt,
    )
    .sort((left, right) => left.startsAt - right.startsAt);
  const merged: Array<{ startsAt: number; endsAt: number }> = [];
  for (const interval of ordered) {
    const previous = merged.at(-1);
    if (previous && interval.startsAt <= previous.endsAt) {
      previous.endsAt = Math.max(previous.endsAt, interval.endsAt);
    } else {
      merged.push({ ...interval });
    }
  }
  return merged.map(({ startsAt, endsAt }) => ({
    startsAt: new Date(startsAt).toISOString(),
    endsAt: new Date(endsAt).toISOString(),
  }));
}

export function subtractTimedIntervals(
  windows: readonly TimedInterval[],
  busyIntervals: readonly TimedInterval[],
) {
  const normalizedWindows = mergeTimedIntervals(windows).map((window) => ({
    startsAt: Date.parse(window.startsAt),
    endsAt: Date.parse(window.endsAt),
  }));
  const normalizedBusy = mergeTimedIntervals(busyIntervals).map((interval) => ({
    startsAt: Date.parse(interval.startsAt),
    endsAt: Date.parse(interval.endsAt),
  }));
  const free: TimedInterval[] = [];

  for (const window of normalizedWindows) {
    let cursor = window.startsAt;
    for (const busy of normalizedBusy) {
      if (busy.endsAt <= cursor) continue;
      if (busy.startsAt >= window.endsAt) break;
      if (busy.startsAt > cursor)
        free.push({
          startsAt: new Date(cursor).toISOString(),
          endsAt: new Date(
            Math.min(busy.startsAt, window.endsAt),
          ).toISOString(),
        });
      cursor = Math.max(cursor, busy.endsAt);
      if (cursor >= window.endsAt) break;
    }
    if (cursor < window.endsAt)
      free.push({
        startsAt: new Date(cursor).toISOString(),
        endsAt: new Date(window.endsAt).toISOString(),
      });
  }
  return free;
}

export function unionMinutes(intervals: readonly TimedInterval[]) {
  return Math.round(
    mergeTimedIntervals(intervals).reduce(
      (total, interval) =>
        total + Date.parse(interval.endsAt) - Date.parse(interval.startsAt),
      0,
    ) / 60_000,
  );
}

export function overlapMinutes(
  left: readonly TimedInterval[],
  right: readonly TimedInterval[],
) {
  const leftMerged = mergeTimedIntervals(left).map((interval) => ({
    startsAt: Date.parse(interval.startsAt),
    endsAt: Date.parse(interval.endsAt),
  }));
  const rightMerged = mergeTimedIntervals(right).map((interval) => ({
    startsAt: Date.parse(interval.startsAt),
    endsAt: Date.parse(interval.endsAt),
  }));
  let total = 0;
  for (const first of leftMerged) {
    for (const second of rightMerged) {
      total += Math.max(
        0,
        Math.min(first.endsAt, second.endsAt) -
          Math.max(first.startsAt, second.startsAt),
      );
    }
  }
  return Math.round(total / 60_000);
}

export function netWindowMinutes(
  windows: readonly TimedInterval[],
  busyIntervals: readonly TimedInterval[],
) {
  return Math.max(
    0,
    unionMinutes(windows) - overlapMinutes(windows, busyIntervals),
  );
}

function addLocalDays(localDate: string, days: number) {
  const [year, month, day] = localDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

export type CalendarDerivedCapacity = {
  localDate: string;
  freeWindows: TimedInterval[];
  effectiveMinutes: number;
};

/**
 * Calendar capacity treats any unblocked part of the local day as open time.
 * This is the stable projection used for deadline risk, not the current
 * recommendation window.
 */
export function calendarDerivedCapacity(input: {
  localDate: string;
  timezone: string;
  now: Date;
  busyIntervals: readonly TimedInterval[];
}): CalendarDerivedCapacity {
  const today = formatDateInTimeZone(input.now, input.timezone);
  if (input.localDate < today)
    return {
      localDate: input.localDate,
      freeWindows: [],
      effectiveMinutes: 0,
    };

  const dayStart = localDateTimeToIso(input.localDate, "00:00", input.timezone);
  const dayEnd = localDateTimeToIso(
    addLocalDays(input.localDate, 1),
    "00:00",
    input.timezone,
  );
  if (!dayStart || !dayEnd)
    return {
      localDate: input.localDate,
      freeWindows: [],
      effectiveMinutes: 0,
    };

  if (Date.parse(dayEnd) <= Date.parse(dayStart))
    return {
      localDate: input.localDate,
      freeWindows: [],
      effectiveMinutes: 0,
    };

  const dayWindow = [
    {
      startsAt: dayStart,
      endsAt: dayEnd,
    },
  ];
  const freeWindows = subtractTimedIntervals(dayWindow, input.busyIntervals);

  return {
    localDate: input.localDate,
    freeWindows,
    effectiveMinutes: unionMinutes(freeWindows),
  };
}

export type CalendarRuntimeAvailability = {
  localDate: string;
  state: "available" | "busy" | "closed";
  availableMinutes: number;
  windowEndsAt: string | null;
  busyUntil: string | null;
  nextBusyAt: string | null;
};

/**
 * Exact current-window guard. This is intentionally separate from the stable
 * decision snapshot so a shorter gap changes only the session duration.
 */
export function calendarRuntimeAvailability(input: {
  timezone: string;
  now: Date;
  busyIntervals: readonly TimedInterval[];
}): CalendarRuntimeAvailability {
  const localDate = formatDateInTimeZone(input.now, input.timezone);
  const dayEnd = localDateTimeToIso(
    addLocalDays(localDate, 1),
    "00:00",
    input.timezone,
  );
  if (!dayEnd)
    return {
      localDate,
      state: "closed",
      availableMinutes: 0,
      windowEndsAt: null,
      busyUntil: null,
      nextBusyAt: null,
    };

  const now = input.now.getTime();
  const busy = mergeTimedIntervals(input.busyIntervals);
  const currentBusy = busy.find(
    (interval) =>
      Date.parse(interval.startsAt) <= now && Date.parse(interval.endsAt) > now,
  );
  if (currentBusy)
    return {
      localDate,
      state: "busy",
      availableMinutes: 0,
      windowEndsAt: null,
      busyUntil: currentBusy.endsAt,
      nextBusyAt: currentBusy.startsAt,
    };

  const nextBusy = busy.find((interval) => Date.parse(interval.startsAt) > now);
  const windowEndsAt = nextBusy?.startsAt ?? dayEnd;
  if (Date.parse(windowEndsAt) <= now)
    return {
      localDate,
      state: "closed",
      availableMinutes: 0,
      windowEndsAt: null,
      busyUntil: null,
      nextBusyAt: nextBusy?.startsAt ?? null,
    };

  const availableMinutes = Math.max(
    0,
    Math.floor((Date.parse(windowEndsAt) - now) / 60_000),
  );
  if (availableMinutes === 0)
    return {
      localDate,
      state: "closed",
      availableMinutes: 0,
      windowEndsAt: null,
      busyUntil: null,
      nextBusyAt: nextBusy?.startsAt ?? null,
    };

  return {
    localDate,
    state: "available",
    availableMinutes,
    windowEndsAt,
    busyUntil: null,
    nextBusyAt: nextBusy?.startsAt ?? null,
  };
}
