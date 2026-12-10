import { redirect } from "next/navigation";
import { MfaView } from "@/components/auth/MfaView";
import { loginState } from "@/lib/server/session";

export const metadata = { title: "Verify it's you · Release Steward" };
export const dynamic = "force-dynamic";

export default async function Mfa() {
  const s = await loginState();
  if (s.status === "active") redirect("/dashboard");
  if (s.status !== "pending") redirect(s.status === "expired" ? `/api/auth/expired?reason=${s.reason}` : "/signin");
  return <MfaView enrolled={s.enrolled} name={s.user.name || s.user.login} method={s.method} />;
}
