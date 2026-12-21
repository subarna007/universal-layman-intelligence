"use client";

import { Menu, Plus } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { HistorySidebar } from "./history-sidebar";
import { NEW_REPORT_EVENT } from "./report/ReportExperience";
import { ThemeToggle } from "./theme-toggle";

/** Reset to a blank home screen, whatever the current URL says. */
function startNew() {
  window.dispatchEvent(new Event(NEW_REPORT_EVENT));
}

export function AppShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-72 shrink-0 border-r bg-muted/30 lg:flex lg:flex-col">
        <Brand />
        <HistorySidebar />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b bg-background/80 px-3 backdrop-blur supports-[backdrop-filter]:bg-background/70 sm:px-4">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="lg:hidden" aria-label="Open history">
                <Menu />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="p-0">
              <SheetTitle className="sr-only">History</SheetTitle>
              <Brand onNavigate={() => setOpen(false)} />
              <HistorySidebar onNavigate={() => setOpen(false)} />
            </SheetContent>
          </Sheet>
          <Link href="/" onClick={startNew} className="font-serif text-lg tracking-tight lg:hidden">
            Layman
          </Link>
          <div className="ml-auto flex items-center gap-1">
            <Button asChild variant="ghost" size="sm">
              <Link href="/" onClick={startNew}>
                <Plus /> New
              </Link>
            </Button>
            <ThemeToggle />
          </div>
        </header>
        <main className="flex-1">{children}</main>
      </div>
    </div>
  );
}

function Brand({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <Link
      href="/"
      onClick={() => {
        startNew();
        onNavigate?.();
      }}
      className="flex h-14 items-center gap-2 border-b px-4"
    >
      <span aria-hidden className="flex size-7 items-center justify-center rounded-lg bg-primary font-serif text-sm text-primary-foreground">
        L
      </span>
      <span className="font-serif text-lg tracking-tight">Layman Intelligence</span>
    </Link>
  );
}
