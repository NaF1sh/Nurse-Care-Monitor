import { ArrowLeft, ArrowRight, Watch, X } from "lucide-react";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Four short steps for judges and first-time visitors, pointing at parts of the Ward now page. */
export const TOUR_STEPS = [
  {
    target: "tour-nurses",
    title: "1. The wristband spots stress",
    text: "Each nurse wears a low-cost band. Every minute our AI compares her heart signals with her own normal and spots stress.",
  },
  {
    target: "tour-nurses",
    title: "2. Stress + workload = a simple colour",
    text: "We combine stress with her workload: patients, tasks, hours, missed breaks. Managers only see Available, Limited or At capacity, never health data.",
  },
  {
    target: "tour-wards",
    title: "3. See every ward at a glance",
    text: "When nobody on a ward can take more work, it turns red and tells the supervisor to send a float nurse.",
  },
  {
    target: "tour-help",
    title: "4. Send work to the right nurse",
    text: "A new admission comes in. We suggest the nurse with room who has done the least heavy work today. Nurses at capacity or resting are not asked.",
  },
  {
    target: "tour-help",
    title: "5. Her phone buzzes, she accepts",
    text: "Press Send. The request reaches her phone as a notification, and she accepts or declines in the app. The charge nurse always decides.",
  },
] as const;

export function tourRing(step: number | null, id: string) {
  return step !== null && TOUR_STEPS[step]?.target === id ? "ring-2 ring-[var(--lg-coral)] ring-offset-2 rounded-lg transition-shadow" : "";
}

export function GuidedTour({ step, onStep, onSelectWard }: { step: number; onStep: (s: number | null) => void; onSelectWard: (w: string) => void }) {
  const s = TOUR_STEPS[step]!;
  const last = step === TOUR_STEPS.length - 1;

  useEffect(() => {
    onSelectWard("ICU");
    document.getElementById(s.target)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onStep(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onStep]);

  return (
    <div role="dialog" aria-label="How NurseCare Monitor works" className="fixed bottom-4 right-4 z-50 w-[min(360px,calc(100vw-2rem))] rounded-xl border border-[var(--lg-line)] bg-[var(--lg-surface)] p-4 shadow-lg">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-[var(--lg-badbg)] text-[var(--lg-coral)]"><Watch className="h-4 w-4" /></span>
          <h2 className="text-sm font-semibold text-[var(--lg-ink)]">{s.title}</h2>
        </div>
        <button type="button" aria-label="Close" onClick={() => onStep(null)} className="text-[var(--lg-faint)] hover:text-[var(--lg-ink)]"><X className="h-4 w-4" /></button>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-[var(--lg-body)]">{s.text}</p>
      <div className="mt-3 flex items-center justify-between">
        <div className="flex gap-1" aria-hidden>
          {TOUR_STEPS.map((_, i) => <span key={i} className={cn("h-1.5 w-4 rounded-full", i === step ? "bg-[var(--lg-teal)]" : "bg-[var(--lg-line)]")} />)}
        </div>
        <div className="flex gap-2">
          {step > 0 && <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => onStep(step - 1)}><ArrowLeft className="mr-1 h-3.5 w-3.5" /> Back</Button>}
          <Button size="sm" className="h-7 bg-[var(--lg-teal)] text-[11px] text-[var(--lg-on)] hover:bg-[var(--lg-ink2)]" onClick={() => onStep(last ? null : step + 1)}>
            {last ? "Try it" : "Next"} {!last && <ArrowRight className="ml-1 h-3.5 w-3.5" />}
          </Button>
        </div>
      </div>
    </div>
  );
}
