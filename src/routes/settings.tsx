import { useUiText } from "@/lib/i18n";
import { createFileRoute } from "@tanstack/react-router";
import {
  Bell,
  CheckCircle2,
  Database,
  Globe,
  Key,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  Sparkles,
  User,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useStore } from "@/lib/store";
import { LanguageToggle } from "@/lib/i18n";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Workspace & System Settings — NurseCare Monitor" },
      { name: "description", content: "Supervisor preferences, privacy settings, demonstration controls and hospital configuration." },
      { property: "og:title", content: "Workspace & System Settings — NurseCare Monitor" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: () => (
    <AppShell title="System Settings">
      <SettingsPage />
    </AppShell>
  ),
});

function SettingsPage() {
  const ui = useUiText();
  const { user, isDemoMode, enterDemoMode, exitDemoMode } = useStore();
  const [fcmEnabled, setFcmEnabled] = useState(true);
  const [hapticAlerts, setHapticAlerts] = useState(true);
  const [retentionDays, setRetentionDays] = useState(30);

  const handleSavePreferences = (e: React.FormEvent) => {
    e.preventDefault();
    toast.info("Preferences applied for this session", { description: "They are not saved yet and will reset when you reload." });
  };

  const handleResetDemo = () => {
    enterDemoMode();
    toast.success("Switched to demo mode");
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-xl font-extrabold text-[#08242d] tracking-tight">{ui("Workspace & System Settings")}</h2>
        <p className="text-xs text-[#64748B]">{ui(" Supervisor identity, companion notification bridge, privacy retention and demonstration controls. ")}</p>
      </div>

      {/* Demonstration Controls Card */}
      <Card className="rounded-2xl border border-[#C9F3DD] bg-[#E1F4E9]/30 p-6 shadow-2xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-[#C9F3DD] text-[#08242d] shrink-0">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-[#08242d]">{ui("Competition Demonstration Mode")}</h3>
              <p className="text-xs text-[#64748B] mt-0.5 leading-relaxed">{ui(" Pre-configured for the International AI Builders Congress evaluation. Enables seamless walkthrough of the 11-step support workflow, simulated wearable streams and instant companion notification previews without altering production records. ")}</p>
            </div>
          </div>

          <div className="flex gap-2">
            <Button
              onClick={handleResetDemo}
              className="h-8 rounded-xl bg-[#16835E] hover:bg-[#136c4d] text-xs font-bold text-white shadow-xs"
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />{ui(" Reset Demo Session ")}</Button>
          </div>
        </div>
      </Card>

      {/* Supervisor Account Profile */}
      <Card className="rounded-2xl border-[#E2E7EF] p-6 shadow-2xs bg-white">
        <div className="flex items-center gap-2 pb-4 border-b border-[#E2E7EF]">
          <User className="h-4 w-4 text-[#005859]" />
          <CardTitle className="text-base font-extrabold text-[#08242d]">{ui("Supervisor Profile")}</CardTitle>
        </div>

        <form onSubmit={handleSavePreferences} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-[#08242d] mb-1">{ui("Full Name")}</label>
              <Input
                defaultValue={user?.full_name || "Dr. Anika Rahman"}
                disabled={isDemoMode}
                className="h-9 text-xs rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[#08242d] mb-1">{ui("Email Address")}</label>
              <Input
                defaultValue={user?.email || "supervisor@wecare.hospital"}
                disabled
                className="h-9 text-xs rounded-xl bg-[#F8FAFC]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[#08242d] mb-1">{ui("Assigned Role")}</label>
              <Input
                defaultValue={user?.role === "admin" ? "Lead Supervisor (Admin)" : "Unit Supervisor"}
                disabled
                className="h-9 text-xs rounded-xl bg-[#F8FAFC]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[#08242d] mb-1">{ui("Hospital Organization")}</label>
              <Input
                defaultValue="City General Hospital (Central Inpatient Wing)"
                disabled
                className="h-9 text-xs rounded-xl bg-[#F8FAFC]"
              />
            </div>
          </div>

          <Button type="submit" className="h-9 rounded-xl bg-[#005859] hover:bg-[#076669] text-xs font-bold text-white">
            <Save className="mr-1.5 h-3.5 w-3.5" />{ui(" Save Changes ")}</Button>
        </form>
      </Card>

      {/* Notification & Companion Preferences */}
      <Card className="rounded-2xl border-[#E2E7EF] p-6 shadow-2xs bg-white">
        <div className="flex items-center gap-2 pb-4 border-b border-[#E2E7EF]">
          <Bell className="h-4 w-4 text-[#005859]" />
          <CardTitle className="text-base font-extrabold text-[#08242d]">{ui(" Companion App & Push Notification Bridge ")}</CardTitle>
        </div>

        <div className="mt-4 space-y-3">
          <div className="flex items-center justify-between py-2 border-b border-[#EEF2F7]">
            <div>
              <p className="text-xs font-bold text-[#08242d]">{ui("Firebase Cloud Messaging (FCM) Dispatch")}</p>
              <p className="text-[11px] text-[#64748B]">{ui("Preview only: phone delivery is not connected yet")}</p>
            </div>
            <input
              type="checkbox"
              checked={fcmEnabled}
              onChange={(e) => setFcmEnabled(e.target.checked)}
              className="rounded border-[#D9E0EB] text-[#005859]"
            />
          </div>

          <div className="flex items-center justify-between py-2 border-b border-[#EEF2F7]">
            <div>
              <p className="text-xs font-bold text-[#08242d]">{ui("High-Priority Haptic Vibration")}</p>
              <p className="text-[11px] text-[#64748B]">{ui("Trigger wearable wrist vibration on urgent relief requests")}</p>
            </div>
            <input
              type="checkbox"
              checked={hapticAlerts}
              onChange={(e) => setHapticAlerts(e.target.checked)}
              className="rounded border-[#D9E0EB] text-[#005859]"
            />
          </div>
        </div>
      </Card>

      {/* Privacy & Governance Policy */}
      <Card className="rounded-2xl border-[#E2E7EF] p-6 shadow-2xs bg-white">
        <div className="flex items-center gap-2 pb-4 border-b border-[#E2E7EF]">
          <ShieldCheck className="h-4 w-4 text-[#16835E]" />
          <CardTitle className="text-base font-extrabold text-[#08242d]">{ui(" Privacy, Consent & Data Governance ")}</CardTitle>
        </div>

        <div className="mt-4 space-y-3 text-xs leading-relaxed text-[#64748B]">
          <p>
            • <strong>{ui("Voluntary Participation:")}</strong>{ui(" Physiological sensor monitoring requires explicit written consent from nursing staff. Nurses may pause or revoke participation at any time without punitive consequences. ")}</p>
          <p>
            • <strong>{ui("Non-Diagnostic Designation:")}</strong>{ui(" NurseCare Monitor is a supportive workforce coordination aid, not a diagnostic medical device. It does not determine clinical competence or clinical staffing ratios automatically. ")}</p>
          <p>
            • <strong>{ui("Rolling Retention:")}</strong>{ui(" High-frequency physiological signals are retained for ")}{retentionDays}{ui(" days before automatic purge, in compliance with healthcare data protection standards. ")}</p>
        </div>
      </Card>
    </div>
  );
}
