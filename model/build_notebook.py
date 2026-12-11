"""Builds NurseCare_Stress_Model_v2.ipynb from the cells below (and stress_engine.py).
Run:  python model/build_notebook.py        (writes model/NurseCare_Stress_Model_v2.ipynb)
      python model/build_notebook.py --script  (also writes a plain .py for local testing)"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).parent
ENGINE = (HERE / "stress_engine.py").read_text(encoding="utf-8")

CELLS = []
def md(s): CELLS.append(("markdown", s.strip("\n")))
def code(s): CELLS.append(("code", s.strip("\n")))

md("""
# NurseCare stress model v2: train and export for the Hugging Face Space

**Goal:** a binary model (NORMAL vs sustained HIGH stress) that reacts to *changes from a nurse's own
baseline*, plus a fixed live engine, so the Space no longer gets stuck in ALERT.

**Run on Kaggle** (free CPU is enough, about 10 to 20 minutes): add the dataset
*Nurse Stress Prediction Wearable Sensors* (`merged_data.csv`), then **Run all**.

**Output:** `stress_model_v2.joblib` and `stress_engine.py` in `/kaggle/working`. Upload both to the Space
(see the last cell).

Labels in the dataset: 0 = low, 1 = medium, 2 = high stress. Production target: high (2) vs everything else.
""")

md("## 1. Shared engine file\nThe same file is used for training *and* by the Space, so features can never drift apart.")
code("%%writefile stress_engine.py\n" + ENGINE)

code('''
import importlib, json, time, warnings
from pathlib import Path
import numpy as np
import pandas as pd
import joblib
from sklearn.ensemble import HistGradientBoostingClassifier, IsolationForest
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, matthews_corrcoef, roc_auc_score, confusion_matrix
from sklearn.model_selection import GroupKFold, GroupShuffleSplit
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
import stress_engine as se
importlib.reload(se)
warnings.filterwarnings("ignore", category=RuntimeWarning)

# ---- settings -------------------------------------------------------------
DATA_PATH = "/kaggle/input/nurse-stress-prediction-wearable-sensors/merged_data.csv"  # change if your path differs
OUT_DIR = Path("/kaggle/working") if Path("/kaggle/working").exists() else Path(".")
CFG = se.Config(calibration_minutes=5.0, window_seconds=60.0, stride_seconds=15.0)
MAX_GAP_S = 60.0          # a gap longer than this starts a new session (a new shift/recording)
HIGH_FRACTION = 0.5       # a window is HIGH if at least half of its samples are labelled 2
MAX_CALIB_HIGH = 0.5      # skip sessions whose calibration period is mostly high stress
SEED = 42
print("Output folder:", OUT_DIR.resolve())
''')

md("## 2. Load and clean")
code('''
t0 = time.time()
df = pd.read_csv(DATA_PATH, usecols=["X", "Y", "Z", "EDA", "HR", "TEMP", "id", "datetime", "label"])
df = df.rename(columns={"X": "ACC_X", "Y": "ACC_Y", "Z": "ACC_Z"})
df["id"] = df["id"].astype(str).str.strip()
df["datetime"] = pd.to_datetime(df["datetime"], errors="coerce")
if getattr(df["datetime"].dt, "tz", None) is not None:
    df["datetime"] = df["datetime"].dt.tz_convert(None)
df = df.dropna(subset=["datetime", "EDA", "HR", "TEMP", "ACC_X", "ACC_Y", "ACC_Z", "label"])
df = df.sort_values(["id", "datetime"]).reset_index(drop=True)
sig = ["EDA", "HR", "TEMP", "ACC_X", "ACC_Y", "ACC_Z"]
# Forward-filled slow signals on a fast accelerometer clock create consecutive duplicates: drop only those.
dup = (df["id"] == df["id"].shift()) & (df[sig] == df[sig].shift()).all(axis=1)
df = df.loc[~dup].reset_index(drop=True)
# Plausibility filter (sensor glitches).
df = df[(df["HR"].between(30, 220)) & (df["EDA"] >= 0) & (df["TEMP"].between(25, 42))]
print(f"{len(df):,} rows, {df['id'].nunique()} nurses, label counts:\\n{df['label'].value_counts().sort_index()}")
print(f"{time.time()-t0:.0f}s")
''')

md("## 3. Resample to 4 Hz and split into sessions")
code('''
t0 = time.time()
hz = CFG.target_hz
# Unit-safe (pandas may store datetimes in ns or us): bin index = elapsed time // (1 / hz).
df["bin"] = ((df["datetime"] - pd.Timestamp("1970-01-01")) // pd.Timedelta(seconds=1 / hz)).astype("int64")
df["is_high"] = (df["label"] == 2).astype(np.float32)
r = (df.groupby(["id", "bin"], sort=True)
       .agg(EDA=("EDA", "mean"), HR=("HR", "mean"), TEMP=("TEMP", "mean"),
            ACC_X=("ACC_X", "mean"), ACC_Y=("ACC_Y", "mean"), ACC_Z=("ACC_Z", "mean"),
            high=("is_high", "mean"))
       .reset_index())
r["ACC_MAG"] = np.sqrt(r["ACC_X"] ** 2 + r["ACC_Y"] ** 2 + r["ACC_Z"] ** 2)
r["t"] = r["bin"] / hz                                   # seconds
gap = (r["id"] != r["id"].shift()) | (r["t"].diff() > MAX_GAP_S)
r["session"] = gap.cumsum()
del df
print(f"{len(r):,} samples at 4 Hz, {r['session'].nunique():,} sessions, {time.time()-t0:.0f}s")
''')

md("## 4. Windows and features (personal baseline per session, exactly like the live engine)")
code('''
t0 = time.time()
CH = ["EDA", "HR", "TEMP", "ACC_X", "ACC_Y", "ACC_Z", "ACC_MAG"]
n_win, stride = CFG.window_samples, CFG.stride_samples
calib_s = CFG.calibration_minutes * 60
rows, labels, groups, sessions, skipped = [], [], [], [], 0
for sid, g in r.groupby("session", sort=False):
    t = g["t"].to_numpy(); X = g[CH].to_numpy(np.float64); hi = g["high"].to_numpy()
    calib = t < t[0] + calib_s
    if calib.sum() < calib_s * hz * 0.8 or (~calib).sum() < n_win:
        skipped += 1; continue
    if hi[calib].mean() > MAX_CALIB_HIGH:      # no calm baseline in this session
        skipped += 1; continue
    base = se.compute_baseline(X[calib], CFG)
    start = int(np.argmax(~calib))
    for s in range(start, len(X) - n_win + 1, stride):
        if t[s + n_win - 1] - t[s] > CFG.window_seconds * 1.5:   # too many missing samples
            continue
        rows.append(se.window_features(X[s:s + n_win], base, CFG))
        labels.append(int(hi[s:s + n_win].mean() >= HIGH_FRACTION))
        groups.append(g["id"].iat[0]); sessions.append(sid)
if not rows:
    raise RuntimeError("No windows were built: check DATA_PATH, the datetime column and MAX_GAP_S.")
feat = pd.DataFrame(rows)
FEATURES = list(feat.columns)
y = np.array(labels); groups = np.array(groups)
Xf = feat.to_numpy(np.float64); Xf = np.nan_to_num(Xf, nan=0.0, posinf=0.0, neginf=0.0)
print(f"{len(y):,} windows from {len(set(sessions)):,} sessions ({skipped} skipped), "
      f"{y.mean()*100:.1f}% HIGH, {len(FEATURES)} features, {time.time()-t0:.0f}s")
''')

md("""## 5. Leave-nurses-out evaluation (no nurse is in both train and test)
About 20% of nurses are held out completely. Model choice and threshold use cross-validation on the
other nurses only; the held-out nurses give the final, unbiased score.""")
code('''
def make_models():
    return {
        "hgb": HistGradientBoostingClassifier(max_iter=300, learning_rate=0.05, max_leaf_nodes=31,
                                              l2_regularization=1.0, class_weight="balanced", random_state=SEED),
        "logreg": make_pipeline(StandardScaler(), LogisticRegression(C=0.5, class_weight="balanced", max_iter=2000)),
    }

dev_idx, hold_idx = next(GroupShuffleSplit(n_splits=1, test_size=0.2, random_state=SEED).split(Xf, y, groups))
print(f"Development nurses: {len(np.unique(groups[dev_idx]))}, held-out nurses: {sorted(np.unique(groups[hold_idx]))}")
Xd, yd, gd = Xf[dev_idx], y[dev_idx], groups[dev_idx]

n_splits = min(5, len(np.unique(gd)))
oof = {k: np.zeros(len(yd)) for k in make_models()}
for fold, (tr, te) in enumerate(GroupKFold(n_splits=n_splits).split(Xd, yd, gd)):
    for name, m in make_models().items():
        m.fit(Xd[tr], yd[tr]); oof[name][te] = m.predict_proba(Xd[te])[:, 1]
    print(f"fold {fold+1}/{n_splits} done")
oof["ensemble"] = (oof["hgb"] + oof["logreg"]) / 2

def best_threshold(y, p):
    grid = np.linspace(0.2, 0.9, 71)
    scores = [matthews_corrcoef(y, p >= th) for th in grid]
    i = int(np.argmax(scores)); return float(grid[i]), float(scores[i])

report = {}
for name, p in oof.items():
    th, mcc = best_threshold(yd, p)
    report[name] = {"roc_auc": roc_auc_score(yd, p), "pr_auc": average_precision_score(yd, p),
                    "best_mcc": mcc, "threshold": th,
                    "mean_p_normal": float(p[yd == 0].mean()), "mean_p_high": float(p[yd == 1].mean())}
print("Cross-validation on development nurses:")
print(pd.DataFrame(report).T.round(3))
CHOICE = max(report, key=lambda k: report[k]["pr_auc"])
THRESHOLD = report[CHOICE]["threshold"]
print(f"\\nChosen: {CHOICE}, threshold {THRESHOLD:.2f}")

# Final, unbiased check on nurses never used for choosing anything.
dev_models = make_models()
for m in dev_models.values(): m.fit(Xd, yd)
ph = (np.mean([m.predict_proba(Xf[hold_idx])[:, 1] for m in dev_models.values()], axis=0)
      if CHOICE == "ensemble" else dev_models[CHOICE].predict_proba(Xf[hold_idx])[:, 1])
yh = y[hold_idx]
two = len(np.unique(yh)) == 2
HOLDOUT = {"roc_auc": float(roc_auc_score(yh, ph)) if two else float("nan"),
           "pr_auc": float(average_precision_score(yh, ph)) if two else float("nan"),
           "mcc_at_threshold": float(matthews_corrcoef(yh, ph >= THRESHOLD)),
           "mean_p_normal": float(ph[yh == 0].mean()) if (yh == 0).any() else float("nan"),
           "mean_p_high": float(ph[yh == 1].mean()) if (yh == 1).any() else float("nan")}
print("\\nHELD-OUT nurses (report these numbers):", {k: round(v, 3) for k, v in HOLDOUT.items()})
print("Confusion matrix (rows = true NORMAL/HIGH):\\n", confusion_matrix(yh, ph >= THRESHOLD))
''')

md("""
**How to read this:** `roc_auc` above about 0.75 and a clear gap between `mean_p_normal` and `mean_p_high`
(for example 0.25 vs 0.65) mean the model separates calm from stressed. The old model's probabilities sat
around 0.5 to 0.6 for everyone, which is why it could not tell them apart in the demo.
""")
code('''
per_nurse = []
for g_ in np.unique(gd):
    m = gd == g_
    if len(np.unique(yd[m])) == 2:
        per_nurse.append({"nurse": g_, "windows": int(m.sum()), "high_%": round(100 * yd[m].mean(), 1),
                          "roc_auc": round(roc_auc_score(yd[m], oof[CHOICE][m]), 3)})
print(pd.DataFrame(per_nurse).sort_values("roc_auc").to_string(index=False))
''')

md("## 6. Train the final model on all nurses and save the artifact")
code('''
final = make_models()
for m in final.values(): m.fit(Xf, y)

model = final[CHOICE] if CHOICE != "ensemble" else se.AveragedModel(final.values())
ood = make_pipeline(StandardScaler(), IsolationForest(n_estimators=200, contamination=0.01, random_state=SEED)).fit(Xf)

artifact = {
    "version": 2, "model": model, "feature_names": FEATURES, "threshold": THRESHOLD, "ood_guard": ood,
    "config": se.config_dict(CFG), "trained_at": pd.Timestamp.now("UTC").isoformat(),
    "metrics": {k: {kk: float(vv) for kk, vv in v.items()} for k, v in report.items()}, "holdout": HOLDOUT, "choice": CHOICE,
    "label_definition": "HIGH = at least 50% of a 60 s window labelled 2 (high stress); else NORMAL",
}
ART = OUT_DIR / "stress_model_v2.joblib"
joblib.dump(artifact, ART, compress=3)
print("Saved", ART, f"({ART.stat().st_size/1e6:.1f} MB)")
''')

md("""
## 7. Demo check: does the live engine go NORMAL -> ALERT -> NORMAL?
This feeds the engine a stream like the website's simulated band (5 min calm calibration, calm, then a
stress period, then rest) and prints the state each minute. It should raise ALERT within a few minutes of
the stress starting and clear within a few minutes of it ending.
""")
code('''
def demo_stream(minutes_calm=8, minutes_stress=8, minutes_rest=12, hr0=74.0, eda0=4.5, temp0=36.4, seed=1):
    rng = np.random.default_rng(seed); out = []
    total = (minutes_calm + minutes_stress + minutes_rest) * 60 * 4
    start = pd.Timestamp("2026-12-11T08:00:00Z")
    for i in range(total):
        sec = i / 4; m = sec / 60
        if m < minutes_calm: ramp = 0.0
        elif m < minutes_calm + minutes_stress: ramp = min(1.0, m - minutes_calm)
        else: ramp = max(0.0, 1.0 - (m - minutes_calm - minutes_stress) / 5)   # 5-minute recovery
        wave = lambda p: np.sin(2 * np.pi * sec / p)
        scr = np.exp(-((sec % (12 if ramp > 0 else 35)) / 2.5)) * (0.3 + 0.9 * ramp)
        mov = 0.045 + 0.055 * ramp
        out.append((start + pd.Timedelta(seconds=sec), dict(
            hr=hr0 + 22 * ramp + (2.4 - 0.8 * ramp) * wave(6) + 2 * wave(47) + rng.normal(0, 0.6),
            eda=eda0 + 2.2 * ramp + 0.18 * wave(65) + (0.18 + 0.65 * ramp) * scr + rng.normal(0, 0.02),
            temp=temp0 - 0.35 * ramp + 0.07 * wave(120) + rng.normal(0, 0.01),
            acc_x=mov * wave(3) + rng.normal(0, 0.02), acc_y=mov * wave(4.1) + rng.normal(0, 0.02),
            acc_z=1.0 + mov * wave(5.3) + rng.normal(0, 0.02))))
    return out

engine = se.ClassicalStressInferenceEngine(str(ART), se.Config(**{k: v for k, v in se.config_dict(CFG).items()}))
last_min, timeline = -1, []
for ts, v in demo_stream():
    res = engine.update_subject("demo", ts.to_pydatetime(), **v)
    minute = int((ts - pd.Timestamp("2026-12-11T08:00:00Z")).total_seconds() // 60)
    if minute != last_min:
        last_min = minute
        timeline.append((minute, res.get("calibration_status"), res.get("state", "-"),
                         None if res.get("smoothed_probability") is None else round(res["smoothed_probability"], 2)))
print("minute | status | state | smoothed probability   (stress inputs from minute 8 to 16, then rest)")
for row in timeline: print(row)
# Stress inputs run from minute 8 to 16, then a 5-minute recovery; the stream ends at minute 28.
before = [s for (m, st, s, _) in timeline if st == "active" and m < 8]
during = [s for (m, st, s, _) in timeline if st == "active" and 9 <= m <= 17]
end = [s for (m, st, s, _) in timeline if st == "active" and m >= 25]
ok_quiet, ok_alert = "ALERT" not in before, "ALERT" in during
ok_clear = bool(end) and all(s == "NORMAL" for s in end)
print(f"\\nNo ALERT while calm: {ok_quiet} | ALERT during the stress period: {ok_alert} | NORMAL again at the end: {ok_clear}")
print("DEMO CHECK:", "PASSED" if ok_quiet and ok_alert and ok_clear else "FAILED - do not upload this model")
''')

md("""
## 8. Upload to the Hugging Face Space
1. Download `stress_model_v2.joblib` and `stress_engine.py` from `/kaggle/working` (Output panel).
2. In the Space: **Files -> Upload files**, add both. Keep the old model file for rollback.
3. Edit `app.py`, change only two things:
   ```python
   # was: from Nurse_Stress_Detector_training import ClassicalStressInferenceEngine, CFG
   from stress_engine import ClassicalStressInferenceEngine, CFG

   # in MODEL_PATH, put the new file first:
   for p in ["stress_model_v2.joblib", "classical_production_model.joblib", "classical_production_model.pth"]
   ```
4. Make sure `requirements.txt` has `scikit-learn` with **the same version** printed below, plus `numpy`,
   `scipy`, `joblib` (a different scikit-learn version may fail to load the file).
5. Commit; the Space rebuilds. Open its `/health`: it should show `calibration_minutes: 5`.
6. On the website: in Supabase run `update public.demo_band_state set subject_id = null;` so all bands start
   fresh runs on the new model. Results arrive after about 6 minutes (5 min calibration + 1 min window).

Rollback: put the old import line and model order back in `app.py`.
""")
code('''
import sklearn, scipy
print("Put these versions in the Space's requirements.txt:")
print(f"scikit-learn=={sklearn.__version__}\\nnumpy=={np.__version__}\\nscipy=={scipy.__version__}\\njoblib=={joblib.__version__}")
''')


def build():
    nb = {
        "nbformat": 4, "nbformat_minor": 5,
        "metadata": {"kernelspec": {"name": "python3", "display_name": "Python 3", "language": "python"},
                     "language_info": {"name": "python"}},
        "cells": [],
    }
    for i, (kind, src) in enumerate(CELLS):
        cell = {"cell_type": kind, "id": f"c{i:02d}", "metadata": {}, "source": src.splitlines(keepends=True)}
        if kind == "code":
            cell.update({"execution_count": None, "outputs": []})
        nb["cells"].append(cell)
    out = HERE / "NurseCare_Stress_Model_v2.ipynb"
    out.write_text(json.dumps(nb, indent=1, ensure_ascii=False), encoding="utf-8")
    print("wrote", out)
    if "--script" in sys.argv:
        lines = [src for kind, src in CELLS if kind == "code" and not src.startswith("%%writefile")]
        (HERE / "_notebook_as_script.py").write_text("\n\n".join(lines), encoding="utf-8")
        print("wrote", HERE / "_notebook_as_script.py")


if __name__ == "__main__":
    build()
