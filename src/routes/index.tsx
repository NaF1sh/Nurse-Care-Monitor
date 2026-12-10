import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { CapacityPage } from "@/routes/capacity";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Ward now — NurseCare Monitor" },
      { name: "description", content: "See who can help and who needs a break, then send work to the right nurse." },
      { property: "og:title", content: "NurseCare Monitor" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:description", content: "Spot nurse strain early. Share work fairly." },
    ],
  }),
  component: () => (
    <AppShell title="Ward now">
      <CapacityPage />
    </AppShell>
  ),
});
