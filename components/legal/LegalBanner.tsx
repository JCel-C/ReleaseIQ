import Link from "next/link";
import { getDb } from "@/lib/db";
import { hasAccepted } from "@/lib/legal";
import { orgOf } from "@/lib/org";
import { currentViewer } from "@/lib/server/session";
import { Icon } from "../ui/Icon";
import { AcceptLegalButton } from "./AcceptLegalButton";

/**
 * Asks the organisation's owner to accept the current Terms / DPA: organisations created before
 * the legal pages existed, and everyone after LEGAL_VERSION changes. Members don't see it.
 */
export async function LegalBanner() {
  const user = await currentViewer().catch(() => null);
  if (!user?.isOwner) return null;
  const db = getDb();
  if (!orgOf(db, user.id) || hasAccepted(db, user.id)) return null;
  return (
    <div role="status" className="border-b border-azure-200 bg-azure-50 text-navy-900">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 text-[13px] sm:px-6">
        <Icon name="file" className="h-4 w-4 shrink-0 text-azure-700" />
        <span>
          Please review and accept our <Link href="/legal/terms" target="_blank" className="font-medium underline underline-offset-2">Terms of Service</Link> and <Link href="/legal/dpa" target="_blank" className="font-medium underline underline-offset-2">Data Processing Agreement</Link> for your organisation (<Link href="/legal/privacy" target="_blank" className="underline underline-offset-2">Privacy Policy</Link>).
        </span>
        <AcceptLegalButton />
      </div>
    </div>
  );
}
