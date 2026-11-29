import type { CheckStatus, Recommendation, ReleaseStatus, RiskLevel } from "./types";

export function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

export const riskTone: Record<RiskLevel, { text: string; bg: string; ring: string; hex: string }> = {
  Low: { text: "text-emerald-700", bg: "bg-emerald-50", ring: "ring-emerald-600/20", hex: "#059669" },
  Medium: { text: "text-amber-700", bg: "bg-amber-50", ring: "ring-amber-600/20", hex: "#d97706" },
  High: { text: "text-orange-700", bg: "bg-orange-50", ring: "ring-orange-600/20", hex: "#ea580c" },
  Critical: { text: "text-red-700", bg: "bg-red-50", ring: "ring-red-600/20", hex: "#dc2626" },
};

export const statusTone: Record<ReleaseStatus, { dot: string; text: string; bg: string }> = {
  "Pending approval": { dot: "bg-amber-500", text: "text-amber-800", bg: "bg-amber-50" },
  "In review": { dot: "bg-sky-500", text: "text-sky-800", bg: "bg-sky-50" },
  Approved: { dot: "bg-emerald-500", text: "text-emerald-800", bg: "bg-emerald-50" },
  Blocked: { dot: "bg-red-500", text: "text-red-800", bg: "bg-red-50" },
  Deployed: { dot: "bg-slate-500", text: "text-slate-700", bg: "bg-slate-100" },
  "Rolled back": { dot: "bg-fuchsia-500", text: "text-fuchsia-800", bg: "bg-fuchsia-50" },
};

export const checkTone: Record<CheckStatus, { text: string; bg: string; label: string }> = {
  pass: { text: "text-emerald-700", bg: "bg-emerald-50", label: "Passed" },
  warn: { text: "text-amber-700", bg: "bg-amber-50", label: "Warning" },
  fail: { text: "text-red-700", bg: "bg-red-50", label: "Failed" },
};

export const recTone: Record<Recommendation, { text: string; bg: string; border: string; icon: "check" | "alert" | "block" }> = {
  Approve: { text: "text-emerald-800", bg: "bg-emerald-50", border: "border-emerald-200", icon: "check" },
  "Approve with conditions": { text: "text-amber-900", bg: "bg-amber-50", border: "border-amber-200", icon: "alert" },
  Block: { text: "text-red-800", bg: "bg-red-50", border: "border-red-200", icon: "block" },
};
