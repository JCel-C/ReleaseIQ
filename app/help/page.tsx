import { HelpView } from "@/components/help/HelpView";
import { PageHeader } from "@/components/shell/PageHeader";

export const metadata = { title: "Help & FAQ · ReleaseIQ" };

export default function Page() {
  return (
    <>
      <PageHeader crumbs={[{ label: "ReleaseIQ" }, { label: "Help" }]} title="Help & FAQ" icon="help" subtitle="How scores, policies and approvals work, and how to fix common setup problems" />
      <HelpView />
    </>
  );
}
