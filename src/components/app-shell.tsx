"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { NEW_REPORT_EVENT } from "./report/ReportExperience";
import { ThemeToggle } from "./theme-toggle";

/** Reset to a blank home screen, whatever the current URL says. */
function startNew() {
  window.dispatchEvent(new Event(NEW_REPORT_EVENT));
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-40 border-b bg-background">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4 sm:px-6">
          <Link href="/" onClick={startNew} className="font-display text-xl font-bold tracking-tight">
            <span className="marked">Layman</span>
          </Link>
          <div className="ml-auto flex items-center gap-1">
            <Button asChild variant="ghost" size="sm">
              <Link href="/" onClick={startNew}>
                <Plus /> New
              </Link>
            </Button>
            <ThemeToggle />
          </div>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="mx-auto w-full max-w-6xl px-4 py-8 text-sm text-muted-foreground sm:px-6">
        AI can get things wrong, so check anything important. Made by{" "}
        <a className="underline underline-offset-4 hover:text-foreground" href="https://subarnadahal007.com.np/">
          Subarna Dahal
        </a>
        .
      </footer>
    </div>
  );
}
