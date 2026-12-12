import { useUiText } from "@/lib/i18n";
import { createFileRoute } from "@tanstack/react-router";
import {
  Bell,
  CheckCircle2,
  Clock,
  Filter,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  UserCheck,
  Users,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { sendNurseNotifications } from "@/lib/notifications.functions";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useStore, WARDS, type NotificationItem } from "@/lib/store";
import { useNurses, useSentNotifications, type SentNotification } from "@/lib/queries";
import { fmtTimeSec } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/notifications")({
  head: () => ({
    meta: [
      { title: "Notifications & Staff Messaging — NurseCare Monitor" },
      { name: "description", content: "Targeted push messaging and acknowledgment tracking for hospital workforce." },
      { property: "og:title", content: "Notifications & Staff Messaging — NurseCare Monitor" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: () => (
    <AppShell title="Notifications & Messaging">
      <NotificationsPage />
    </AppShell>
  ),
});

function NotificationsPage() {
  const ui = useUiText();
  const { notifications, addNotification, updateNotificationStatus, isDemoMode, org } = useStore();
  const sendToPhones = useServerFn(sendNurseNotifications);
  const [sending, setSending] = useState(false);
  // Real delivery only inside an active hospital workspace; the demo stays local and says so.
  const liveWorkspace = !isDemoMode && org.status === "ready";
  const nursesQuery = useNurses();
  const nurses = nursesQuery.data ?? [];

  // Form state
  const [selectedRecipients, setSelectedRecipients] = useState<string[]>([]);
  const [category, setCategory] = useState<NotificationItem["category"]>("check_in");
  const [priority, setPriority] = useState<"normal" | "urgent" | "critical">("normal");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [requiresAck, setRequiresAck] = useState(true);

  // Filter state
  const [filterCategory, setFilterCategory] = useState<string>("all");
  const [search, setSearch] = useState("");

  const handleSelectNurse = (name: string) => {
    setSelectedRecipients((prev) =>
      prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]
    );
  };

  const handleSelectWard = (ward: string) => {
    const wardNurses = nurses.filter((n) => n.ward === ward).map((n) => n.full_name);
    setSelectedRecipients((prev) => Array.from(new Set([...prev, ...wardNurses])));
    toast.info(`Added all nurses in ${ward} Ward`);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedRecipients.length === 0) {
      toast.error("Please select at least one recipient.");
      return;
    }
    if (!message.trim()) {
      toast.error("Please enter a message.");
      return;
    }

    const finalSubject = subject.trim() || "Supervisor Coordination Message";
    if (!liveWorkspace) {
      addNotification({ recipients: selectedRecipients, category, priority, subject: finalSubject, message: message.trim(), requiresAck });
      toast.success(`Notification recorded for ${selectedRecipients.length} staff member${selectedRecipients.length > 1 ? "s" : ""}`, { description: "Saved to this session only. No phone message was sent." });
      setMessage("");
      setSubject("");
      return;
    }
    const nurseIds = nurses.filter((n) => selectedRecipients.includes(n.full_name)).map((n) => n.id);
    if (nurseIds.length === 0) {
      toast.error("Select nurses from this hospital (ward-wide recipients are expanded to nurses).");
      return;
    }
    setSending(true);
    try {
      const r = await sendToPhones({ data: { nurse_ids: nurseIds, category, priority, subject: finalSubject, message: message.trim(), requires_ack: requiresAck } });
      addNotification({ recipients: selectedRecipients, category, priority, subject: finalSubject, message: message.trim(), requiresAck });
      const pushNote =
        r.push_status === "sent" ? `Firebase accepted push submissions for ${r.devices_notified} device${r.devices_notified === 1 ? "" : "s"}. Device delivery is unverified.`
        : r.push_status === "unavailable" ? `Push is not configured on the server (${r.push_problem === "not_json" ? "FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON" : r.push_problem === "missing_fields" ? "FIREBASE_SERVICE_ACCOUNT_JSON is not a service-account key" : "FIREBASE_SERVICE_ACCOUNT_JSON is missing"}); nurses see it when they open the app.`
        : r.push_status === "no_devices" ? "No registered phones yet; nurses see it when they open the app."
        : "Push delivery failed; nurses see it when they open the app.";
      if (r.stored > 0) toast.success(`Message saved for ${r.stored} nurse${r.stored === 1 ? "" : "s"}`, { description: pushNote });
      if (r.rejected > 0) toast.error(`${r.rejected} recipient${r.rejected === 1 ? " was" : "s were"} not allowed (not in your current department or shift).`);
      if (r.stored > 0) {
        setMessage("");
        setSubject("");
      }
    } catch {
      toast.error("Could not send the message.");
    } finally {
      setSending(false);
    }
  };

  const filteredNotifs = notifications.filter((n) => {
    const matchesCat = filterCategory === "all" || n.category === filterCategory;
    const matchesSearch =
      search === "" ||
      n.subject.toLowerCase().includes(search.toLowerCase()) ||
      n.message.toLowerCase().includes(search.toLowerCase()) ||
      n.recipients.some((r) => r.toLowerCase().includes(search.toLowerCase()));
    return matchesCat && matchesSearch;
  });

  return (
    <div className="space-y-6">
      {/* Top Composer & Live Phone Mockup Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Composer (7 Cols) */}
        <Card className="rounded-2xl border-[#E2E7EF] p-6 shadow-2xs bg-white lg:col-span-7">
          <div className="flex items-center justify-between pb-4 border-b border-[#E2E7EF]">
            <div className="flex items-center gap-2.5">
              <div className="grid h-8 w-8 place-items-center rounded-xl bg-[#E5E9FD] text-[#005859]">
                <Send className="h-4 w-4" />
              </div>
              <div>
                <CardTitle className="text-base font-extrabold text-[#08242d]">{ui(" Compose Targeted Notification ")}</CardTitle>
                <p className="text-xs text-[#64748B]">
                  {liveWorkspace
                    ? "Sends to each nurse's NurseCare mobile app. Only nurses you currently supervise can be messaged."
                    : "Demo: records the message here only. No phone message is sent."}
                </p>
              </div>
            </div>
            {liveWorkspace ? (
              <span className="rounded-full bg-[#DCFCE7] px-2.5 py-0.5 text-[11px] font-extrabold text-[#166534]">{ui(" LIVE · SENDS TO MOBILE APP ")}</span>
            ) : (
              <span className="rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-extrabold text-[#92400E]">{ui(" DEMO · NO PHONE DELIVERY ")}</span>
            )}
          </div>

          <form onSubmit={handleSend} className="mt-5 space-y-4">
            {/* Quick Recipient Selector */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-[#08242d]">{ui(" Select Recipients (")}{selectedRecipients.length})
                </label>
                <div className="flex gap-1 text-[11px] font-bold text-[#005859]">
                  <span className="text-[#8E9FB8]">{ui("Ward Quick-Select:")}</span>
                  {WARDS.slice(0, 3).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => handleSelectWard(w)}
                      className="hover:underline ml-1"
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>

              {/* Recipient Chips */}
              <div className="flex flex-wrap gap-1.5 min-h-12 rounded-xl border border-[#D9E0EB] bg-[#F8FAFC] p-2.5">
                {nurses.map((n) => {
                  const isSelected = selectedRecipients.includes(n.full_name);
                  return (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => handleSelectNurse(n.full_name)}
                      className={cn(
                        "rounded-lg px-2 py-1 text-xs font-semibold transition-colors",
                        isSelected
                          ? "bg-[#005859] text-white"
                          : "bg-white border border-[#D9E0EB] text-[#08242d] hover:border-[#005859]"
                      )}
                    >
                      {n.full_name.split(" ")[0]} ({n.ward})
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Category & Priority Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-[#08242d] mb-1">{ui("Category")}</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as typeof category)}
                  className="w-full h-9 rounded-xl border border-[#D9E0EB] bg-white px-3 text-xs font-semibold text-[#08242d] outline-hidden cursor-pointer"
                >
                  <option value="check_in">{ui("Private Check-in Request")}</option>
                  <option value="assistance">{ui("Assistance Request")}</option>
                  <option value="break_coverage">{ui("Break Coverage Coordination")}</option>
                  <option value="supervisor_msg">{ui("Direct Supervisor Message")}</option>
                  <option value="announcement">{ui("General Ward Announcement")}</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#08242d] mb-1">{ui("Priority")}</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as typeof priority)}
                  className="w-full h-9 rounded-xl border border-[#D9E0EB] bg-white px-3 text-xs font-semibold text-[#08242d] outline-hidden cursor-pointer"
                >
                  <option value="normal">{ui("Normal Priority")}</option>
                  <option value="urgent">{ui("Urgent Priority (Sound + Haptic)")}</option>
                  <option value="critical">{ui("Critical Attention Needed")}</option>
                </select>
              </div>
            </div>

            {/* Subject */}
            <div>
              <label className="block text-xs font-bold text-[#08242d] mb-1">{ui("Subject Header")}</label>
              <Input
                placeholder={ui("e.g. Check-in Request: ICU Ward Support")}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="h-9 text-xs rounded-xl"
              />
            </div>

            {/* Message Body */}
            <div>
              <label className="block text-xs font-bold text-[#08242d] mb-1">{ui("Message")}</label>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={3}
                placeholder={ui("Write your direct instruction or assistance query…")}
                className="w-full rounded-xl border border-[#D9E0EB] bg-white p-3 text-xs font-medium text-[#08242d] outline-hidden focus:border-[#005859] focus:ring-1 focus:ring-[#005859]"
              />
            </div>

            {/* Acknowledgment Requirement Checkbox */}
            <div className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                id="req-ack"
                checked={requiresAck}
                onChange={(e) => setRequiresAck(e.target.checked)}
                className="rounded border-[#D9E0EB] text-[#005859] focus:ring-[#005859]"
              />
              <label htmlFor="req-ack" className="text-xs font-semibold text-[#08242d] cursor-pointer">{ui(" Require immediate recipient acknowledgment on mobile screen ")}</label>
            </div>

            <Button
              type="submit"
              disabled={sending}
              className="w-full h-10 rounded-xl bg-[#005859] hover:bg-[#076669] font-extrabold text-xs text-white"
            >
              <Send className="mr-2 h-4 w-4" />{ui(" Dispatch Notification (")}{selectedRecipients.length}{ui(" Recipient")}{selectedRecipients.length === 1 ? "" : "s"})
            </Button>
          </form>
        </Card>

        {/* Live Phone Preview (5 Cols) */}
        <Card className="rounded-2xl border-[#E2E7EF] p-6 shadow-2xs bg-white lg:col-span-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-[#E2E7EF]">
              <span className="text-xs font-extrabold text-[#08242d] flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-[#005859]" />{ui(" Mobile Companion Preview ")}</span>
              <span className="text-[10px] text-[#8E9FB8]">{ui("Android 14 • Wearable Paired")}</span>
            </div>

            <p className="mt-3 text-xs text-[#64748B]">{ui(" This preview illustrates how the dispatched message renders on a nurse or support staff member's device. ")}</p>

            {/* Mobile Device Frame */}
            <div className="mt-4 mx-auto w-full max-w-[300px] rounded-3xl border-4 border-[#08242d] bg-[#F4F6FB] p-3.5 shadow-xl">
              <div className="mx-auto mb-2.5 h-1.5 w-14 rounded-full bg-[#CBD5E1]" />

              {/* Status bar */}
              <div className="flex items-center justify-between px-1 text-[10px] text-[#64748B] mb-2 font-mono">
                <span>09:41</span>
                <span>{ui("5G • 85%")}</span>
              </div>

              {/* Interactive Push Card */}
              <div className="rounded-2xl border border-[#E2E7EF] bg-white p-3.5 shadow-md">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <span className="grid h-5 w-5 place-items-center rounded-md bg-[#C9F3DD] text-[10px] font-black text-[#08242d]">{ui(" W ")}</span>
                    <span className="text-[11px] font-extrabold text-[#08242d]">{ui("NurseCare Monitor Hospital")}</span>
                  </div>
                  <span className="text-[9px] text-[#8E9FB8]">{ui("now")}</span>
                </div>

                <p className="mt-2 text-xs font-extrabold text-[#08242d]">
                  {subject.trim() || (category === "check_in" ? "Supervisor Check-in Request" : "Team Notification")}
                </p>
                <p className="mt-1 text-[11px] text-[#64748B] leading-relaxed break-words">
                  {message.trim() || "Please confirm your availability and status for upcoming ward coverage."}
                </p>

                {requiresAck && (
                  <div className="mt-3 flex gap-1.5 border-t border-[#EEF2F7] pt-2.5">
                    <button
                      type="button"
                      className="flex-1 rounded-lg bg-[#005859] py-1 text-[10px] font-bold text-white shadow-xs"
                    >{ui(" Acknowledge ")}</button>
                    <button
                      type="button"
                      className="flex-1 rounded-lg border border-[#E2E7EF] bg-white py-1 text-[10px] font-bold text-[#64748B]"
                    >{ui(" Reply ")}</button>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="mt-4 rounded-xl bg-[#EEF2F7] p-3 text-[11px] text-[#64748B] text-center">{ui(" Staff acknowledgments synchronize immediately with the supervisor dashboard in real-time. ")}</div>
        </Card>
      </div>

      {liveWorkspace && <RepliesCard nurses={nurses} />}

      {/* Notification Center & Delivery Status Table: local demo history only. In a live workspace the
          RepliesCard above shows real delivery and replies, so sample rows and "Simulate Ack" must not appear. */}
      {!liveWorkspace && (
      <Card className="rounded-2xl border-[#E2E7EF] shadow-2xs bg-white overflow-hidden">
        <div className="p-5 border-b border-[#E2E7EF] flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base font-extrabold text-[#08242d]">{ui(" Notification Dispatch History & Delivery Tracking ")}</CardTitle>
            <p className="text-xs text-[#64748B]">{ui(" Real-time audit log of all messages, delivery verifications and mobile acknowledgments. ")}</p>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              className="h-8 rounded-lg border border-[#D9E0EB] bg-white px-2.5 text-xs font-semibold text-[#08242d]"
            >
              <option value="all">{ui("All Categories")}</option>
              <option value="check_in">{ui("Check-in")}</option>
              <option value="assistance">{ui("Assistance")}</option>
              <option value="break_coverage">{ui("Break Coverage")}</option>
              <option value="supervisor_msg">{ui("Direct Message")}</option>
            </select>
          </div>
        </div>

        <Table>
          <TableHeader>
            <TableRow className="bg-[#F8FAFC]">
              <TableHead className="text-[11px] font-extrabold uppercase text-[#64748B]">{ui("Time")}</TableHead>
              <TableHead className="text-[11px] font-extrabold uppercase text-[#64748B]">{ui("Category")}</TableHead>
              <TableHead className="text-[11px] font-extrabold uppercase text-[#64748B]">{ui("Recipients")}</TableHead>
              <TableHead className="text-[11px] font-extrabold uppercase text-[#64748B]">{ui("Message Content")}</TableHead>
              <TableHead className="text-[11px] font-extrabold uppercase text-[#64748B]">{ui("Delivery Status")}</TableHead>
              <TableHead className="text-right text-[11px] font-extrabold uppercase text-[#64748B]">{ui("Actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredNotifs.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-xs text-[#64748B]">{ui(" No notifications match your filters. ")}</TableCell>
              </TableRow>
            ) : (
              filteredNotifs.map((n) => (
                <TableRow key={n.id}>
                  <TableCell className="whitespace-nowrap font-mono text-xs text-[#64748B]">
                    {fmtTimeSec(n.sentAt)}
                  </TableCell>
                  <TableCell>
                    <span className="rounded-md bg-[#EEF2F7] px-2 py-0.5 text-xs font-bold text-[#08242d] capitalize">
                      {n.category.replace("_", " ")}
                    </span>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1 max-w-xs">
                      {n.recipients.map((r) => (
                        <span key={r} className="rounded bg-[#E5E9FD] px-1.5 py-0.5 text-[11px] font-bold text-[#005859]">
                          {r}
                        </span>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-xs">
                    <p className="text-xs font-bold text-[#08242d] truncate">{n.subject}</p>
                    <p className="text-[11px] text-[#64748B] truncate">{n.message}</p>
                  </TableCell>
                  <TableCell>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold capitalize",
                        n.status === "acknowledged" || n.status === "completed"
                          ? "bg-[#E1F4E9] text-[#16835E]"
                          : "bg-[#FFF0D7] text-[#B7791F]"
                      )}
                    >
                      <span
                        className={cn(
                          "h-1.5 w-1.5 rounded-full",
                          n.status === "acknowledged" ? "bg-[#16835E]" : "bg-[#B7791F]"
                        )}
                      />
                      {n.status}
                    </span>
                  </TableCell>
                  <TableCell className="text-right">
                    {n.status !== "acknowledged" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          updateNotificationStatus(n.id, "acknowledged");
                          toast.success("Marked as acknowledged by recipient!");
                        }}
                        className="h-7 text-[11px] font-bold text-[#16835E] border-[#C9F3DD] hover:bg-[#E1F4E9]"
                      >{ui(" Simulate Ack ")}</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>
      )}
    </div>
  );
}

function replyLabel(n: SentNotification): { text: string; cls: string } {
  if (n.response === "accepted") return { text: "Accepted", cls: "bg-[#DCFCE7] text-[#166534]" };
  if (n.response === "declined") return { text: "Declined", cls: "bg-[#FEE2E2] text-[#991B1B]" };
  if (n.response === "acknowledged") return { text: "Acknowledged", cls: "bg-[#DCFCE7] text-[#166534]" };
  if (n.read_at) return { text: n.requires_ack ? "Read · awaiting reply" : "Read", cls: "bg-[#E0F2FE] text-[#075985]" };
  return { text: "Delivered · not opened", cls: "bg-[#F1F5F9] text-[#475569]" };
}

/** Real replies from nurses' mobile app, refreshed every 15 seconds. Shown only in a live hospital workspace. */
function RepliesCard({ nurses }: { nurses: { id: string; full_name: string; nurse_code: string }[] }) {
  const ui = useUiText();
  const sent = useSentNotifications();
  const names = new Map(nurses.map((n) => [n.id, `${n.full_name} (${n.nurse_code})`]));
  return (
    <Card className="rounded-2xl border-[#E2E7EF] p-6 shadow-2xs bg-white">
      <div className="flex items-center justify-between pb-3 border-b border-[#E2E7EF]">
        <span className="text-sm font-extrabold text-[#08242d] flex items-center gap-2">
          <UserCheck className="h-4 w-4 text-[#005859]" />{ui(" Replies from nurses' phones ")}</span>
        <span className="text-[11px] text-[#8E9FB8]">{ui("Updates every 15 seconds")}</span>
      </div>
      {sent.isError ? (
        <p className="pt-4 text-sm text-[#991B1B]">{ui("Could not load sent messages.")}</p>
      ) : !sent.data ? (
        <p className="pt-4 text-sm text-[#64748B]">{ui("Loading…")}</p>
      ) : sent.data.length === 0 ? (
        <p className="pt-4 text-sm text-[#64748B]">{ui("No messages sent from this hospital yet.")}</p>
      ) : (
        <ul className="divide-y divide-[#E2E7EF]">
          {sent.data.map((n) => {
            const label = replyLabel(n);
            return (
              <li key={n.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-[#08242d]">{n.subject}</p>
                  <p className="text-xs text-[#64748B]">{ui(" To ")}{names.get(n.nurse_id) ?? "a nurse"} · {fmtTimeSec(n.created_at)}
                  </p>
                </div>
                <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold", label.cls)}>{label.text}</span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

