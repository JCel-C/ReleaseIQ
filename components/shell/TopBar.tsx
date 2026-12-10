import Link from "next/link";
import { Icon } from "../ui/Icon";
import { LivePill } from "../live/LiveProvider";
import { Logo } from "./Logo";
import { NotificationsMenu } from "./NotificationsMenu";
import { RepoPicker } from "./RepoPicker";
import { UserMenu } from "./UserMenu";

/** The app's top bar: frosted white like the public site, so the whole product feels like one. */
export function TopBar() {
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-slate-200/70 bg-white/80 px-3 text-slate-800 shadow-[0_8px_24px_-20px_rgba(15,23,42,0.35)] backdrop-blur-md sm:gap-4 sm:px-4">
      <Link href="/dashboard" className="group flex items-center gap-2.5">
        <Logo className="h-8 w-8 transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-110" />
        <span className="hidden text-[17px] font-bold tracking-tight text-navy-900 min-[480px]:inline">Release<span className="text-azure-700">Steward</span></span>
      </Link>
      <span aria-hidden className="hidden h-6 w-px bg-slate-200 sm:block" />
      <RepoPicker />

      <div className="mx-auto hidden w-full max-w-xl md:block">
        <label className="group flex h-9 items-center gap-2 rounded-full bg-slate-100/80 px-4 text-[13px] text-slate-500 ring-1 ring-inset ring-slate-200 transition-all focus-within:bg-white focus-within:text-slate-900 focus-within:shadow-md focus-within:ring-azure-300 hover:ring-slate-300">
          <Icon name="search" className="h-3.5 w-3.5" />
          <input className="w-full bg-transparent outline-none placeholder:text-slate-400" placeholder="Search releases, services, tickets, policies" />
          <kbd className="whitespace-nowrap rounded-md bg-white px-1.5 text-[10px] text-slate-400 ring-1 ring-slate-200">Ctrl /</kbd>
        </label>
      </div>

      <div className="ml-auto flex items-center gap-1">
        <LivePill />
        <button className="group hidden h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-gradient-to-r from-iq-500 to-azure-600 px-3.5 text-[12.5px] font-semibold text-white shadow-[0_6px_16px_-8px_rgba(0,150,160,0.8)] transition-all hover:-translate-y-0.5 hover:shadow-[0_10px_22px_-10px_rgba(0,150,160,0.9)] lg:flex">
          <Icon name="sparkles" className="h-3.5 w-3.5 transition-transform duration-300 group-hover:rotate-12 group-hover:scale-125" />
          Ask Steward
        </button>
        <NotificationsMenu />
        <Link href="/help" className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-navy-900" aria-label="Help and FAQ" title="Help and FAQ">
          <Icon name="help" />
        </Link>
        <UserMenu />
      </div>
    </header>
  );
}
