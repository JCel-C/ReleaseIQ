import Link from "next/link";
import { getDb } from "@/lib/db";
import { orgState } from "@/lib/org";
import { currentViewer } from "@/lib/server/session";
import { Icon } from "../ui/Icon";

/** Trial countdown (last 7 days), trial ended, subscription lapsed, failed payment, or suspended: shown above every page of the app. */
export async function OrgBanner() {
  const user = await currentViewer().catch(() => null);
  if (!user) return null;
  const s = orgState(getDb(), user.id);
  if (!s) return null;
  const { state, org } = s;
  const soon = !state.readOnly && state.trialDaysLeft !== null && state.trialDaysLeft <= 7;
  if (!state.readOnly && !soon && !state.paymentIssue) return null;
  const text = state.paymentIssue && !state.readOnly
    ? "Your last payment failed. Stripe will retry; update your card to avoid the organisation becoming read-only."
    : state.readOnly
    ? `${state.reason}${org.requestedPlan && !state.deletionScheduledFor ? " Your plan request has been sent to Release Steward." : ""}`
    : `Your free trial ends in ${state.trialDaysLeft} day${state.trialDaysLeft === 1 ? "" : "s"}.${org.requestedPlan ? " Your plan request has been sent to Release Steward." : " Choose a plan to keep making changes after that."}`;
  return (
    <div role="status" className={state.readOnly ? "border-b border-red-200 bg-red-50 text-red-800" : "border-b border-amber-200 bg-amber-50 text-amber-900"}>
      <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-[13px] sm:px-6">
        <Icon name="alert" className="h-4 w-4 shrink-0" />
        <span>{text}</span>
        {user.admin && <Link href="/organisation" className="font-medium underline underline-offset-2">{state.deletionScheduledFor ? "Download your data or cancel" : state.paymentIssue && !state.readOnly ? "Update payment details" : org.requestedPlan ? "View plan" : "Choose a plan"}</Link>}
      </div>
    </div>
  );
}
