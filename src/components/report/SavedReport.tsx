"use client";

import Link from "next/link";
import { useState } from "react";
import { looksLikeUrl } from "@/components/url-input";
import { Button } from "@/components/ui/button";
import { useMounted } from "@/hooks/use-mounted";
import { readLibrary } from "@/lib/library";
import { ReportExperience } from "./ReportExperience";

/** A report the server doesn't have: open this browser's copy, or analyze the source again. */
export function SavedReport({ id, sourceUrl }: { id: string; sourceUrl: string | null }) {
  const mounted = useMounted();
  return mounted ? <Resolved id={id} sourceUrl={sourceUrl} /> : null;
}

function Resolved({ id, sourceUrl }: { id: string; sourceUrl: string | null }) {
  // Decided once: the library changes when the report below saves itself.
  const [entry] = useState(() => readLibrary().find((e) => e.meta.reportId === id));
  if (entry) return <ReportExperience mode="stored" meta={entry.meta} report={entry.report} url={entry.meta.normalizedUrl} />;
  if (sourceUrl && looksLikeUrl(sourceUrl)) return <ReportExperience mode="stream" url={sourceUrl} />;
  return (
    <div className="mx-auto max-w-md px-4 pt-[18vh] text-center">
      <h1 className="font-display text-3xl font-bold">This report isn&apos;t saved any more</h1>
      <p className="mt-3 text-muted-foreground">Paste the original link again and it will be rewritten in a few seconds.</p>
      <Button asChild size="lg" className="mt-6">
        <Link href="/">Paste a link</Link>
      </Button>
    </div>
  );
}
