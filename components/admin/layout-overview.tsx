"use client";

import { useState } from "react";
import { EmptyState, ErrorState, LoadingSkeleton, PageHeader, SectionCard, StatusBadge } from "@/components/app/app-ui";
import { profileOptions, standardV3Draft, type LayoutDraft } from "@/apps/api/src/domain/layout-studio";
import { readLayoutResponse } from "@/lib/admin/layout-studio-model";
import { LayoutThumbnail } from "./layout-thumbnail";

export type LayoutRevisionSummary = { id: string; revision: number; contractHash: string; publishedAt: string; contract?: LayoutDraft };
export type SavedLayout = { id: string; name: string; mode: string; preset: string; state: string; rowVersion: number; updatedAt?: string; draftContract: LayoutDraft; revisions?: LayoutRevisionSummary[]; _count?: { assignments: number } };

const action = "min-h-11 rounded-lg border border-neutral-300 bg-white px-3 text-xs font-medium disabled:opacity-40";
const date = (value?: string) => value ? new Date(value).toLocaleString() : "Unknown";

export function LayoutOverview({ layouts, status, error, liveEnabled, canEdit, canPublish, customSample, onRetry, onCreate, onOpen, onDuplicate, onArchive, message }: {
  layouts: SavedLayout[]; status: "loading" | "ready" | "error"; error: string; liveEnabled: boolean | null; canEdit: boolean; canPublish: boolean; customSample: LayoutDraft; message: string;
  onRetry: () => void; onCreate: (mode: "STANDARD" | "CUSTOM") => void; onOpen: (layout: SavedLayout) => void; onDuplicate: (layout: SavedLayout) => void; onArchive: (layout: SavedLayout) => void;
}) {
  const [inspected, setInspected] = useState<{ id: string; revisions?: LayoutRevisionSummary[]; error?: string } | null>(null);
  async function inspect(id: string) {
    if (inspected?.id === id) { setInspected(null); return; }
    setInspected({ id });
    try { const payload = await readLayoutResponse<SavedLayout>(await fetch(`/api/admin/layout-studio/${id}`, { cache: "no-store" })); setInspected({ id, revisions: payload.data.revisions ?? [] }); }
    catch (reason) { setInspected({ id, error: reason instanceof Error ? reason.message : "Unable to load revisions." }); }
  }
  const standardAssigned = layouts.filter(layout => layout.mode === "STANDARD").reduce((total, layout) => total + (layout._count?.assignments ?? 0), 0);
  const assignment = liveEnabled === null ? "Checking live assignment status" : liveEnabled ? "Live screen assignment is enabled" : "Live screen assignment is switched off on the API";
  return <main className="admin-studio-home space-y-6">
    <PageHeader eyebrow="Screens / Layout Studio" title="Design the screen experience." description="Presentation contracts stay separate from campaign approval, media eligibility and proof attribution." action={<StatusBadge tone={liveEnabled ? "yellow" : "neutral"}>{status === "error" ? "Live assignment status unavailable" : assignment}</StatusBadge>}/>
    {!canEdit && <p className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-600">Read only: your role can review layouts but cannot change them.</p>}
    <section aria-label="Layout types" className="grid max-w-5xl gap-4 md:grid-cols-2">
      <button type="button" onClick={() => onCreate("STANDARD")} className="flex min-w-0 flex-col rounded-xl border border-neutral-200 bg-white p-4 text-left hover:border-neutral-500">
        <LayoutThumbnail draft={standardV3Draft()} labels/>
        <h2 className="mt-4 text-lg font-semibold">OORO Standard</h2>
        <span className="mt-1 text-sm leading-6 text-neutral-500">Fixed V3 geometry for everyday auto advertising: main ad, sponsor, QR offer and navigation.</span>
        <span className="mt-2 text-xs text-neutral-500">1280×720 · native player 0.3.5 or newer · {status === "ready" ? `${standardAssigned} assigned screen(s)` : "assigned screens unavailable"}</span>
      </button>
      <button type="button" onClick={() => onCreate("CUSTOM")} className="flex min-w-0 flex-col rounded-xl border border-neutral-200 bg-white p-4 text-left hover:border-neutral-500">
        <LayoutThumbnail draft={customSample} labels/>
        <h2 className="mt-4 text-lg font-semibold">OORO Custom</h2>
        <span className="mt-1 text-sm leading-6 text-neutral-500">Flexible zones for premium, retail and event displays.</span>
        <span className="mt-2 text-xs text-neutral-500">Draft only · no device profile is certified for custom publishing</span>
      </button>
    </section>
    {message && <p role="alert" className="text-sm text-amber-800">{message}</p>}
    <SectionCard title="Saved layouts" description="Drafts and immutable published revisions. Published revisions are never deleted.">
      {status === "loading" ? <div className="grid gap-3 sm:grid-cols-3"><LoadingSkeleton className="h-40 w-full"/><LoadingSkeleton className="h-40 w-full"/></div>
        : status === "error" ? <ErrorState title="Layouts could not be loaded" description={error} onRetry={onRetry}/>
        : !layouts.length ? <EmptyState title="No saved layouts yet" description="Start with OORO Standard to publish and assign it to screens, or create a Custom draft."/>
        : <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{layouts.map(layout => { const latest = layout.revisions?.[0]; const archived = layout.state === "ARCHIVED"; return <li key={layout.id} className="min-w-0 rounded-xl border border-neutral-200 p-3">
          <LayoutThumbnail draft={layout.draftContract}/>
          <div className="mt-3 flex items-start justify-between gap-2"><h3 className="min-w-0 break-words text-sm font-semibold">{layout.name}</h3><StatusBadge tone={layout.state === "PUBLISHED" ? "yellow" : "neutral"}>{layout.state.toLowerCase()}</StatusBadge></div>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs text-neutral-500">
            <dt>Type</dt><dd>{layout.mode === "STANDARD" ? "Standard · native player 0.3.5+" : "Custom · not certified for screens"}</dd>
            <dt>Profile</dt><dd className="break-words">{layout.draftContract.profileId.replaceAll("_", " ")} · {layout.draftContract.target.width}×{layout.draftContract.target.height}</dd>
            <dt>Published</dt><dd>{latest ? `Revision ${latest.revision}${layout.state === "PUBLISHED" ? "" : " · newer draft unpublished"}` : "Never"}</dd>
            <dt>Screens</dt><dd>{layout._count ? `${layout._count.assignments} assigned` : "Unknown"}</dd>
            <dt>Updated</dt><dd>{date(layout.updatedAt)}</dd>
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" aria-label={`Open layout ${layout.name}`} onClick={() => onOpen(layout)} className={action}>{canEdit && !archived ? "Edit" : "View"}</button>
            <button type="button" aria-label={`Duplicate layout ${layout.name}`} disabled={!canEdit} onClick={() => onDuplicate(layout)} className={action}>Duplicate</button>
            <button type="button" aria-expanded={inspected?.id === layout.id} disabled={!latest} onClick={() => void inspect(layout.id)} className={action}>Revisions</button>
            {canPublish && !archived && <button type="button" aria-label={`Archive layout ${layout.name}`} disabled={Boolean(layout._count?.assignments)} title={layout._count?.assignments ? "Assign another layout to these screens before archiving." : undefined} onClick={() => onArchive(layout)} className={action}>Archive</button>}
          </div>
          {canPublish && !archived && Boolean(layout._count?.assignments) && <p className="mt-2 text-xs text-neutral-500">Cannot archive while screens are assigned.</p>}
          {inspected?.id === layout.id && <div className="mt-3 space-y-2 border-t border-neutral-200 pt-3 text-xs">
            {inspected.error ? <p role="alert">{inspected.error}</p> : !inspected.revisions ? <LoadingSkeleton/> : inspected.revisions.map(revision => <div key={revision.id} className="flex items-center gap-3">{revision.contract && <LayoutThumbnail draft={revision.contract} className="w-20 shrink-0"/>}<p className="min-w-0"><span className="block font-medium">Revision {revision.revision}</span><span className="block break-all text-neutral-500">{date(revision.publishedAt)} · {revision.contractHash.slice(0, 12)}</span></p></div>)}
          </div>}
        </li>; })}</ul>}
    </SectionCard>
    <SectionCard title="Supported device profiles" description="Only OORO Standard V3 can reach screens. Custom profiles stay draft only until measured on hardware.">
      <ul className="grid gap-2 text-xs sm:grid-cols-2">{profileOptions.map(profile => <li key={profile.id} className="rounded-lg border border-neutral-200 p-3"><p className="font-medium">{profile.label}</p><p className="mt-1 text-neutral-500">{profile.target.width}×{profile.target.height} · Custom publishing not certified</p></li>)}</ul>
    </SectionCard>
  </main>;
}
