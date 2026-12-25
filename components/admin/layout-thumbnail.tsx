import type { LayoutDraft } from "@/apps/api/src/domain/layout-studio";

/** Geometry-only miniature at the layout's real aspect ratio. Never shows media, metrics or proof. */
export function LayoutThumbnail({ draft, labels = false, className = "w-full" }: { draft: Pick<LayoutDraft, "target" | "zones">; labels?: boolean; className?: string }) {
  return <span aria-hidden="true" className={`admin-preview-surface relative block overflow-hidden rounded-md border border-black/20 bg-[#090b0a] ${className}`} style={{ aspectRatio: `${draft.target.width} / ${draft.target.height}` }}>
    {draft.zones.filter(zone => zone.visible).map(zone => <span key={zone.id} className="absolute grid place-items-center overflow-hidden border border-[#090b0a] bg-[#3b4330] text-center text-[9px] font-medium leading-tight text-white" style={{ left: `${zone.geometry.x * 100}%`, top: `${zone.geometry.y * 100}%`, width: `${zone.geometry.width * 100}%`, height: `${zone.geometry.height * 100}%`, zIndex: zone.zIndex }}>{labels ? zone.type.replaceAll("_", " ") : null}</span>)}
  </span>;
}
