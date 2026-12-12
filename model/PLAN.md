# Stress model v2: plan

## Why a new model (what was wrong with v1)

Found by reading the Space's engine (`Nurse_Stress_Detector_training.py`):

| Problem in v1 | Effect in the demo | Fix in v2 |
|---|---|---|
| ALERT/NORMAL decided on **every 4 Hz reading** | "3 windows in a row" was under a second, so blips triggered ALERT | One decision per 15 s stride, 2 in a row to alert |
| ALERT clears only 0.15 below the threshold | Probabilities sat at 0.50 to 0.60, so ALERT almost never cleared | Clears 0.10 below, for 2 decisions in a row |
| 10-minute cooldown | A second Raise stress did nothing | 2 minutes (configurable) |
| Probability barely changed (calm 54%, stressed 60%) | Model could not tell calm from stressed on our bands | Features are only *changes from the nurse's own baseline* (z-scores, slopes, skin responses), no absolute levels |
| Calibration 7.5 min | Long wait before the first result | 5 min (the website reads this from `/health`) |

Still binary: NORMAL vs ALERT (= sustained high stress). The website shows ALERT as **High** everywhere
(prediction mapping, Ward now, Live bands, alerts, chatbot; commit f79417f). The model never outputs
"moderate"; on the dashboard, Limited/amber comes from workload plus stress, not from a model label.

### Review fixes (after an external review)
- Unreliable readings (out-of-distribution guard) need **stronger evidence both ways**: to raise ALERT the
  probability must exceed the threshold plus 15% of the headroom above it (always reachable, even for a
  0.86 threshold), and to clear it must fall below 85% of the normal clear level. (Freezing the state was tried first, but the guard flags the
  simulated bands as atypical, so nothing could ever alert or clear.)
- A gap longer than 5 s in live readings restarts the 60 s window instead of joining data across the gap.
- Every setting that affects features (`iqr_floor`, `z_clip`, sampling, window, calibration) is restored
  from the trained artifact.
- About 20% of nurses are held out completely; model choice and threshold use only the others, and the
  held-out score is the one to report.
- The demo check now requires: no ALERT while calm, ALERT during the stress period, NORMAL at the end.
- Calibration assumes the nurse is calm for the first 5 minutes; the website's simulated bands always do.

### First Kaggle run failed (fixed)
Real data: 9.6 M rows, 15 nurses, **75% of rows labelled high (2)**, and most recordings are one label
throughout. v2.0 calibrated each session on its own first 5 minutes and skipped sessions that started
stressed, so 161 of 209 sessions were dropped and only 0.1% of windows were HIGH; a CV fold then had one
class and LogisticRegression stopped.

Now:
- **Baseline:** every session is compared with the nurse's most recent *earlier* calm data (label 0, from
  before that session): causal, and the same rule for calm and stressed sessions, so the baseline source
  cannot give the label away (the notebook stops if it ever does). Sessions before a nurse's first calm
  recording are skipped and counted.
- **Diagnostics** at every stage: labels per nurse, label share before/after resampling, session lengths and
  label mix, skip reasons, windows per nurse and class.
- **Fail fast** before training: at least 200 windows and 4 nurses per class, a held-out nurse group with
  both classes (at least 50 each), and every cross-validation fold must contain both classes, or the
  notebook stops with the counts. Folds are never skipped and no samples are invented.
- **Class-aware, nurse-grouped splits:** StratifiedGroupKFold for both the held-out group and the folds.
- **Train-only nurses:** nurses with fewer than 20 windows of either class (in the real data 15, F5, BG and
  others are almost always high) stay in every training set but are never test nurses, because calm vs
  stressed cannot be scored for someone who is never calm. Scores use testable nurses only.
- The notebook reports how often the reliability guard fires on the simulated demo band.

## Files (folder `model/`)

- `stress_engine.py`: shared features + the live engine. **Same file** for training and for the Space.
- `NurseCare_Stress_Model_v2.ipynb`: training notebook (Kaggle, CPU, about 10 to 20 min).
- `build_notebook.py`: regenerates the notebook from `stress_engine.py` after edits.

## Steps

1. **Kaggle:** New Notebook, then File, Import notebook, and pick `NurseCare_Stress_Model_v2.ipynb`.
   Add your dataset (`nafisshakir/nursecare-stress-training-dataset`). `DATA_PATH` in cell 2 is already set to
   `/kaggle/input/datasets/nafisshakir/nursecare-stress-training-dataset/merged_data.csv`; check it matches the
   Input panel. **Run all**. If it stops with "Not enough data" or "Fold lacks a class", send the printed tables.
2. **Read the results (section 5):** use the **HELD-OUT** line. Good signs are `roc_auc` 0.75 or more and a
   clear gap between `mean_p_normal` and `mean_p_high`. Section 7 must print `DEMO CHECK: PASSED`. Section 7 must print
   `Raised ALERT during stress: True | back to NORMAL at the end: True`.
   If not, see "If results are weak" below. **Do not upload a model that fails section 7.**
3. **Download** `stress_model_v2.joblib` and `stress_engine.py` from the Output panel.
4. **Hugging Face Space** (needs the owner's login):
   - Upload both files; keep the old model for rollback.
   - In `app.py` change the import to `from stress_engine import ClassicalStressInferenceEngine, CFG`
     and put `"stress_model_v2.joblib"` first in the `MODEL_PATH` list.
   - Set `requirements.txt` versions to the ones printed in the last cell.
   - Commit, wait for "Running", open the health endpoint: `calibration_minutes` should be 5.
5. **Website:** in Supabase SQL, `update public.demo_band_state set subject_id = null;`
   First results after about 6 minutes. Then test on Live bands: Raise stress on Salma, expect High
   within about 2 to 3 minutes; Send to rest, expect Normal within about 5 to 7 minutes.
6. **Rollback** if anything breaks: restore the old import and model order in `app.py`.

## If results are weak

- Per-nurse table shows some nurses near 0.5: their labels may not match their signals. Try
  `HIGH_FRACTION = 0.7` (only clearly stressed windows count as HIGH).
- Many sessions skipped: lower `MAX_CALIB_HIGH` is stricter; raise `MAX_GAP_S` to 120 if recordings have gaps.
- Too many false alerts live: raise `persistence_windows` to 3 in `Config`.
- Slow to clear: raise `clear_margin` is stricter, so lower it to 0.05.

## Honest limits (say these if judges ask)

- Tested end to end on synthetic data only (it runs, saves, loads in a fresh process, passes the
  demo check, restarts windows after gaps and holds state on unreliable readings). Accuracy on the real dataset is only known after step 2.
- The dataset's labels are per period, not per minute, so window labels are approximate.
- The demo bands are simulated; a stress level is a model estimate, not a diagnosis.
- After the hackathon: fine-tune per hospital with real band data and one-tap stress check-ins.
