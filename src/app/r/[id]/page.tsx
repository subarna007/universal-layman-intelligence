import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getRepositories } from "@/db/client";
import { isServableCacheHit, type StoredReport } from "@/db/repository";
import { ReportExperience } from "@/components/report/ReportExperience";
import { REPORT_SCHEMA_VERSION } from "@/lib/schemas/report";
import type { SourceMeta } from "@/lib/sse";

export const dynamic = "force-dynamic";

const ID = /^[A-Za-z0-9_-]{6,32}$/;

async function load(id: string): Promise<StoredReport | null> {
  if (!ID.test(id)) return null;
  const repos = await getRepositories();
  return repos.reports.getById(id);
}

function toMeta(row: StoredReport): SourceMeta {
  const videoId = row.sourceKind === "youtube" ? new URL(row.normalizedUrl).searchParams.get("v") : null;
  return {
    reportId: row.id,
    sourceKind: row.sourceKind,
    normalizedUrl: row.normalizedUrl,
    title: row.title,
    author: row.author,
    thumbnailUrl: row.thumbnailUrl,
    durationSec: row.durationSec,
    videoId,
    startSec: null,
    cached: true,
    ingestMode: row.ingestMode,
  };
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const row = await load((await params).id);
  if (!row) return { title: "Report not found" };
  return {
    title: row.title,
    description: row.report?.tldr.pitch.slice(0, 200),
    openGraph: row.thumbnailUrl ? { images: [row.thumbnailUrl] } : undefined,
  };
}

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const row = await load((await params).id);
  if (!row) notFound();

  if (isServableCacheHit(row, REPORT_SCHEMA_VERSION)) {
    return <ReportExperience mode="stored" meta={toMeta(row)} report={row.report} url={row.normalizedUrl} />;
  }
  // Pending, failed or outdated: (re)generate through the normal streaming path.
  return <ReportExperience mode="stream" url={row.normalizedUrl} />;
}
