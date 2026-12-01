import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { checkModelHealth, type HealthResult } from "@/lib/simulation.functions";

/** The Space's own health reply, shared across pages. No fallback values: missing means unknown. */
export function useModelHealth() {
  const runHealth = useServerFn(checkModelHealth);
  return useQuery({
    queryKey: ["model-health"],
    queryFn: () => runHealth(),
    staleTime: 60_000,
    retry: false,
  });
}

/** Calibration length as reported by the model, e.g. "1 min" or "7.5 min"; null when unknown. */
export function calibrationLabel(h: HealthResult | undefined): string | null {
  if (h?.ok !== true || h.calibration_minutes == null) return null;
  return `${Math.round(h.calibration_minutes * 10) / 10} min`;
}
