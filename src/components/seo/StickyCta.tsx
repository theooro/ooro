import Link from "next/link";
/** Mobile-only action bar. The spacer keeps it from covering the footer, so it adds no layout shift. */
export function StickyCta({ href, label }: { href: string; label: string }) {
  return <>
    <div aria-hidden="true" className="h-20 md:hidden" />
    <nav aria-label="Campaign actions" className="fixed inset-x-0 bottom-0 z-40 flex gap-3 border-t border-white/10 bg-[#080a09] p-3 md:hidden">
      <Link className="inline-flex min-h-12 flex-1 items-center justify-center rounded-lg bg-[#dfff00] px-3 text-sm font-semibold text-black" href={href}>{label}</Link>
      <a className="inline-flex min-h-12 flex-1 items-center justify-center rounded-lg border border-white/40 px-3 text-sm font-semibold text-white" href="#estimate">Estimate budget</a>
    </nav>
  </>;
}
