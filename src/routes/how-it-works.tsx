import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowRight,
  BellRing,
  Brain,
  Building2,
  ClipboardList,
  HeartPulse,
  Lock,
  Network,
  ShieldAlert,
  Smartphone,
  Users,
  Watch,
} from "lucide-react";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/how-it-works")({
  head: () => ({ meta: [{ title: "How it works — NurseCare Monitor" }, { name: "description", content: "A step-by-step guide to how NurseCare Monitor works, from the wristband to fair work sharing." }] }),
  component: () => (
    <AppShell title="How it works">
      <HowItWorks />
    </AppShell>
  ),
});

type Status = "live" | "demo" | "next";
const STATUS: Record<Status, { label: string; cls: string }> = {
  live: { label: "Working now", cls: "bg-[var(--lg-okbg)] text-[var(--lg-okt)]" },
  demo: { label: "Working with demo data", cls: "bg-[var(--lg-infobg)] text-[var(--lg-infot)]" },
  next: { label: "Coming next", cls: "bg-[var(--lg-warnbg)] text-[var(--lg-warnt)]" },
};

interface Step {
  id: string;
  icon: typeof Watch;
  title: string;
  status: Status;
  body: ReactNode;
  tryIt?: { to: string; label: string };
}

const STEPS: Step[] = [
  {
    id: "band",
    icon: Watch,
    title: "The nurse wears a low-cost wristband",
    status: "demo",
    body: (
      <>
        <p>At the start of a shift, the nurse picks up a band from the ward's shared pool. It measures heart rate, the small changes between heartbeats, and movement.</p>
        <p>The band sends readings to her phone and then to our server. If the band is taken off, the system shows "no data", never "fine".</p>
      </>
    ),
    tryIt: { to: "/simulation", label: "See the live sensor simulation" },
  },
  {
    id: "ai",
    icon: Brain,
    title: "The AI spots stress against her own normal",
    status: "live",
    body: (
      <>
        <p>First, the AI records about a minute of calm signals as her <strong>personal baseline</strong>. Everyone's normal heart rate is different, so she is compared with herself, not with an average person.</p>
        <p>Then, every minute, it checks the latest 60 seconds of signals and says <em>Normal</em> or <em>Stressed</em>. It learned the human stress response from general stress research data and was checked against real hospital nurses.</p>
      </>
    ),
    tryIt: { to: "/predictions", label: "See AI predictions" },
  },
  {
    id: "colour",
    icon: HeartPulse,
    title: "Stress + workload becomes one simple colour",
    status: "demo",
    body: (
      <>
        <p>Stress alone is not enough: a calm nurse with 12 patients still cannot take more. So we combine stress with workload: patients (very sick ones count double), pending tasks, hours on shift and missed breaks.</p>
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          <span className="rounded bg-[var(--lg-okbg)] px-2 py-1 font-semibold text-[var(--lg-okt)]">Available</span>
          <span className="rounded bg-[var(--lg-warnbg)] px-2 py-1 font-semibold text-[var(--lg-warnt)]">Limited</span>
          <span className="rounded bg-[var(--lg-badbg)] px-2 py-1 font-semibold text-[var(--lg-badt)]">At capacity</span>
        </div>
        <p>Managers see only this colour and a short reason like "10 patients, 2 missed breaks". They never see heart rate or stress numbers.</p>
      </>
    ),
    tryIt: { to: "/", label: "Open Ward now" },
  },
  {
    id: "help",
    icon: Users,
    title: "New work goes to the right nurse",
    status: "demo",
    body: (
      <>
        <p>When a new admission or a call for help comes in, the charge nurse opens <strong>Assignment recommendation</strong>. NurseCare suggests the best nurse:</p>
        <ol className="ml-4 list-decimal space-y-1">
          <li>Leaves out nurses who are overloaded, resting, on another ward or missing a needed skill.</li>
          <li>Ranks the rest by how much room they have.</li>
          <li>Prefers the nurse who has done <strong>less heavy work today</strong>, so the same good nurses are not always loaded up.</li>
          <li>If nobody can take it, it tells the supervisor to send a float nurse instead of overloading someone.</li>
        </ol>
        <p>The charge nurse always makes the final decision.</p>
      </>
    ),
    tryIt: { to: "/", label: "Try the recommendation" },
  },
  {
    id: "phone",
    icon: Smartphone,
    title: "Her phone buzzes, she accepts",
    status: "live",
    body: (
      <>
        <p>The request arrives on the nurse's Android app as a notification. The lock screen never shows the message itself, only "Tap to open".</p>
        <p>She accepts or declines in the app, and the supervisor sees her reply.</p>
      </>
    ),
    tryIt: { to: "/notifications", label: "Open Messages" },
  },
  {
    id: "ward",
    icon: Building2,
    title: "Wards are watched, and tired nurses get rest",
    status: "demo",
    body: (
      <>
        <p>Each ward shows <strong>Calm</strong>, <strong>Limited</strong>, <strong>Needs attention</strong> or <strong>Needs help now</strong>. When a ward runs out of room, the nursing supervisor is told to move a float nurse.</p>
        <p>After a hard event, the charge nurse can <strong>give 30 minutes of rest</strong>: the nurse is not asked for urgent or heavy work unless she says she is ready.</p>
      </>
    ),
    tryIt: { to: "/", label: "See the ward cards" },
  },
  {
    id: "reports",
    icon: ClipboardList,
    title: "Reports for every nurse",
    status: "demo",
    body: (
      <>
        <p>NurseCare writes a report for each nurse every week and month, or on demand for any period, with a PDF download.</p>
        <p>Managers see workload and duty: hours, overtime, heavy work compared with the ward, requests answered on time. Stress and wellbeing details are visible <strong>only to the nurse</strong>, unless she agrees to share a simple "high strain" flag.</p>
      </>
    ),
    tryIt: { to: "/reports", label: "Open Reports" },
  },
  {
    id: "safety",
    icon: ShieldAlert,
    title: "Safety: SOS and verified bedside care",
    status: "next",
    body: (
      <>
        <p><strong>Distress SOS:</strong> if a nurse faces an aggressive situation, she confirms an SOS on her band or phone. The charge nurse and security are alerted first, then colleagues with room on the same ward.</p>
        <p><strong>Verified bedside care:</strong> patients scan a QR code at the bed to ask for help. The nurse closes the request at the bed and the patient confirms. This shows whether a slow response was a staffing problem or a duty problem.</p>
      </>
    ),
  },
  {
    id: "learning",
    icon: Network,
    title: "The AI learns from each hospital, privately",
    status: "next",
    body: (
      <>
        <p>When a hospital joins, nurses on one ward wear our bands for 2 to 4 weeks and answer a quick one-tap "How stressed are you?" a few times per shift. The AI is then fine-tuned for that hospital.</p>
        <p>Once several hospitals use it, <strong>federated learning</strong> combines what each one learned without any raw nurse data leaving its hospital.</p>
      </>
    ),
  },
];

function HowItWorks() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <h1 className="text-lg font-semibold text-[var(--lg-ink)]">How NurseCare Monitor works</h1>
        <p className="mt-1 text-sm text-[var(--lg-body)]">
          NurseCare detects nurse stress from a wristband, then uses it to share work fairly and get support to nurses before they break down.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--lg-muted)]">
          {(["band", "ai", "colour", "help", "phone"] as const).map((id, i) => {
            const s = STEPS.find((x) => x.id === id)!;
            const Icon = s.icon;
            return (
              <a key={id} href={`#${id}`} className="flex items-center gap-1.5 hover:text-[var(--lg-teal)]">
                {i > 0 && <ArrowRight className="h-3 w-3 text-[var(--lg-faint)]" />}
                <span className="flex items-center gap-1 rounded-full border border-[var(--lg-line)] bg-[var(--lg-surface)] px-2 py-1"><Icon className="h-3.5 w-3.5 text-[var(--lg-teal)]" /> {["Band", "AI", "Colour", "Who can help", "Phone"][i]}</span>
              </a>
            );
          })}
        </div>
      </header>

      <ol className="space-y-4">
        {STEPS.map((s, i) => {
          const Icon = s.icon;
          return (
            <li key={s.id} id={s.id} className="scroll-mt-20 rounded-lg border border-[var(--lg-line)] bg-[var(--lg-surface)] p-4 shadow-xs">
              <div className="flex items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--lg-tealbg)] text-[var(--lg-teal)]"><Icon className="h-4.5 w-4.5" /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-[var(--lg-ink)]">{i + 1}. {s.title}</h2>
                    <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold", STATUS[s.status].cls)}>{STATUS[s.status].label}</span>
                  </div>
                  <div className="mt-2 space-y-2 text-xs leading-relaxed text-[var(--lg-body)]">{s.body}</div>
                  {s.tryIt && (
                    <Link to={s.tryIt.to} className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[var(--lg-teal)] hover:underline">
                      {s.tryIt.label} <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      <section className="rounded-lg border border-[var(--lg-teal)]/30 bg-[var(--lg-tealbg)] p-4">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[var(--lg-ink)]"><Lock className="h-4 w-4 text-[var(--lg-teal)]" /> Privacy rules we never break</h2>
        <ul className="mt-2 ml-4 list-disc space-y-1 text-xs text-[var(--lg-body)]">
          <li>Managers see a colour and short reasons, never heart rate or stress numbers.</li>
          <li>Stress and health data are never used for performance reviews or discipline.</li>
          <li>Nurses opt in, and can see and delete their own data.</li>
          <li>Each hospital's data is kept separate at the database level.</li>
          <li>Phone notifications never show message content on the lock screen.</li>
        </ul>
      </section>

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--lg-line)] bg-[var(--lg-surface)] p-4">
        <div className="flex items-center gap-2 text-sm text-[var(--lg-ink)]"><BellRing className="h-4 w-4 text-[var(--lg-coral)]" /> Ready to try it? Open Ward now and press <strong>Guided demo</strong>.</div>
        <Link to="/" className="inline-flex h-8 items-center rounded-md bg-[var(--lg-teal)] px-3 text-xs font-medium text-[var(--lg-on)] hover:bg-[var(--lg-ink2)]">Open Ward now <ArrowRight className="ml-1 h-3.5 w-3.5" /></Link>
      </section>
    </div>
  );
}
