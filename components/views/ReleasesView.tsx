import { analyze } from "@/lib/ai";
import { releases } from "@/lib/data";
import { ReleaseTable } from "../release/ReleaseTable";
import { Command, CommandBar, PageHeader } from "../shell/PageHeader";
import { Button, Card } from "../ui/primitives";

export function ReleasesView() {
  const sorted = [...releases].sort((a, b) => analyze(b).risk.score - analyze(a).risk.score);
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Contoso Bank", href: "/demo" }, { label: "Releases" }]}
        icon="rocket"
        title="Releases"
        subtitle={`${releases.length} releases · scored and checked against policy automatically`}
        actions={<Button variant="primary" icon="plus">New release</Button>}
      />
      <CommandBar>
        <Command icon="refresh">Refresh</Command>
        <Command icon="filter">Status: All</Command>
        <Command icon="layers">Environment: All</Command>
        <Command icon="download">Export CSV</Command>
      </CommandBar>
      <div className="mx-auto max-w-[1440px] px-6 py-5">
        <Card><ReleaseTable releases={sorted} /></Card>
      </div>
    </>
  );
}
