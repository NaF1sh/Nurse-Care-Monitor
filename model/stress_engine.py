"""
NurseCare stress model v2: shared features + live inference engine.

One file is used in BOTH places, so training and serving compute exactly the same features:
  * the training notebook (NurseCare_Stress_Model_v2.ipynb) imports it,
  * the Hugging Face Space imports it from app.py (drop-in for the old engine).

Drop-in contract for the Space's app.py (unchanged API):
  from stress_engine import ClassicalStressInferenceEngine, CFG
  engine = ClassicalStressInferenceEngine("stress_model_v2.joblib", CFG)
  engine.update_subject(subject_id, timestamp, eda, hr, temp, acc_x, acc_y, acc_z) -> dict
  engine.initialize_subject(subject_id)            # used by reset_subject
  engine.subjects_state[sid]["window_buffer"][-1][0], ["calib_start_time"]   # used by app.py
  CFG.calibration_minutes, CFG.target_hz, CFG.window_seconds                 # used by health

What changed versus v1 (why the old Space got "stuck" in ALERT):
  1. Decisions are made once per window stride (default every 15 s), not on every 4 Hz sample,
     so "persistence" and the EMA really span minutes, not fractions of a second.
  2. ALERT clears when the smoothed probability falls `clear_margin` (default 0.10) below the
     alert threshold for `persistence_windows` decisions (old: 0.15 below, on one sample).
  3. Cooldown is short (default 120 s) and configurable (old: 600 s).
  4. Features are personal-relative (change from the nurse's own calibration baseline), with no
     absolute levels, so the model reacts to *changes* and transfers across people.
Model outputs are only ever NORMAL or ALERT (ALERT = sustained high stress), as before.
"""
from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field
from typing import Dict, List, Optional

import numpy as np

try:
    from scipy.signal import find_peaks
except Exception:  # pragma: no cover - scipy is in the Space's requirements
    find_peaks = None


# ----------------------------------------------------------------------------- config
@dataclass
class Config:
    target_hz: float = 4.0
    window_seconds: float = 60.0
    stride_seconds: float = 15.0          # one decision per stride once the window is full
    calibration_minutes: float = 5.0      # personal baseline length (the website reads this from /health);
                                          # the nurse should be calm then, or the baseline is too high
    # live alert logic
    ema_alpha: float = 0.5                # per decision, not per sample
    persistence_windows: int = 2          # decisions in a row above threshold to raise ALERT
    clear_margin: float = 0.10            # ALERT clears below threshold - clear_margin ...
    clear_windows: int = 2                # ... for this many decisions in a row
    cooldown_seconds: float = 120.0       # minimum time between two ALERTs
    ood_margin: float = 0.15              # atypical (out-of-distribution) readings need stronger evidence:
                                          # raise above thr + 15% of (1 - thr), clear below 85% of the clear level
    # feature floors: a very flat baseline must not turn tiny noise into huge z-scores
    iqr_floor: Dict[str, float] = field(default_factory=lambda: {"EDA": 0.05, "HR": 2.0, "TEMP": 0.05, "ACC_MAG": 0.02})
    z_clip: float = 20.0
    epsilon: float = 1e-6
    # live data quality
    max_sample_gap_seconds: float = 5.0   # a longer gap restarts the 60 s window (no stitched windows)

    @property
    def window_samples(self) -> int:
        return int(round(self.window_seconds * self.target_hz))

    @property
    def stride_samples(self) -> int:
        return max(1, int(round(self.stride_seconds * self.target_hz)))


CFG = Config()

CHANNELS = ["EDA", "HR", "TEMP", "ACC_X", "ACC_Y", "ACC_Z", "ACC_MAG"]
BASE_CHANNELS = {"EDA": 0, "HR": 1, "TEMP": 2, "ACC_MAG": 6}


# ----------------------------------------------------------------------------- features
def compute_baseline(samples: np.ndarray, cfg: Config = CFG) -> Dict[str, Dict[str, float]]:
    """Personal baseline from the calibration samples ([N, 7] in CHANNELS order)."""
    stats = {}
    for ch, idx in BASE_CHANNELS.items():
        v = samples[:, idx].astype(np.float64)
        q75, q25 = np.percentile(v, [75, 25])
        stats[ch] = {
            "median": float(np.median(v)),
            "iqr": float(max(q75 - q25, cfg.iqr_floor[ch])),
            "std": float(max(np.std(v), cfg.epsilon)),
        }
    return stats


def _slope_per_min(x: np.ndarray, hz: float) -> float:
    if len(x) < 3:
        return 0.0
    t = np.arange(len(x)) / hz / 60.0
    t = t - t.mean()
    d = float(np.dot(t, t))
    return float(np.dot(t, x - x.mean()) / d) if d > 0 else 0.0


def _scr(eda: np.ndarray, hz: float) -> Dict[str, float]:
    """Skin-conductance responses: peaks in the phasic (fast) part of EDA."""
    k = max(3, int(hz * 4))  # ~4 s moving average = tonic level
    tonic = np.convolve(eda, np.ones(k) / k, mode="same")
    phasic = eda - tonic
    if find_peaks is not None and len(phasic) > 5:
        peaks, props = find_peaks(phasic, prominence=0.03, distance=max(1, int(hz)))
        amps = props.get("prominences", np.array([]))
    else:
        peaks, amps = np.array([]), np.array([])
    minutes = len(eda) / hz / 60.0
    return {
        "EDA_scr_per_min": float(len(peaks) / minutes) if minutes > 0 else 0.0,
        "EDA_scr_amp_mean": float(np.mean(amps)) if len(amps) else 0.0,
        "EDA_phasic_std": float(np.std(phasic)),
    }


def window_features(raw: np.ndarray, baseline: Dict[str, Dict[str, float]], cfg: Config = CFG) -> Dict[str, float]:
    """Features for one window ([T, 7] in CHANNELS order). Only changes relative to the nurse's own
    baseline and within-window dynamics: no absolute levels, so no person-specific shortcuts."""
    hz = cfg.target_hz
    f: Dict[str, float] = {}
    for ch, idx in BASE_CHANNELS.items():
        x = raw[:, idx].astype(np.float64)
        b = baseline[ch]
        z = np.clip((x - b["median"]) / b["iqr"], -cfg.z_clip, cfg.z_clip)
        f[f"{ch}_z_mean"] = float(np.mean(z))
        f[f"{ch}_z_max"] = float(np.max(z))
        f[f"{ch}_z_min"] = float(np.min(z))
        f[f"{ch}_rel_change"] = float((np.mean(x) - b["median"]) / max(abs(b["median"]), cfg.epsilon))
        f[f"{ch}_std_ratio"] = float(np.std(x) / b["std"])
        f[f"{ch}_slope_z_per_min"] = float(_slope_per_min(x, hz) / b["iqr"])
    hr = raw[:, 1].astype(np.float64)
    d = np.diff(hr)
    f["HR_d1_rms_z"] = float(np.sqrt(np.mean(d ** 2)) / baseline["HR"]["iqr"]) if len(d) else 0.0
    f["HR_pct_above_baseline"] = float(np.mean(hr > baseline["HR"]["median"] + baseline["HR"]["iqr"]))
    f.update(_scr(raw[:, 0].astype(np.float64), hz))
    acc = raw[:, 6].astype(np.float64)
    f["ACC_dynamic_std"] = float(np.std(np.diff(acc))) if len(acc) > 1 else 0.0
    return f


def feature_vector(feats: Dict[str, float], names: List[str]) -> np.ndarray:
    return np.nan_to_num(np.array([feats.get(n, 0.0) for n in names], dtype=np.float64), nan=0.0, posinf=0.0, neginf=0.0)


# ----------------------------------------------------------------------------- model wrapper
class AveragedModel:
    """Average of several fitted classifiers. Defined here (not in the notebook) so the Space can
    unpickle it: joblib stores a reference to this class, which must be importable at load time."""

    def __init__(self, models):
        self.models = list(models)

    def predict_proba(self, X):
        p = np.mean([m.predict_proba(X)[:, 1] for m in self.models], axis=0)
        return np.column_stack([1 - p, p])


# ----------------------------------------------------------------------------- live engine
class ClassicalStressInferenceEngine:
    """Live engine for the Space. Artifact (joblib dict) from the training notebook:
    {"version": 2, "model": sklearn estimator with predict_proba, "feature_names": [...],
     "threshold": float, "ood_guard": IsolationForest pipeline or None, "config": {...}}"""

    def __init__(self, artifact_path: str, cfg: Optional[Config] = None):
        import joblib

        self.artifact = joblib.load(artifact_path)
        if self.artifact.get("version") != 2:
            raise ValueError("This engine needs a v2 artifact from NurseCare_Stress_Model_v2.ipynb")
        self.cfg = cfg or CFG
        trained = self.artifact.get("config", {})
        # Features must be computed exactly as in training.
        # Everything that affects features is restored from training; alert-logic settings may differ.
        for key in ("target_hz", "window_seconds", "calibration_minutes", "z_clip", "epsilon", "iqr_floor"):
            if key in trained:
                setattr(self.cfg, key, dict(trained[key]) if key == "iqr_floor" else trained[key])
        self.feature_names: List[str] = list(self.artifact["feature_names"])
        self.model = self.artifact["model"]
        self.ood_guard = self.artifact.get("ood_guard")
        self.threshold = float(self.artifact["threshold"])
        self.alert_threshold = self.threshold
        self.clear_threshold = max(self.threshold - self.cfg.clear_margin, 0.05)
        self.subjects_state: Dict[str, dict] = {}

    def initialize_subject(self, subject_id):
        self.subjects_state[subject_id] = {
            "calibration_buffer": [], "calibrated": False, "baseline_stats": None,
            "calib_start_time": None, "window_buffer": [], "since_decision": 0,
            "ema": None, "consecutive_high": 0, "consecutive_low": 0, "state": "NORMAL",
            "last_alert_time": None, "last_result": None,
        }

    def update_subject(self, subject_id, timestamp, eda, hr, temp, acc_x, acc_y, acc_z) -> dict:
        if subject_id not in self.subjects_state:
            self.initialize_subject(subject_id)
        st = self.subjects_state[subject_id]
        mag = math.sqrt(acc_x ** 2 + acc_y ** 2 + acc_z ** 2)
        sample = np.array([eda, hr, temp, acc_x, acc_y, acc_z, mag], dtype=np.float64)
        if st["calib_start_time"] is None:
            st["calib_start_time"] = timestamp
        elapsed = (timestamp - st["calib_start_time"]).total_seconds()
        calib_s = self.cfg.calibration_minutes * 60.0

        if not st["calibrated"]:
            st["calibration_buffer"].append(sample)
            if elapsed >= calib_s:
                st["baseline_stats"] = compute_baseline(np.stack(st["calibration_buffer"]), self.cfg)
                st["calibrated"] = True
                st["calibration_buffer"] = []
            return {"calibration_status": "calibrating", "seconds_remaining": max(0.0, calib_s - elapsed)}

        n = self.cfg.window_samples
        buf = st["window_buffer"]
        if buf and (timestamp - buf[-1][0]).total_seconds() > self.cfg.max_sample_gap_seconds:
            # Missing data: start a fresh window instead of joining readings across the gap.
            buf.clear()
            st["since_decision"] = 0
            st["last_result"] = None
        st["window_buffer"].append((timestamp, sample))
        if len(st["window_buffer"]) > n:
            del st["window_buffer"][: len(st["window_buffer"]) - n]
        if len(st["window_buffer"]) < n:
            return {"calibration_status": "collecting_window", "samples_collected": len(st["window_buffer"]), "samples_needed": n}

        st["since_decision"] += 1
        if st["last_result"] is not None and st["since_decision"] < self.cfg.stride_samples:
            # Between decisions: repeat the last decision (no new alert).
            return {**st["last_result"], "alert_triggered": False}
        st["since_decision"] = 0
        st["last_result"] = self._decide(st, timestamp)
        return st["last_result"]

    def _decide(self, st: dict, timestamp) -> dict:
        raw = np.stack([s for (_, s) in st["window_buffer"]])
        x = feature_vector(window_features(raw, st["baseline_stats"], self.cfg), self.feature_names).reshape(1, -1)
        prob = float(self.model.predict_proba(x)[0, 1])
        is_ood = bool(self.ood_guard is not None and self.ood_guard.predict(x)[0] == -1)
        a = self.cfg.ema_alpha
        st["ema"] = prob if st["ema"] is None else a * prob + (1 - a) * st["ema"]
        sm = float(st["ema"])
        alert_now = False
        if st["state"] == "NORMAL":
            # Atypical readings may still raise ALERT, but only with clearly stronger evidence.
            # The margin is a share of the remaining headroom, so it is reachable for any threshold.
            need = self.alert_threshold + (self.cfg.ood_margin * (1 - self.alert_threshold) if is_ood else 0.0)
            st["consecutive_high"] = st["consecutive_high"] + 1 if sm >= need else 0
            if st["consecutive_high"] >= self.cfg.persistence_windows:
                last = st["last_alert_time"]
                if last is None or (timestamp - last).total_seconds() >= self.cfg.cooldown_seconds:
                    st["state"] = "ALERT"
                    alert_now = True
                    st["last_alert_time"] = timestamp
                    st["consecutive_low"] = 0
                st["consecutive_high"] = 0
        else:
            # Atypical readings may clear ALERT too, but only with clearly lower probability.
            clear = self.clear_threshold * (1 - self.cfg.ood_margin) if is_ood else self.clear_threshold
            st["consecutive_low"] = st["consecutive_low"] + 1 if sm < clear else 0
            if st["consecutive_low"] >= self.cfg.clear_windows:
                st["state"] = "NORMAL"
                st["consecutive_low"] = 0
        return {
            "calibration_status": "active",
            "raw_probability": prob,
            "smoothed_probability": sm,
            "state": st["state"],
            "alert_triggered": alert_now,
            "out_of_distribution": is_ood,
            "confidence_note": "reading may be unreliable (atypical sensor pattern)" if is_ood else None,
            "seconds_since_last_alert": (timestamp - st["last_alert_time"]).total_seconds() if st["last_alert_time"] else None,
        }

    def should_alert(self, subject_id) -> bool:
        st = self.subjects_state.get(subject_id)
        return st is not None and st["state"] == "ALERT"


def config_dict(cfg: Config = CFG) -> dict:
    return asdict(cfg)
