import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { useAddAction, useApproveIntervention, useFindIntervention } from "@/lib/queries";
import { ACTION_LABELS, useStore, type ActionType } from "@/lib/store";
import {
  clearPending,
  pendingKey,
  readPending,
  savePending,
  withPendingLock,
  type PendingOperation,
} from "@/lib/pending-operations";
import { useT, type StringKey } from "@/lib/i18n";

/** Manual action form for one nurse. Staff record actions themselves; nothing is automated. */
export function ActionForm({
  nurseId,
  predictionId,
}: {
  nurseId: string;
  predictionId: string | null;
}) {
  const { user, org, isDemoMode } = useStore();
  const scopeKey =
    !isDemoMode && user && org.status === "ready" && org.activeHospitalId
      ? pendingKey("approval", user.id, org.activeHospitalId, nurseId)
      : null;
  return (
    <ScopedActionForm
      key={scopeKey ?? `demo:${nurseId}`}
      nurseId={nurseId}
      predictionId={predictionId}
      scopeKey={scopeKey}
    />
  );
}

function ScopedActionForm({
  nurseId,
  predictionId,
  scopeKey,
}: {
  nurseId: string;
  predictionId: string | null;
  scopeKey: string | null;
}) {
  const t = useT();
  const add = useAddAction();
  const approve = useApproveIntervention();
  const find = useFindIntervention();
  const [recovered, setRecovered] = useState<PendingOperation | null>(null);
  const [recoveryError, setRecoveryError] = useState("");
  const [ready, setReady] = useState(!scopeKey);
  const [busy, setBusy] = useState(false);
  const operationInFlight = useRef(false);
  const [notify, setNotify] = useState(false);
  const [pendingApproval, setPendingApproval] = useState<{
    requestId: string;
    nurseId: string;
    predictionId: string | null;
    actionType: ActionType;
    note: string;
  } | null>(null);
  const approvalRef = useRef<typeof pendingApproval>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [type, setType] = useState<ActionType>("checked");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!scopeKey) return;
    try {
      const marker = readPending(scopeKey);
      setRecovered(marker);
      if (marker) {
        setNotify(true);
        setType(marker.actionType ?? "checked");
      }
    } catch {
      setRecoveryError(
        "Recovery storage could not be read. Reconcile notification history before approving another support message.",
      );
    }
    setReady(true);
  }, [scopeKey]);

  async function reconcile() {
    if (!scopeKey || !recovered || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    try {
      await withPendingLock(scopeKey, async () => {
        const id = await find.mutateAsync({ requestId: recovered.requestId, nurseId });
        if (!id) {
          toast.info(
            "No saved approval found yet. It may still be in flight. Re-enter the original note to retry with the same request ID.",
          );
          return;
        }
        clearPending(scopeKey, recovered.requestId);
        approvalRef.current = null;
        setPendingApproval(null);
        setRecovered(null);
        setSavedMessage(id);
        setNotify(false);
        setNote("");
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not reconcile approval.");
    } finally {
      operationInFlight.current = false;
      setBusy(false);
    }
  }

  async function reviewCurrentPrediction() {
    if (!scopeKey || !recovered || operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    try {
      await withPendingLock(scopeKey, async () => {
        const marker = readPending(scopeKey);
        if (!marker || marker.requestId !== recovered.requestId || marker.notificationId)
          throw new Error("Check the saved approval before changing its context.");
        const reviewed = { ...marker, predictionId };
        savePending(scopeKey, reviewed); // Same ID: a previously committed action cannot execute twice.
        setRecovered(reviewed);
        approvalRef.current = null;
        setPendingApproval(null);
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update review context.");
    } finally {
      operationInFlight.current = false;
      setBusy(false);
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (operationInFlight.current || busy || add.isPending || approve.isPending) return;
    if (notify) {
      if (!scopeKey || !ready || recoveryError) {
        toast.error(
          "An active hospital and working recovery storage are required for support approval.",
        );
        return;
      }
      operationInFlight.current = true;
      setBusy(true);
      try {
        await withPendingLock(scopeKey, async () => {
          const existing = readPending(scopeKey);
          const knownId = approvalRef.current?.requestId ?? recovered?.requestId;
          if (knownId && !existing)
            throw new Error(
              "This approval was reconciled in another tab. Reload before continuing.",
            );
          if (existing && existing.requestId !== knownId)
            throw new Error(
              "Another approval is pending. Reload and check its saved status first.",
            );
          const approval = approvalRef.current ?? {
            requestId: existing?.requestId ?? crypto.randomUUID(),
            nurseId,
            predictionId: existing ? (existing.predictionId ?? null) : predictionId,
            actionType: existing?.actionType ?? type,
            note: note.trim(),
          };
          const marker: PendingOperation = {
            requestId: approval.requestId,
            predictionId: approval.predictionId,
            actionType: approval.actionType,
          };
          savePending(scopeKey, marker); // Must succeed before any network write.
          approvalRef.current = approval;
          setPendingApproval(approval);
          setRecovered(marker);
          const id = await approve.mutateAsync(approval);
          const receipt = { ...marker, notificationId: id };
          savePending(scopeKey, receipt); // Retain success until explicitly reconciled; queued tabs cannot repeat it.
          setSavedMessage(id);
          approvalRef.current = null;
          setPendingApproval(null);
          setRecovered(receipt);
          setNote("");
          setNotify(false);
          toast.success(
            "Support action and nurse inbox message recorded. Awaiting acknowledgement.",
          );
        });
      } catch (err) {
        // Keep the opaque marker even after a transport error. Manual logging is separate.
        toast.error(err instanceof Error ? err.message : "Approval could not be confirmed.");
      } finally {
        operationInFlight.current = false;
        setBusy(false);
      }
      return;
    }
    add.mutate(
      { nurse_id: nurseId, prediction_id: predictionId, action_type: type, note: note.trim() },
      {
        onSuccess: () => {
          setNote("");
          setType("checked");
          toast.success(t("actionform.saved"));
        },
        onError: (err) => toast.error(err.message),
      },
    );
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-2">
        <Label>{t("actionform.action")}</Label>
        <RadioGroup
          disabled={busy || (notify && !!pendingApproval) || approve.isPending}
          value={type}
          onValueChange={(v) => setType(v as ActionType)}
        >
          {(Object.keys(ACTION_LABELS) as ActionType[]).map((k) => (
            <div key={k} className="flex items-center gap-2">
              <RadioGroupItem value={k} id={`${nurseId}-${k}`} />
              <Label htmlFor={`${nurseId}-${k}`} className="font-normal">
                {t(`action.${k}` as StringKey)}
              </Label>
            </div>
          ))}
        </RadioGroup>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${nurseId}-note`}>{t("actionform.notes")}</Label>
        <Textarea
          id={`${nurseId}-note`}
          disabled={busy || (notify && !!pendingApproval) || approve.isPending}
          rows={3}
          maxLength={notify ? 800 : 1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={notify}
          disabled={busy || approve.isPending}
          onChange={(e) => setNotify(e.target.checked)}
        />
        Record this action and send the note to the nurse inbox for acknowledgement.
      </label>
      {notify && (
        <p className="text-xs text-muted-foreground">
          Review the nurse-facing note before approval. This records a support proposal, not a
          completed break or assignment. Inbox delivery only; Firebase push is not submitted by this
          action.
        </p>
      )}
      {recoveryError && (
        <p role="alert" className="text-sm text-destructive">
          {recoveryError} Manual action logging remains available.
        </p>
      )}
      {recovered && (
        <div className="space-y-2 text-sm">
          <p>
            A previous approval is stored or needs reconciliation. No note was stored in this
            browser. Check its saved status, or re-enter the original note to retry the same request
            ID.
          </p>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void reconcile()}>
            Check saved approval
          </Button>
        </div>
      )}
      {recovered && !recovered.notificationId && recovered.predictionId !== predictionId && (
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void reviewCurrentPrediction()}
        >
          Review current prediction for retry
        </Button>
      )}
      {pendingApproval && !approve.isPending && (
        <p role="status" className="text-sm">
          Outcome not confirmed. Retry preserves the original request ID to prevent duplicates.
          Check Activity History before starting another intervention.
        </p>
      )}
      {savedMessage && (
        <p role="status" className="text-sm">
          Recorded in Activity History and Notifications. Awaiting the nurse's response; no recovery
          outcome is implied.
        </p>
      )}
      <Button
        type="submit"
        className="w-full"
        disabled={
          busy ||
          add.isPending ||
          approve.isPending ||
          (notify && (!note.trim() || !ready || !!recoveryError))
        }
      >
        {add.isPending || approve.isPending
          ? t("actionform.saving")
          : notify
            ? "Approve support and notify"
            : t("actionform.save")}
      </Button>
    </form>
  );
}
