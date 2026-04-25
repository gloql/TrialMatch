import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TrialMatch — Find clinical trials you may qualify for",
  description:
    "Chat-based clinical trial finder. Powered by ClinicalTrials.gov. Informational only — not medical advice.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-stone-50 text-stone-900">{children}</body>
    </html>
  );
}
