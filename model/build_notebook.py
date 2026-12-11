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
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
import stress_engine as se
importlib.reload(se)
warnings.filterwarnings("ignore", category=RuntimeWarning)

# ---- settings -------------------------------------------------------------
DATA_PATH = "/kaggle/input/datasets/nafisshakir/nursecare-stress-training-dataset/merged_data.csv"  # check the path in the Input panel
OUT_DIR = Path("/kaggle/working") if Path("/kaggle/working").exists() else Path(".")
CFG = se.Config(calibration_minutes=5.0, window_seconds=60.0, stride_seconds=15.0)
LABELS = {0: "no stress", 1: "medium stress", 2: "high stress"}   # dataset's label column
HIGH_LABEL, CALM_LABEL = 2, 0
MAX_GAP_S = 60.0          # a gap longer than this starts a new session (a new recording)
HIGH_FRACTION = 0.5       # a window is HIGH if at least half of its samples are labelled 2
# Personal baseline (see section 4): every session uses the nurse's most recent EARLIER calm data.
CALM_POOL_MINUTES = 30.0       # how much of the most recent earlier calm data to keep per nurse
# Fail-fast limits before any training
MIN_WINDOWS_PER_CLASS = 200
MIN_NURSES_PER_CLASS = 4
MIN_HOLDOUT_PER_CLASS = 50
MIN_TEST_WINDOWS_PER_CLASS = 20  # a nurse can be TESTED on only with this many windows of each class
SEED = 42
print("Output folder:", OUT_DIR.resolve())
''')

md("## 2. Load, check labels, clean")
code('''
t0 = time.time()
df = pd.read_csv(DATA_PATH, usecols=["X", "Y", "Z", "EDA", "HR", "TEMP", "id", "datetime", "label"],
                 dtype={"id": str}, low_memory=False)
df = df.rename(columns={"X": "ACC_X", "Y": "ACC_Y", "Z": "ACC_Z"})
df["id"] = df["id"].astype(str).str.strip()
df["datetime"] = pd.to_datetime(df["datetime"], errors="coerce")
if getattr(df["datetime"].dt, "tz", None) is not None:
    df["datetime"] = df["datetime"].dt.tz_convert(None)

def label_table(frame, col="label", title=""):
    c = frame[col].value_counts().sort_index()
    print(f"{title}: " + ", ".join(f"{int(k)}={v:,} ({100*v/c.sum():.1f}%)" for k, v in c.items()))

label_table(df, title="Raw rows by label")
bad = sorted(set(df["label"].dropna().unique()) - set(LABELS))
if bad:
    raise ValueError(f"Unexpected label values {bad}; expected {sorted(LABELS)} ({LABELS}). Check the dataset page.")
df = df.dropna(subset=["datetime", "EDA", "HR", "TEMP", "ACC_X", "ACC_Y", "ACC_Z", "label"])
df = df.sort_values(["id", "datetime"]).reset_index(drop=True)
sig = ["EDA", "HR", "TEMP", "ACC_X", "ACC_Y", "ACC_Z"]
# Forward-filled slow signals on a fast accelerometer clock create consecutive duplicates: drop only those.
dup = (df["id"] == df["id"].shift()) & (df[sig] == df[sig].shift()).all(axis=1)
df = df.loc[~dup].reset_index(drop=True)
df = df[(df["HR"].between(30, 220)) & (df["EDA"] >= 0) & (df["TEMP"].between(25, 42))]
label_table(df, title="After cleaning     ")
print("Rows by nurse and label:")
print(pd.crosstab(df["id"], df["label"]).to_string())
print(f"{len(df):,} rows, {df['id'].nunique()} nurses, {time.time()-t0:.0f}s")
''')

md("## 3. Resample to 4 Hz (labels kept as the share of high/calm rows per sample) and split into sessions")
code('''
t0 = time.time()
hz = CFG.target_hz
# Unit-safe (pandas may store datetimes in ns or us): bin index = elapsed time // (1 / hz).
df["bin"] = ((df["datetime"] - pd.Timestamp("1970-01-01")) // pd.Timedelta(seconds=1 / hz)).astype("int64")
df["is_high"] = (df["label"] == HIGH_LABEL).astype(np.float32)
df["is_calm"] = (df["label"] == CALM_LABEL).astype(np.float32)
r = (df.groupby(["id", "bin"], sort=True)
       .agg(EDA=("EDA", "mean"), HR=("HR", "mean"), TEMP=("TEMP", "mean"),
            ACC_X=("ACC_X", "mean"), ACC_Y=("ACC_Y", "mean"), ACC_Z=("ACC_Z", "mean"),
            high=("is_high", "mean"), calm=("is_calm", "mean"))
       .reset_index())
r["ACC_MAG"] = np.sqrt(r["ACC_X"] ** 2 + r["ACC_Y"] ** 2 + r["ACC_Z"] ** 2)
r["t"] = r["bin"] / hz                                   # seconds
gap = (r["id"] != r["id"].shift()) | (r["t"].diff() > MAX_GAP_S)
r["session"] = gap.cumsum()
del df
# Label preservation check: share of HIGH before vs after resampling should be close.
print(f"{len(r):,} samples at 4 Hz, {r['session'].nunique():,} sessions, {time.time()-t0:.0f}s")
print(f"Samples: {100*(r['high']>=0.5).mean():.1f}% mostly high, {100*(r['calm']>=0.5).mean():.1f}% mostly calm, "
      f"{100*((r['high']>0)&(r['high']<1)).mean():.2f}% mixed-label samples")
sess = r.groupby("session").agg(nurse=("id", "first"), start=("t", "first"), end=("t", "last"),
                                samples=("t", "size"), high=("high", "mean"), calm=("calm", "mean"))
sess["minutes"] = (sess["end"] - sess["start"]) / 60
print("\\nSession lengths (minutes):", sess["minutes"].describe(percentiles=[.1, .5, .9]).round(1).to_dict())
print("Session label mix: all-high", int((sess["high"] > 0.95).sum()), "| all-calm/medium", int((sess["high"] < 0.05).sum()),
      "| mixed", int(((sess["high"] >= 0.05) & (sess["high"] <= 0.95)).sum()))
''')

md("""## 4. Personal baseline, windows and features
**Why this changed:** in this dataset most recordings are *one* stress period (about 75% of rows are high
stress), so a session's own first minutes are usually already stressed. The first version skipped those
sessions and threw away almost every HIGH example.

Baseline rule now: **every** session, calm or stressed, is compared with the nurse's **most recent earlier
calm data** (label 0, recorded before this session; the last 5 minutes of up to 30 kept). That is causal
(nothing from the future) and matches the live band, whose baseline is a calm calibration period.

Why the same rule for every session: if calm sessions used their own start and stressed sessions used
earlier data, the *baseline source* alone would reveal the label and the model would learn that shortcut
instead of stress. A nurse's sessions before her first calm recording are skipped, and the count is shown.""")
code('''
t0 = time.time()
CH = ["EDA", "HR", "TEMP", "ACC_X", "ACC_Y", "ACC_Z", "ACC_MAG"]
n_win, stride = CFG.window_samples, CFG.stride_samples
calib_n = int(CFG.calibration_minutes * 60 * hz)
pool_n = int(CALM_POOL_MINUTES * 60 * hz)
rows, labels, groups, sessions, sources = [], [], [], [], []
reasons = {"too_short": 0, "no_calm_baseline_yet": 0}
calm_pool = {}                                     # nurse -> recent calm samples from EARLIER sessions
for sid, g in r.groupby("session", sort=True):    # sessions are numbered in time order per nurse
    nurse = g["id"].iat[0]
    t = g["t"].to_numpy(); X = g[CH].to_numpy(np.float64); hi = g["high"].to_numpy(); calm = g["calm"].to_numpy()
    if len(X) < n_win:
        reasons["too_short"] += 1
    else:
        prior = calm_pool.get(nurse)
        if prior is not None and len(prior) >= calib_n * 0.8:
            base, start, src = se.compute_baseline(prior[-calib_n:], CFG), 0, "earlier_calm"
        else:
            base = None; reasons["no_calm_baseline_yet"] += 1
        if base is not None:
            for s in range(start, len(X) - n_win + 1, stride):
                if t[s + n_win - 1] - t[s] > CFG.window_seconds * 1.5:   # too many missing samples
                    continue
                rows.append(se.window_features(X[s:s + n_win], base, CFG))
                labels.append(int(hi[s:s + n_win].mean() >= HIGH_FRACTION))
                groups.append(nurse); sessions.append(sid); sources.append(src)
    # After using this session, add its calm samples to the nurse's pool for LATER sessions only.
    new_calm = X[calm >= 0.5]
    if len(new_calm):
        calm_pool[nurse] = np.vstack([calm_pool[nurse], new_calm])[-pool_n:] if nurse in calm_pool else new_calm[-pool_n:]

if not rows:
    raise RuntimeError(f"No windows were built. Skip reasons: {reasons}. Check DATA_PATH, datetime and MAX_GAP_S.")
feat = pd.DataFrame(rows)
FEATURES = list(feat.columns)
y = np.array(labels); groups = np.array(groups); sources = np.array(sources)
Xf = np.nan_to_num(feat.to_numpy(np.float64), nan=0.0, posinf=0.0, neginf=0.0)
print(f"{len(y):,} windows from {len(set(sessions)):,} of {r['session'].nunique():,} sessions, "
      f"{len(FEATURES)} features, {time.time()-t0:.0f}s")
print("Skipped sessions by reason:", reasons)
print("Windows by baseline source and class:")
print(pd.crosstab(pd.Series(sources, name="baseline"), pd.Series(np.where(y == 1, "HIGH", "NORMAL"), name="class")).to_string())
per_nurse_counts = pd.crosstab(pd.Series(groups, name="nurse"), pd.Series(np.where(y == 1, "HIGH", "NORMAL"), name="class"))
print("\\nWindows by nurse and class:"); print(per_nurse_counts.to_string())

# ---- fail fast: never train on data that cannot teach both classes ---------------------------
n_high, n_norm = int(y.sum()), int((y == 0).sum())
nurses_high = int((per_nurse_counts.get("HIGH", pd.Series(dtype=int)) > 0).sum())
nurses_norm = int((per_nurse_counts.get("NORMAL", pd.Series(dtype=int)) > 0).sum())
problems = []
if min(n_high, n_norm) < MIN_WINDOWS_PER_CLASS:
    problems.append(f"windows per class HIGH={n_high}, NORMAL={n_norm} (need {MIN_WINDOWS_PER_CLASS} each)")
if min(nurses_high, nurses_norm) < MIN_NURSES_PER_CLASS:
    problems.append(f"nurses with each class HIGH={nurses_high}, NORMAL={nurses_norm} (need {MIN_NURSES_PER_CLASS})")
# A baseline source that differs by class would be a shortcut: stop if it ever does.
src_mix = pd.crosstab(sources, y)
if len(src_mix) > 1 and (src_mix.min(axis=1) == 0).any():
    problems.append(f"baseline source is confounded with the label: {src_mix.to_dict()}")
if problems:
    raise RuntimeError("Not enough data for both classes: " + "; ".join(problems) +
                       f". Skip reasons: {reasons}. Do not train; review the baseline and label settings above.")
print(f"\\nOK: HIGH={n_high:,} ({100*y.mean():.1f}%), NORMAL={n_norm:,}; nurses with HIGH={nurses_high}, with NORMAL={nurses_norm}")
''')

md("""## 5. Leave-nurses-out evaluation (no nurse is in both train and test)
Nurses with (almost) only one class, e.g. always high stress, can **teach** the model but cannot be
**tested** on (calm vs stressed cannot be scored for someone who is never calm). They are always kept in
training. About 20% of the *testable* nurses are held out completely; model choice and threshold use
class-aware grouped cross-validation on the other testable nurses. Any fold without both classes stops the
notebook with its class counts (folds are never silently skipped).""")
code('''
from sklearn.model_selection import StratifiedGroupKFold

def make_models():
    return {
        "hgb": HistGradientBoostingClassifier(max_iter=300, learning_rate=0.05, max_leaf_nodes=31,
                                              l2_regularization=1.0, class_weight="balanced", random_state=SEED),
        "logreg": make_pipeline(StandardScaler(), LogisticRegression(C=0.5, class_weight="balanced", max_iter=2000)),
    }

def counts(idx):
    return int((y[idx] == 1).sum()), int((y[idx] == 0).sum())

testable = sorted(n for n in per_nurse_counts.index
                  if per_nurse_counts.loc[n].get("HIGH", 0) >= MIN_TEST_WINDOWS_PER_CLASS
                  and per_nurse_counts.loc[n].get("NORMAL", 0) >= MIN_TEST_WINDOWS_PER_CLASS)
train_only = sorted(set(per_nurse_counts.index) - set(testable))
print(f"Testable nurses ({len(testable)}): {testable}")
print(f"Train-only nurses ({len(train_only)}, too few windows of one class): {train_only}")
if len(testable) < 4:
    raise RuntimeError(f"Only {len(testable)} nurses have at least {MIN_TEST_WINDOWS_PER_CLASS} windows of both classes; "
                       "need 4 or more for a held-out group plus cross-validation.")
is_test = np.isin(groups, testable)
tidx = np.where(is_test)[0]                    # windows of testable nurses
always_train = np.where(~is_test)[0]           # windows of train-only nurses

# Held-out nurses: about 20% of testable nurses, chosen so both classes are well represented.
hold_idx = None
for seed in range(SEED, SEED + 50):
    for _, h in StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=seed).split(tidx, y[tidx], groups[tidx]):
        cand = tidx[h]
        if min(counts(cand)) >= MIN_HOLDOUT_PER_CLASS:
            hold_idx = cand; break
    if hold_idx is not None:
        break
if hold_idx is None:
    raise RuntimeError("Could not hold out testable nurses with both classes (need "
                       f"{MIN_HOLDOUT_PER_CLASS} windows of each).")
dev_idx = np.setdiff1d(np.arange(len(y)), hold_idx)
print(f"Held-out nurses {sorted(set(groups[hold_idx]))}: HIGH/NORMAL windows = {counts(hold_idx)} (split seed {seed})")
Xd, yd, gd = Xf[dev_idx], y[dev_idx], groups[dev_idx]

# Folds: test sets come only from testable development nurses; train-only nurses are in every training set.
dev_test = np.where(np.isin(gd, testable))[0]
dev_train_only = np.where(~np.isin(gd, testable))[0]
n_splits = min(5, len(np.unique(gd[dev_test])))
folds = [(np.concatenate([dev_test[tr], dev_train_only]), dev_test[te])
         for tr, te in StratifiedGroupKFold(n_splits=n_splits, shuffle=True, random_state=SEED)
                         .split(dev_test, yd[dev_test], gd[dev_test])]
oof_idx = np.concatenate([te for _, te in folds])
for k, (tr, te) in enumerate(folds):
    ctr, cte = (int(yd[tr].sum()), int((yd[tr] == 0).sum())), (int(yd[te].sum()), int((yd[te] == 0).sum()))
    print(f"fold {k+1}: train HIGH/NORMAL={ctr}, test HIGH/NORMAL={cte}, test nurses={sorted(set(gd[te]))}")
    if min(ctr) == 0 or min(cte) == 0:
        raise RuntimeError(f"Fold {k+1} lacks a class (train {ctr}, test {cte}). Lower n_splits or review the data; "
                           "folds are not skipped.")

oof = {k: np.full(len(yd), np.nan) for k in make_models()}
for k, (tr, te) in enumerate(folds):
    for name, m in make_models().items():
        m.fit(Xd[tr], yd[tr]); oof[name][te] = m.predict_proba(Xd[te])[:, 1]
    print(f"fold {k+1}/{n_splits} trained")
oof["ensemble"] = (oof["hgb"] + oof["logreg"]) / 2
# Scores use only windows that were in a test fold (testable development nurses).
oof = {k: v[oof_idx] for k, v in oof.items()}
yo, go = yd[oof_idx], gd[oof_idx]

def best_threshold(y, p):
    grid = np.linspace(0.2, 0.9, 71)
    scores = [matthews_corrcoef(y, p >= th) for th in grid]
    i = int(np.argmax(scores)); return float(grid[i]), float(scores[i])

report = {}
for name, p in oof.items():
    th, mcc = best_threshold(yo, p)
    report[name] = {"roc_auc": roc_auc_score(yo, p), "pr_auc": average_precision_score(yo, p),
                    "best_mcc": mcc, "threshold": th,
                    "mean_p_normal": float(p[yo == 0].mean()), "mean_p_high": float(p[yo == 1].mean())}
print("\\nCross-validation on development nurses:")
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
HOLDOUT = {"roc_auc": float(roc_auc_score(yh, ph)), "pr_auc": float(average_precision_score(yh, ph)),
           "mcc_at_threshold": float(matthews_corrcoef(yh, ph >= THRESHOLD)),
           "mean_p_normal": float(ph[yh == 0].mean()), "mean_p_high": float(ph[yh == 1].mean()),
           "high_share": float(yh.mean())}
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
for g_ in np.unique(go):
    m = go == g_
    if len(np.unique(yo[m])) == 2:
        per_nurse.append({"nurse": g_, "windows": int(m.sum()), "high_%": round(100 * yo[m].mean(), 1),
                          "roc_auc": round(roc_auc_score(yo[m], oof[CHOICE][m]), 3)})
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
last_min, timeline, ood_flags = -1, [], []
for ts, v in demo_stream():
    res = engine.update_subject("demo", ts.to_pydatetime(), **v)
    if res.get("calibration_status") == "active": ood_flags.append(bool(res.get("out_of_distribution")))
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
ood_rate = float(np.mean(ood_flags)) if ood_flags else 0.0
print(f"Readings flagged atypical by the reliability guard: {100*ood_rate:.0f}%"
      + ("  <- the simulated band looks unlike the training data; alerts then need stronger evidence" if ood_rate > 0.5 else ""))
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
