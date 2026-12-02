import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-md px-6 py-24 text-center">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="mt-2 text-sm text-slate-500">It may have been archived, or the link is wrong.</p>
      <Link href="/dashboard" className="mt-4 inline-block text-sm font-medium text-azure-700 hover:underline">Back to your dashboard</Link>
    </div>
  );
}
