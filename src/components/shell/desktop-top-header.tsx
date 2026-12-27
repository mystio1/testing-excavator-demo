"use client";

import Link from "next/link";
import { ChevronDown, Search } from "lucide-react";
import { ThemeToggleButton } from "@/components/theme-toggle-button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NotificationBell } from "@/components/shell/notification-bell";
import { DataMenu } from "@/components/shell/data-menu";
import { useLogout } from "@/lib/use-logout";

type Alert = { level: "warning" | "danger"; message: string; href: string };

function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}

export function DesktopTopHeader({
  ownerName,
  alerts,
}: {
  ownerName: string;
  alerts: Alert[];
}) {
  const { logout, pending } = useLogout();

  return (
    <header className="app-topbar hidden min-h-16 shrink-0 items-center gap-4 border-b border-header-border px-6 pt-[env(safe-area-inset-top)] md:flex">
      <form action="/search" method="get" role="search" className="relative max-w-md flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          name="q"
          aria-label="Search machines, customers and operators"
          placeholder="Search machines, customers, operators..."
          className="h-10 rounded-lg border-transparent bg-white/55 pl-9 focus-visible:border-ring focus-visible:bg-card dark:bg-black/20"
        />
      </form>

      <div className="flex items-center gap-1.5">
        <ThemeToggleButton />

        <NotificationBell alerts={alerts} />

        <DataMenu />

        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Account menu for ${ownerName}`}
            className="flex items-center gap-2 rounded-lg py-1.5 pr-2 pl-1.5 transition-colors hover:bg-accent"
          >
            <div aria-hidden="true" className="flex size-7 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
              {initials(ownerName) || "U"}
            </div>
            <span className="max-w-28 truncate text-sm font-medium">{ownerName}</span>
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={8} className="w-44">
            <DropdownMenuItem render={<Link href="/settings" />}>Settings</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" disabled={pending} onClick={logout}>
              Log Out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
