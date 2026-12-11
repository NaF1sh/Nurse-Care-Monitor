import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { useAddAction, useApproveIntervention } from "@/lib/queries";
import { ACTION_LABELS, type ActionType } from "@/lib/store";
import { useT, type StringKey } from "@/lib/i18n";

/** Manual action form for one nurse. Staff record actions themselves; nothing is automated. */
export function ActionForm({
  nurseId,
  predictionId,
}: {
  nurseId: string;
  predictionId: string | null;
}) {
  const t = useT();
  const add = useAddAction();
  const approve = useApproveIntervention();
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

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (add.isPending || approve.isPending) return;
    if (notify) {
      const approval = approvalRef.current ?? {
        requestId: crypto.randomUUID(),
        nurseId,
        predictionId,
        actionType: type,
        note: note.trim(),
      };
      approvalRef.current = approval;
      setPendingApproval(approval);
      approve.mutate(approval, {
        onSuccess: (id) => {
          setSavedMessage(id);
          approvalRef.current = null;
          setPendingApproval(null);
          setNote("");
          setNotify(false);
          toast.success(
            "Support action and nurse inbox message recorded. Awaiting acknowledgement.",
          );
        },
        onError: (err) => {
          if (err.message.includes("requires migration")) {
            approvalRef.current = null;
            setPendingApproval(null);
            setNotify(false);
          }
          toast.error(err.message);
        },
      });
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
          disabled={!!pendingApproval || approve.isPending}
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
          disabled={!!pendingApproval || approve.isPending}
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
          disabled={!!pendingApproval || approve.isPending}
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
        disabled={add.isPending || approve.isPending || (notify && !note.trim())}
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
