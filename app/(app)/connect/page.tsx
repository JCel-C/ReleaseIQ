import { ConnectView } from "@/components/views/ConnectView";
import { liveContext } from "@/lib/live/page";

export const metadata = { title: "Connect repository · Release Steward" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const { owner } = await liveContext();
  return <ConnectView owner={owner} />;
}
