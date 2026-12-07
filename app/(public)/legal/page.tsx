import { redirect } from "next/navigation";

// /legal → the Terms (every document links to the others)
export default function Page() {
  redirect("/legal/terms");
}
