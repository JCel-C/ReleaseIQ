import { contactConfig } from "@/lib/contact";
import { HelpView } from "@/components/help/HelpView";
import { PageHeader } from "@/components/shell/PageHeader";

export const metadata = { title: "Help & FAQ · Release Steward" };

export default function Page() {
  return (
    <>
      <PageHeader crumbs={[{ label: "Release Steward" }, { label: "Help" }]} title="Help & FAQ" icon="help" subtitle="How scores, policies and approvals work, and how to fix common setup problems" />
      <HelpView supportEmail={contactConfig().support} />
    </>
  );
}
