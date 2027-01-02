import { useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  CalendarClock,
  ChartPie,
  LayoutDashboard,
  LogOut,
  Menu,
  ReceiptText,
  Settings,
  Tags,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeControl } from "@/components/shared/theme-control";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { logout } from "@/features/auth/api";
import type { PublicUser } from "@/features/auth/api";
import { clearReturnTo } from "@/features/auth/utils";
import { useMediaQuery } from "@/hooks/use-media-query";

const desktopNavItems = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard },
  { to: "/transactions", label: "Transactions", icon: ReceiptText },
  { to: "/categories", label: "Categories", icon: Tags },
  { to: "/income-schedules", label: "Scheduled income", icon: CalendarClock },
  { to: "/analytics", label: "Analytics", icon: ChartPie },
  { to: "/settings", label: "Settings", icon: Settings },
] as const;

const mobileNavItems = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard },
  { to: "/transactions", label: "Transactions", icon: ReceiptText },
  { to: "/categories", label: "Categories", icon: Tags },
  { to: "/analytics", label: "Analytics", icon: ChartPie },
] as const;

const moreNavItems = [
  { to: "/income-schedules", label: "Scheduled income", icon: CalendarClock },
  { to: "/settings", label: "Settings", icon: Settings },
] as const;

function UserMenu({ user }: { user: PublicUser }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleLogout() {
    setPending(true);
    setError(null);
    try {
      await logout();
      queryClient.clear();
      clearReturnTo();
      await navigate({ to: "/login", replace: true });
    } catch (cause) {
      if (!(cause instanceof ApiError && cause.status === 401)) {
        setError(
          cause instanceof ApiError ? cause.message : "Unable to log out",
        );
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          aria-label="Account menu"
          className="h-11 w-full justify-start gap-2 px-2"
        >
          <span
            aria-hidden="true"
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-xs font-semibold text-primary-text"
          >
            {user.email.slice(0, 1).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1 truncate text-left text-[13px] font-medium">
            {user.email}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-64">
        <DropdownMenuLabel className="font-normal">
          <span className="block truncate text-sm font-medium">
            {user.email}
          </span>
          <span className="block text-xs text-muted-foreground">
            {user.timezone}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            void navigate({ to: "/settings" });
          }}
        >
          <Settings aria-hidden="true" className="size-[18px]" />
          Settings
        </DropdownMenuItem>
        <DropdownMenuLabel
          data-testid="app-version"
          className="font-normal text-muted-foreground"
        >
          Version {import.meta.env.APP_VERSION}
        </DropdownMenuLabel>
        {error ? (
          <p role="alert" className="px-2 py-1.5 text-xs text-destructive">
            {error}
          </p>
        ) : null}
        <DropdownMenuItem
          disabled={pending}
          onSelect={(event) => {
            event.preventDefault();
            void handleLogout();
          }}
        >
          <LogOut aria-hidden="true" className="size-[18px]" />
          {pending ? "Logging out…" : "Logout"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AppShell({ user }: { user: PublicUser }) {
  const location = useLocation();
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [moreOpen, setMoreOpen] = useState(false);
  const moreActive =
    location.pathname === "/income-schedules" ||
    location.pathname === "/settings";

  return (
    <div className="min-h-svh bg-background">
      {isDesktop ? (
        <aside className="fixed inset-y-0 left-0 z-30 flex w-60 flex-col border-r border-border bg-sidebar">
          <div className="flex h-16 items-center gap-2 px-6 text-lg font-semibold tracking-tight">
            <img
              src="/favicon.svg"
              alt=""
              aria-hidden="true"
              className="size-8"
            />
            K.A.S
          </div>
          <nav
            aria-label="Main navigation"
            className="flex-1 overflow-y-auto px-3 py-2"
          >
            {desktopNavItems.map((item) => {
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={cn(
                    "flex min-h-11 items-center gap-3 rounded-md border px-3 text-[13px] font-medium transition-colors",
                    active
                      ? "border-primary-subtle-border bg-sidebar-accent text-sidebar-accent-foreground"
                      : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <item.icon aria-hidden="true" className="size-[18px]" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <div className="border-t border-sidebar-border p-3">
            <ThemeControl className="mb-3" />
            <UserMenu user={user} />
          </div>
        </aside>
      ) : (
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-2 border-b border-border bg-background px-4">
          <span className="flex items-center gap-2 text-base font-semibold tracking-tight">
            <img
              src="/favicon.svg"
              alt=""
              aria-hidden="true"
              className="size-6"
            />
            K.A.S
          </span>
          <div className="min-w-0 max-w-[60vw]">
            <UserMenu user={user} />
          </div>
        </header>
      )}

      <main
        className={cn(
          isDesktop
            ? "pl-60"
            : "pb-[calc(4rem+env(safe-area-inset-bottom)+1rem)]",
        )}
      >
        <div
          className={cn(
            "mx-auto w-full max-w-[1280px]",
            isDesktop ? "p-6" : "px-4 pt-4 md:px-6",
          )}
        >
          <Outlet />
        </div>
      </main>

      {!isDesktop ? (
        <>
          <nav
            aria-label="Primary navigation"
            className="fixed inset-x-0 bottom-0 z-30 flex h-[calc(4rem+env(safe-area-inset-bottom))] items-stretch border-t border-border bg-background pb-[env(safe-area-inset-bottom)]"
          >
            {mobileNavItems.map((item) => {
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={cn(
                    "flex min-h-11 flex-1 flex-col items-center justify-center gap-1 text-[13px] font-medium",
                    active ? "text-primary-text" : "text-muted-foreground",
                  )}
                >
                  <item.icon aria-hidden="true" className="size-[18px]" />
                  {item.label}
                </Link>
              );
            })}
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen(true)}
              className={cn(
                "flex min-h-11 flex-1 flex-col items-center justify-center gap-1 text-[13px] font-medium",
                moreActive ? "text-primary-text" : "text-muted-foreground",
              )}
            >
              <Menu aria-hidden="true" className="size-[18px]" />
              More
            </button>
          </nav>

          <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
            <SheetContent
              side="right"
              className={cn(
                "w-72 max-w-none overflow-y-auto border-l-0 pb-[calc(1rem+env(safe-area-inset-bottom))] data-[side=right]:w-72",
                "[&_[data-slot=sheet-close]]:size-11",
              )}
            >
              <SheetHeader>
                <SheetTitle>More</SheetTitle>
                <SheetDescription>
                  Scheduled income, settings, and theme.
                </SheetDescription>
              </SheetHeader>
              <nav
                aria-label="More navigation"
                className="flex flex-col gap-1 px-4"
              >
                {moreNavItems.map((item) => {
                  const active = location.pathname === item.to;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={() => setMoreOpen(false)}
                      className={cn(
                        "flex min-h-11 items-center gap-3 rounded-md border px-3 text-[13px] font-medium transition-colors",
                        active
                          ? "border-primary-subtle-border bg-sidebar-accent text-sidebar-accent-foreground"
                          : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      <item.icon aria-hidden="true" className="size-[18px]" />
                      {item.label}
                    </Link>
                  );
                })}
              </nav>
              <div className="mt-auto border-t border-border px-4 pt-4">
                <ThemeControl />
              </div>
            </SheetContent>
          </Sheet>
        </>
      ) : null}
    </div>
  );
}
