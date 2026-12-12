// Simulated bands inside an authorized TEST hospital (migration 0009). The always-on band simulation
// is shared; a test hospital links its own test nurse records to band codes. Simulated readings and
// the model's results on them stay in the demo band tables and never become hospital records.

export interface SimulatedBandLink { band_code: string; nurse_id: string; full_name: string; ward: string | null }

export const SIMULATED_LABEL = "Simulated band";
export const SIMULATED_NOTE =
  "Simulated wearable readings (not measurements). The stress level is the AI model's actual output on those simulated readings, not a diagnosis, and it is not stored in this hospital's records.";

/** Band rows for one test hospital: only linked bands, shown under the linked nurse's name and ward. */
export function relabelForHospital<T extends { code: string; name: string; ward: string }>(
  bands: readonly T[],
  links: readonly SimulatedBandLink[],
): (T & { nurse_id: string })[] {
  const byCode = new Map(links.map((l) => [l.band_code, l]));
  return bands.flatMap((b) => {
    const l = byCode.get(b.code);
    return l ? [{ ...b, name: l.full_name, ward: l.ward || b.ward, nurse_id: l.nurse_id }] : [];
  });
}

/** Band codes a test nurse may be linked to: free ones plus the nurse's own current band. */
export function availableBandCodes(allCodes: readonly string[], links: readonly SimulatedBandLink[], nurseId: string): string[] {
  const taken = new Set(links.filter((l) => l.nurse_id !== nurseId).map((l) => l.band_code));
  return allCodes.filter((c) => !taken.has(c));
}
