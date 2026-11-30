import Link from "next/link";
import { DemoBanner } from "../live/parts";
import { PageHeader } from "../shell/PageHeader";
import type { IconName } from "../ui/Icon";
import { Button, Card } from "../ui/primitives";

export function GovernanceSignIn({ title, icon, text, signedIn }: { title: string; icon: IconName; text: string; signedIn: boolean }) {
  return (
    <>
      <PageHeader crumbs={[{ label: "Contoso Bank", href: "/" }, { label: "Governance" }, { label: title }]} icon={icon} title={title} />
      <DemoBanner signedIn={signedIn} />
      <div className="mx-auto max-w-[1440px] px-6 py-5">
        <Card className="p-8 text-center">
          <p className="mx-auto max-w-xl text-[14px] text-slate-600">{text}</p>
          <Link href="/connect" className="mt-4 inline-block"><Button variant="primary" icon="git">{signedIn ? "Connect a repository" : "Sign in with GitHub"}</Button></Link>
        </Card>
      </div>
    </>
  );
}
