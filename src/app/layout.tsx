import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "./globals.css";
import "leaflet/dist/leaflet.css";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { loadNewsAction } from "./actions/news";
import { AppProvider } from "../components/app-provider";
import { EventStreamProvider } from "../components/event-stream-provider";
import { SeniorNetGlobalShell } from "../components/ui/senior-net-layout";
import { createTranslator, getLocaleTag, normalizeLanguage } from "@/lib/i18n";

export const metadata: Metadata = {
  title: "SeniorNett",
  description: "SeniorNett is a calm, readable social and support space for seniors.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const requestHeaders = await headers();
  const language = normalizeLanguage(requestHeaders.get("x-user-language"));
  const t = createTranslator(language);
  const initialIdentity = {
    loading: false,
    userName: requestHeaders.get("x-user-name")?.trim() || t("topbar.userUnknown"),
    deviceId: requestHeaders.get("x-device-id")?.trim() || "unbekannt",
    vpnIp: requestHeaders.get("x-vpn-ip")?.trim() || "-",
    role: requestHeaders.get("x-user-role")?.trim() || "-",
    language,
    source: "server",
  };
  const buildHash =
    process.env.SENIORNETT_BUILD_SHA ||
    process.env.GIT_SHA ||
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.NEXT_PUBLIC_GIT_SHA ||
    "dev";

  return (
    <html lang={getLocaleTag(language)} suppressHydrationWarning>
      <body>
        <AppProvider loadNewsAction={loadNewsAction} initialIdentity={initialIdentity}>
          <EventStreamProvider>
            <SeniorNetGlobalShell buildHash={buildHash}>{children}</SeniorNetGlobalShell>
          </EventStreamProvider>
        </AppProvider>
      </body>
    </html>
  );
}
