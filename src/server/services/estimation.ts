import type { SupabaseClient } from "@supabase/supabase-js";
import { databaseProblem } from "@/server/repositories/mutations";

type EstimationProfileRow = {
  category: string;
  sample_count: number;
  factor: number | string;
  calculated_at: string;
};

export async function refreshEstimationProfiles(client: SupabaseClient) {
  const { data, error } = await client.rpc("refresh_estimation_profiles");
  if (error) throw databaseProblem(error);
  const response = data as {
    ok?: boolean;
    profiles?: EstimationProfileRow[];
  };
  return {
    profiles: (response.profiles ?? []).map((profile) => ({
      category: profile.category,
      sampleCount: profile.sample_count,
      factor: Number(profile.factor),
      calculatedAt: profile.calculated_at,
    })),
  };
}

export async function estimateForNewTask(
  client: SupabaseClient,
  input: {
    originalEstimateMin: number | null | undefined;
    category: string | null | undefined;
    fallbackFactor: number;
  },
) {
  if (input.originalEstimateMin == null) return null;
  const category = input.category?.trim().toLocaleLowerCase("zh-Hant");
  let factor = input.fallbackFactor;
  let source: "profile_category" | "profile_default" = "profile_default";
  let sampleCount = 0;
  if (category) {
    const { data, error } = await client
      .from("estimation_profiles")
      .select("sample_count, factor")
      .eq("category", category)
      .maybeSingle();
    if (error) throw databaseProblem(error);
    if (data && data.sample_count >= 5) {
      factor = Number(data.factor);
      source = "profile_category";
      sampleCount = data.sample_count;
    }
  }
  return {
    minutes: Math.ceil(input.originalEstimateMin * factor),
    factor,
    source,
    sampleCount,
  };
}
