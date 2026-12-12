import { useUiText } from "@/lib/i18n";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, CheckCircle2, Clock, Loader2, RotateCcw, Send, Smartphone, XCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { applyReply, applyTimeout, nextStep, ANSWER_TIMEOUT_MS, type Attempt } from "@/lib/auto-assign";
import { recommendForRequest, type NurseState } from "@/lib/capacity";
import { demoShift } from "@/lib/capacity-demo";
import { sendNurseNotifications } from "@/lib/notifications.functions";
import { useLatestPredictions, useNurses, useSentNotifications } from "@/lib/queries";
import { isStale, useStore, WARDS } from "@/lib/store";
import { clearPending, pendingKey, readPending, savePending, withPendingLock, type PendingOperation } from "@/lib/pending-operations";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/request")({
  head: () => ({ meta: [{ title: "Request a nurse — NurseCare Monitor" }, { name: "description", content: "Ask for a nurse in one step; NurseCare finds the nurse with room and sends her the details." }] }),
  component: () => (
    <AppShell title="Request a nurse">
      <ScopedRequestPage />
    </AppShell>
  ),
});

const NEEDS = [
  { value: "admission", label: "New admission", heavy: true },
  { value: "help", label: "Help with a patient", heavy: true },
  { value: "task", label: "Medication or vitals", heavy: false },
  { value: "break", label: "Cover a break", heavy: false },
] as const;
type Need = (typeof NEEDS)[number]["value"];

interface ActiveRequest {
  ward: string;
  bed: string;
  need: Need;
  urgent: boolean;
  note: string;
  ranked: string[];
  attempts: Attempt[];
}

function ScopedRequestPage() {
  const { user, org, isDemoMode } = useStore();
  return <RequestPage key={`${user?.id}:${org.activeHospitalId}:${isDemoMode}`} />;
}

function RequestPage() {
  const ui = useUiText();
  const { isDemoMode, user, org, addNotification } = useStore();
  const demo = Boolean(isDemoMode || user?.isDemo);
  const live = !demo && org.status === "ready";
  const nursesQ = useNurses();
  const predsQ = useLatestPredictions();
  const sentQ = useSentNotifications();
  const sendToPhones = useServerFn(sendNurseNotifications);

  const team: NurseState[] = useMemo(() => {
    if (demo) return demoShift();
    return (nursesQ.data ?? []).filter((n) => n.is_active).map((n) => {
      const p = predsQ.data?.get(n.id);
      const fresh = p && p.api_status === "ok" && !isStale(p.created_at);
      return { id: n.id, name: n.full_name, ward: n.ward ?? "Unassigned", onDuty: true, stress: fresh ? p.stress_level : "unknown", trend: "unknown" };
    });
  }, [demo, nursesQ.data, predsQ.data]);
  const wards = useMemo(() => {
    const present = new Set(team.map((n) => n.ward));
    return [...WARDS.filter((w) => present.has(w)), ...[...present].filter((w) => !WARDS.includes(w))];
  }, [team]);

  const [ward, setWard] = useState("ICU");
  const [bed, setBed] = useState("");
  const [need, setNeed] = useState<Need>("admission");
  const [urgent, setUrgent] = useState(true);
  const [note, setNote] = useState("");
  const [req, setReq] = useState<ActiveRequest | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const sendingRef = useRef(false);
  const [sending, setSending] = useState(false);
  const recoveryKey = live && user && org.activeHospitalId ? pendingKey("request", user.id, org.activeHospitalId) : null;
  const [pending, setPending] = useState<PendingOperation | null>(null);
  const [recoveryReady, setRecoveryReady] = useState(demo);
  const [recoveryError, setRecoveryError] = useState("");
  const [manuallyReconciled, setManuallyReconciled] = useState(false);
  useEffect(() => {
    if (!recoveryKey) return;
    const refresh = (event?: StorageEvent) => {
      if (event && event.key !== null && event.key !== recoveryKey) return;
      setManuallyReconciled(false);
      try { setPending(readPending(recoveryKey)); setRecoveryError(""); }
      catch { setRecoveryError("Recovery storage is unavailable or invalid. Reconcile history before sending another request."); }
      setRecoveryReady(true);
    };
    refresh();
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [recoveryKey]);

  async function reconcileRequest() {
    if (!recoveryKey || !pending || !manuallyReconciled) return;
    try {
      await withPendingLock(recoveryKey, async () => {
        const current = readPending(recoveryKey);
        if (current?.requestId !== pending.requestId || current?.notificationId !== pending.notificationId)
          throw new Error("The pending request changed. Review its outcome again.");
        clearPending(recoveryKey, pending.requestId);
      });
      setPending(readPending(recoveryKey)); setReq(null); setManuallyReconciled(false);
    } catch { setRecoveryError("Could not clear the reconciled marker. No new request was sent."); }
  }
  const activeWard = wards.includes(ward) ? ward : wards[0] ?? ward;
  const nameOf = (id: string) => team.find((n) => n.id === id)?.name ?? "Nurse";
  const needLabel = (v: Need) => NEEDS.find((n) => n.value === v)!.label;

  // Clock for countdowns and timeouts; live mode also checks replies every 5 seconds.
  useEffect(() => {
    if (!req) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    const r = live ? setInterval(() => void sentQ.refetch(), 5000) : null;
    return () => { clearInterval(t); if (r) clearInterval(r); };
  }, [req, live]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live: pick up the nurse's Accept / Decline from the phone app.
  useEffect(() => {
    if (!live || !req || !sentQ.data) return;
    let attempts = req.attempts;
    for (const a of attempts) {
      if ((a.state !== "waiting" && a.state !== "no_answer") || !a.messageId) continue;
      const m = sentQ.data.find((x) => x.id === a.messageId);
      if (m?.response) attempts = applyReply(attempts, a.nurseId, m.response);
    }
    if (attempts !== req.attempts) setReq({ ...req, attempts });
  }, [sentQ.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Time out locally; every later request still requires explicit approval.
  useEffect(() => {
    if (!req) return;
    const timed = applyTimeout(req.attempts, now);
    if (timed.some((a, i) => a.state !== req.attempts[i]?.state)) { setReq({ ...req, attempts: timed }); return; }
    // Every recipient requires supervisor review; no automatic live escalation.
  }, [req, now]);

  async function sendTo(nurseId: string, r: ActiveRequest) {
    if (sendingRef.current || (!demo && (!live || !recoveryReady || !!recoveryError))) return;
    sendingRef.current = true;
    setSending(true);
    const where = `${r.ward}${r.bed ? `, ${r.bed}` : ""}`;
    const subject = `${r.urgent ? "Urgent: " : ""}${needLabel(r.need)} · ${where}`;
    const message = `${needLabel(r.need)} needed at ${where}. Requested by ${user?.full_name ?? "the ward"}.${r.note ? ` Note: ${r.note}` : ""} Please accept or decline.`;
    const attempt: Attempt = { nurseId, nurseName: nameOf(nurseId), sentAt: Date.now(), state: "waiting", simulated: demo };
    try {
      if (live) {
        if (!recoveryKey) throw new Error("No active hospital.");
        await withPendingLock(recoveryKey, async () => {
          if (readPending(recoveryKey)) throw new Error("An earlier request needs reconciliation. Review Notifications before sending again.");
          const marker: PendingOperation = { requestId: crypto.randomUUID() };
          savePending(recoveryKey, marker); setPending(marker);
          const res = await sendToPhones({ data: { nurse_ids: [nurseId], category: "assistance", priority: r.urgent ? "urgent" : "normal", subject, message, requires_ack: true } });
          const id = res.notification_ids[0];
          if (id) {
            attempt.messageId = id;
            const stored = { ...marker, notificationId: id };
            savePending(recoveryKey, stored); setPending(stored);
          } else {
            attempt.state = "not_delivered";
            clearPending(recoveryKey, marker.requestId); setPending(null);
          }
        });
      } else {
        addNotification({ recipients: [attempt.nurseName], category: "assistance", priority: r.urgent ? "urgent" : "normal", subject, message, requiresAck: true });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Outcome unknown. Check notification history.");
      attempt.state = "uncertain";
    } finally {
      setReq((cur) => (cur ? { ...cur, attempts: [...cur.attempts, attempt] } : cur));
      sendingRef.current = false;
      setSending(false);
    }
  }

  const start = () => {
    if (!demo && (!recoveryReady || pending || recoveryError)) return;
    const kind = NEEDS.find((n) => n.value === need)!;
    const result = recommendForRequest(team, { ward: activeWard, priority: urgent ? "urgent" : "routine", heavy: kind.heavy });
    setNow(Date.now());
    setReq({ ward: activeWard, bed: bed.trim(), need, urgent, note: note.trim(), ranked: result.recommendations.map((x) => x.nurse.id), attempts: [] });
  };
  const simulate = (nurseId: string, reply: "accepted" | "declined" | "timeout") => {
    if (!req) return;
    if (reply === "timeout") setReq({ ...req, attempts: req.attempts.map((a) => (a.nurseId === nurseId && a.state === "waiting" ? { ...a, sentAt: Date.now() - ANSWER_TIMEOUT_MS } : a)) });
    else setReq({ ...req, attempts: applyReply(req.attempts, nurseId, reply) });
  };

  const step = req ? nextStep(req.ranked, req.attempts, now) : null;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <header>
        <h1 className="text-lg font-semibold text-[var(--lg-ink)]">{ui("Request a nurse")}</h1>
        <p className="mt-1 text-sm text-[var(--lg-body)]">{ui("Review a suggested recipient, confirm eligibility and approve each support request. Acceptance does not transfer a clinical assignment.")}</p>
        {!demo && <p className="mt-2 text-sm text-[var(--lg-muted)]">{ui("Live workload, shift coverage and qualifications are not connected. Verify these with the ward before approval; a physiological indicator alone does not establish capacity.")}</p>}
        {demo && <p className="mt-1 text-[11px] text-[var(--lg-faint)]">{ui("Demo: sample nurses, no real phones.")}</p>}
      </header>

      {!demo && recoveryError && <p role="alert" className="text-sm text-destructive">{recoveryError}</p>}
      {!demo && pending && <section className="space-y-3 rounded-xl border p-4 text-sm">
        <p>{ui("A previous support request is stored or uncertain. No automatic resend will occur. ")}{pending.notificationId ? `Notification reference: ${pending.notificationId}.` : "The previous request may have been saved even if no receipt arrived."}</p>
        <a href="/notifications" className="underline">{ui("Review notification history")}</a>
        <label className="flex items-start gap-2"><input type="checkbox" checked={manuallyReconciled} onChange={(e) => setManuallyReconciled(e.target.checked)} />{ui("I checked the stored history and confirmed the previous request's outcome with the nurse or ward before asking anyone else.")}</label>
        <Button variant="outline" disabled={!manuallyReconciled || sending} onClick={() => void reconcileRequest()}>{ui("Clear reconciled request")}</Button>
      </section>}
      {!req ? (
        <section className="space-y-4 rounded-xl border border-[var(--lg-line)] bg-[var(--lg-surface)] p-5 shadow-xs">
          <div>
            <span className="text-xs font-semibold text-[var(--lg-ink)]">{ui("1. Where?")}</span>
            <div className="mt-2 flex flex-wrap gap-2">
              {wards.map((w) => (
                <button key={w} type="button" aria-pressed={w === activeWard} onClick={() => setWard(w)} className={cn("rounded-full border px-3 py-1.5 text-sm", w === activeWard ? "border-[var(--lg-teal)] bg-[var(--lg-teal)] text-[var(--lg-on)]" : "border-[var(--lg-line)] text-[var(--lg-ink)] hover:border-[var(--lg-faint)]")}>{w}</button>
              ))}
            </div>
            <input value={bed} onChange={(e) => setBed(e.target.value)} maxLength={30} placeholder={ui("Bed or room (optional), e.g. Bed 12")} className="mt-2 h-10 w-full rounded-md border border-[var(--lg-line)] px-3 text-sm" />
          </div>
          <div>
            <span className="text-xs font-semibold text-[var(--lg-ink)]">{ui("2. What is needed?")}</span>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {NEEDS.map((n) => (
                <button key={n.value} type="button" aria-pressed={need === n.value} onClick={() => setNeed(n.value)} className={cn("rounded-lg border p-3 text-left text-sm", need === n.value ? "border-[var(--lg-teal)] bg-[var(--lg-tealbg)] font-semibold text-[var(--lg-teal)]" : "border-[var(--lg-line)] text-[var(--lg-ink)] hover:border-[var(--lg-faint)]")}>{ui(n.label)}</button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-[var(--lg-ink)]">{ui("3. How urgent?")}</span>
            {[true, false].map((u) => (
              <button key={String(u)} type="button" aria-pressed={urgent === u} onClick={() => setUrgent(u)} className={cn("rounded-full border px-3 py-1.5 text-sm", urgent === u ? (u ? "border-[var(--lg-bad)] bg-[var(--lg-bad)] text-[var(--lg-on)]" : "border-[var(--lg-teal)] bg-[var(--lg-teal)] text-[var(--lg-on)]") : "border-[var(--lg-line)] text-[var(--lg-ink)]")}>{u ? ui("Urgent") : ui("Routine")}</button>
            ))}
          </div>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} placeholder={ui("Short note (optional)")} className="h-10 w-full rounded-md border border-[var(--lg-line)] px-3 text-sm" />
          <Button disabled={(!demo && (!live || !recoveryReady || !!pending || !!recoveryError)) || nursesQ.isLoading || nursesQ.isError || predsQ.isError} onClick={start} className="h-11 w-full bg-[var(--lg-teal)] text-sm font-semibold text-[var(--lg-on)] hover:bg-[var(--lg-ink2)]"><Send className="mr-2 h-4 w-4" />{ui(" Review suggested recipient")}</Button>
        </section>
      ) : (
        <section className="space-y-4 rounded-xl border border-[var(--lg-line)] bg-[var(--lg-surface)] p-5 shadow-xs">
          <div className="text-sm text-[var(--lg-ink)]"><strong>{req.urgent ? "Urgent: " : ""}{needLabel(req.need)}</strong> · {req.ward}{req.bed ? `, ${req.bed}` : ""}</div>

          {step?.kind === "done" && (
            <div className="flex items-center gap-2 rounded-lg bg-[var(--lg-okbg)] p-3 text-sm font-semibold text-[var(--lg-okt)]"><CheckCircle2 className="h-5 w-5" /> {nameOf(step.nurseId)}{ui(" accepted the request. Confirm coverage with the ward before changing assignments.")}</div>
          )}
          {step?.kind === "escalate" && (
            <div className="flex items-start gap-2 rounded-lg bg-[var(--lg-badbg)] p-3 text-sm text-[var(--lg-badt)]"><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" /> {step.reason}</div>
          )}

          <ol className="space-y-2">
            {req.attempts.map((a) => (
              <li key={a.nurseId} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--lg-line)] p-3">
                <div className="flex items-center gap-2 text-sm">
                  {a.state === "waiting" && <Loader2 className="h-4 w-4 animate-spin text-[var(--lg-teal)]" />}
                  {a.state === "accepted" && <CheckCircle2 className="h-4 w-4 text-[var(--lg-okt)]" />}
                  {(a.state === "declined" || a.state === "not_delivered") && <XCircle className="h-4 w-4 text-[var(--lg-badt)]" />}
                  {a.state === "no_answer" && <Clock className="h-4 w-4 text-[var(--lg-warnt)]" />}
                  <span className="font-medium text-[var(--lg-ink)]">{a.nurseName}</span>
                  <span className="text-[var(--lg-muted)]">
                    {a.state === "waiting" && `got the details on her phone · waiting ${Math.ceil(Math.max(0, ANSWER_TIMEOUT_MS - (now - a.sentAt)) / 1000)}s`}
                    {a.state === "accepted" && "accepted"}
                    {a.state === "declined" && "declined"}
                    {a.state === "no_answer" && "didn't answer in time"}
                    {a.state === "not_delivered" && "not stored; no notification created"}
                    {a.state === "uncertain" && "outcome unknown; check history before retrying"}
                  </span>
                </div>
                {demo && a.state === "waiting" && (
                  <div className="flex shrink-0 gap-1">
                    <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => simulate(a.nurseId, "accepted")}>{ui("She accepts")}</Button>
                    <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => simulate(a.nurseId, "declined")}>{ui("Declines")}</Button>
                    <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => simulate(a.nurseId, "timeout")}>{ui("No answer")}</Button>
                  </div>
                )}
              </li>
            ))}
            {step?.kind === "send" && <li className="space-y-2 p-3 text-sm">
              <p>{ui("Suggested recipient: ")}<strong>{nameOf(step.nurseId)}</strong>{ui(". Verify current capacity, qualifications and coverage before sending.")}</p>
              <Button disabled={sending || (!demo && (!live || !!pending || !!recoveryError))} onClick={() => void sendTo(step.nurseId, req)}>{sending ? "Saving request..." : "Approve and notify nurse"}</Button>
            </li>}
          </ol>

          {req.attempts.some((a) => a.state === "waiting") && (
            <p className="flex items-start gap-1.5 text-[11px] text-[var(--lg-faint)]"><Smartphone className="mt-0.5 h-3.5 w-3.5 shrink-0" />{ui(" Her phone shows \"Assistance requested\". She opens the app to see where, what and who asked, then taps Accept or Decline. After 2 minutes without a reply, live routing pauses for supervisor follow-up. Push submission does not confirm device delivery.")}</p>
          )}
          <Button disabled={sending || (!demo && req.attempts.some((a) => ["waiting", "no_answer", "uncertain"].includes(a.state)))} variant="outline" onClick={() => setReq(null)} className="h-9 w-full text-sm"><RotateCcw className="mr-2 h-4 w-4" />{ui(" New request")}</Button>
        </section>
      )}
    </div>
  );
}
