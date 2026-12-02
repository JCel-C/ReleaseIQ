import Link from "next/link";
import { Icon } from "../ui/Icon";
import { LivePill } from "../live/LiveProvider";
import { Logo } from "./Logo";
import { NotificationsMenu } from "./NotificationsMenu";
import { RepoPicker } from "./RepoPicker";
import { UserMenu } from "./UserMenu";

export function TopBar() {
  return (
    <header className="sticky top-0 z-30 flex h-12 items-center gap-2 bg-navy-900 px-3 text-white sm:gap-4 sm:px-4">
      <Link href="/dashboard" className="flex items-center gap-2.5">
        <Logo />
        <span className="hidden text-[15px] font-semibold tracking-tight min-[480px]:inline">ReleaseIQ</span>
        <span className="hidden rounded border border-white/15 px-1.5 py-px text-[10px] font-medium uppercase tracking-wider text-white/60 sm:inline">Governance</span>
      </Link>
      <RepoPicker />

      <div className="mx-auto hidden w-full max-w-xl md:block">
        <label className="flex h-8 items-center gap-2 rounded-md bg-white/10 px-3 text-[13px] text-white/60 ring-1 ring-inset ring-white/10 focus-within:bg-white focus-within:text-slate-900">
          <Icon name="search" className="h-3.5 w-3.5" />
          <input className="w-full bg-transparent outline-none placeholder:text-white/50" placeholder="Search releases, services, tickets, policies" />
          <kbd className="whitespace-nowrap rounded border border-white/15 px-1.5 text-[10px] text-white/50">Ctrl /</kbd>
        </label>
      </div>

      <div className="ml-auto flex items-center gap-1">
        <LivePill />
        <button className="hidden h-8 items-center gap-1.5 rounded-md bg-iq-500/15 px-2.5 text-[12px] font-medium text-iq-200 ring-1 ring-inset ring-iq-400/30 hover:bg-iq-500/25 lg:flex">
          <Icon name="sparkles" className="h-3.5 w-3.5" />
          Ask ReleaseIQ
        </button>
        <NotificationsMenu />
        <Link href="/help" className="flex h-8 w-8 items-center justify-center rounded-md text-white/70 hover:bg-white/10" aria-label="Help and FAQ" title="Help and FAQ">
          <Icon name="help" />
        </Link>
        <UserMenu />
      </div>
    </header>
  );
}
