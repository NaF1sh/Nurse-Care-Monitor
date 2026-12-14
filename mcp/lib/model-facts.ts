// Documented facts about the deployed stress model, each with its source in this repository.
// Nothing here is measured at call time; live values come from the Space's own health reply.
import { MODEL_SPACE_ID } from "./config";

export const MODEL_FACTS = {
  space_id: MODEL_SPACE_ID,
  gradio_functions: ["health", "predict", "reset_subject"],
  functions_used_by_mcp: ["health"],
  engine:
    "Classical feature pipeline: stacked classifiers for the high-stress probability plus a 200-tree IsolationForest for out-of-distribution (OOD) flags.",
  output_states:
    "Binary NORMAL or ALERT (sustained high-stress alarm, shown as High). The website maps ALERT and HIGH_STRESS to high.",
  decision_logic: {
    enter_threshold: 0.13,
    clear_threshold: 0.05,
    ema_weight_new: 0.3,
    consecutive_high_updates_to_alert: 3,
    alert_cooldown_seconds: 600,
    note: "Enter threshold is the artifact's stored value (not the configured default 0.70). OOD windows update the EMA but skip enter/clear logic.",
  },
  artifact_metadata_claims: {
    pooled_auroc: 0.4982,
    mcc: 0.1466,
    note: "Claims stored in the model artifact, not independently reproduced. An AUROC of about 0.5 means no better than chance at ranking stressed above calm windows.",
  },
  isolated_validation: {
    date: "2026-10-25",
    subjects: 3,
    acknowledged_samples: 11_520,
    failed_requests: 0,
    finding:
      "Returned states differed (elevated subjects ALERT, calm control NORMAL), but the calm control's probability was above the 0.13 enter threshold throughout and ended higher than the elevated subjects'. Its NORMAL state coincided with every control window being out-of-distribution. Reliable stress-versus-calm discrimination was not established.",
  },
  input_distribution_mismatch: {
    acc_magnitude: {
      website_simulation: "about 1.0 (g-scale)",
      training_feature_mean: 64.51,
      training_scale: 4.37,
      standardized_deviation: -14.54,
    },
    temperature_c: {
      website_simulation: "about 36.2 to 36.7 (core-like)",
      training_feature_mean: 32.23,
      training_scale: 2.27,
    },
    consequence:
      "Simulated acceleration sits far outside the training feature distribution (-14.5 scales) and temperature is higher than the training wrist mean, which explains the frequent out-of-distribution flags. No unit conversion has been applied, because the exact training units are not published.",
  },
  clinical_validity:
    "Not clinically validated. Results are experimental model outputs on simulated readings, never a diagnosis or a measure of a nurse's health.",
  sources: [
    "FRESH-SUBJECT-VALIDATION.md (probability and alert logic, artifact metadata, distribution comparison)",
    "src/lib/simulation.functions.ts (Gradio transport, state mapping, health parsing)",
    "drizzle/migrations/0003-0004 (demo band state and history written by the scheduler)",
  ],
} as const;

/** Training feature reference for wrist skin temperature (window mean), used to flag simulated inputs. */
export const TRAINING_TEMP = { mean: 32.2289, scale: 2.2661 } as const;
export const TRAINING_HR = { mean: 85.839, scale: 13.6709 } as const;
export const TRAINING_EDA = { mean: 3.5461, scale: 5.6975 } as const;
