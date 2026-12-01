export type EstimationSample = {
  sessionId: string;
  category: string | null;
  originalEstimateMinutes: number | null;
  actualSeconds: number;
  outcome: "completed" | "partially_completed" | "blocked" | "switched";
  taskStatus: string;
  scopeChanged: boolean;
  finishedAt: string | null;
};

export type ReliableEstimateRatio = {
  sessionId: string;
  category: string;
  finishedAt: string;
  ratio: number;
};

export function reliableEstimateSamples(
  samples: readonly EstimationSample[],
): ReliableEstimateRatio[] {
  return samples
    .filter(
      (sample) =>
        sample.outcome === "completed" &&
        sample.finishedAt !== null &&
        sample.category !== null &&
        sample.category.trim().length > 0 &&
        sample.originalEstimateMinutes !== null &&
        sample.originalEstimateMinutes > 0 &&
        sample.actualSeconds > 0 &&
        sample.taskStatus !== "cancelled" &&
        !sample.scopeChanged,
    )
    .map((sample) => ({
      sessionId: sample.sessionId,
      category: sample.category?.trim().toLocaleLowerCase("zh-Hant") ?? "",
      finishedAt: sample.finishedAt ?? "",
      ratio: sample.actualSeconds / 60 / (sample.originalEstimateMinutes ?? 1),
    }))
    .sort(
      (left, right) =>
        Date.parse(right.finishedAt) - Date.parse(left.finishedAt) ||
        right.sessionId.localeCompare(left.sessionId),
    );
}

export function medianCalibrationFactor(
  ratios: readonly number[],
): number | null {
  if (ratios.length < 5) return null;
  const recent = ratios.slice(0, 20).sort((left, right) => left - right);
  const middle = Math.floor(recent.length / 2);
  const median =
    recent.length % 2 === 0
      ? (recent[middle - 1] + recent[middle]) / 2
      : recent[middle];
  return Math.round(Math.min(3, Math.max(1, median)) * 100) / 100;
}

export function categoryCalibrationFactor(
  samples: readonly EstimationSample[],
  category: string,
) {
  const normalized = category.trim().toLocaleLowerCase("zh-Hant");
  if (!normalized) return null;
  return medianCalibrationFactor(
    reliableEstimateSamples(samples)
      .filter((sample) => sample.category === normalized)
      .map((sample) => sample.ratio),
  );
}
