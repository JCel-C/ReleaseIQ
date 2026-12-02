import { redirect } from "next/navigation";

// The welcome page is the home page now; keep old /welcome links working.
export default function Welcome() {
  redirect("/");
}
