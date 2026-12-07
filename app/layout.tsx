import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ErrorReporter } from "@/components/monitoring/ErrorReporter";
import "./globals.css";

export const metadata: Metadata = {
  title: "ReleaseIQ · Know the risk before you release",
  description: "AI-powered release governance for regulated organizations.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <ErrorReporter />
      </body>
    </html>
  );
}
