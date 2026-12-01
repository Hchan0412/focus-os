const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

const durationToken =
  /(\d+(?:\.\d+)?)\s*(天|日|days?|個?小時|鐘頭|時|hrs?|hours?|mins?|minutes?|分鐘|分)/gi;

function unitMinutes(unit: string) {
  const normalized = unit.toLocaleLowerCase("en");
  if (/^(天|日|day|days)$/.test(normalized)) return MINUTES_PER_DAY;
  if (/^(個?小時|鐘頭|時|hr|hrs|hour|hours)$/.test(normalized))
    return MINUTES_PER_HOUR;
  return 1;
}

/**
 * Formats an internally precise minute value with the largest useful unit.
 * The output stays exact, so 1,500 minutes becomes "1 天 1 小時".
 */
export function formatDuration(value: number) {
  const minutes = Math.max(0, Math.round(value));
  if (minutes === 0) return "0 分鐘";
  if (minutes < MINUTES_PER_HOUR) return `${minutes} 分鐘`;

  const days = Math.floor(minutes / MINUTES_PER_DAY);
  const afterDays = minutes % MINUTES_PER_DAY;
  const hours = Math.floor(afterDays / MINUTES_PER_HOUR);
  const remainingMinutes = afterDays % MINUTES_PER_HOUR;
  const parts: string[] = [];

  if (days > 0) parts.push(`${days} 天`);
  if (hours > 0) parts.push(`${hours} 小時`);
  if (remainingMinutes > 0) parts.push(`${remainingMinutes} 分鐘`);
  return parts.join(" ");
}

/**
 * Parses a human duration while the API and database continue to use minutes.
 * A bare number is treated as minutes for compatibility with existing data.
 */
export function parseDurationMinutes(value: string): {
  minutes: number | null;
  error: string | null;
} {
  const normalized = value.normalize("NFKC").trim().toLocaleLowerCase("en");
  if (!normalized) return { minutes: null, error: null };
  if (/^\d+(?:\.\d+)?$/.test(normalized)) {
    return { minutes: Math.round(Number(normalized)), error: null };
  }

  durationToken.lastIndex = 0;
  let total = 0;
  let matchedLength = 0;
  let match: RegExpExecArray | null = durationToken.exec(normalized);
  while (match) {
    const gap = normalized.slice(matchedLength, match.index);
    if (gap.trim() && !/^(?:and|及|又)$/.test(gap.trim())) break;
    total += Number(match[1]) * unitMinutes(match[2]);
    matchedLength = durationToken.lastIndex;
    match = durationToken.exec(normalized);
  }

  if (
    matchedLength === 0 ||
    normalized.slice(matchedLength).trim() ||
    !Number.isFinite(total)
  ) {
    return {
      minutes: null,
      error: "請輸入例如「45 分鐘」、「2 小時」或「1 天 1 小時」。",
    };
  }

  return { minutes: Math.round(total), error: null };
}
