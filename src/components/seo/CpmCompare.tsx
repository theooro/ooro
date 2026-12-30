"use client";
import { useState } from "react";
import { costPerSession, cpm, OORO_AUTO_DAY_RATE, OORO_OPPORTUNITIES_PER_AUTO_DAY } from "@/src/lib/seo/cpm";
const channels = [
  { name: "OORO passenger screen (1 auto, 1 day)", cost: String(OORO_AUTO_DAY_RATE), reach: String(OORO_OPPORTUNITIES_PER_AUTO_DAY) },
  { name: "Static hoarding", cost: "", reach: "" },
  { name: "Bus shelter", cost: "", reach: "" },
  { name: "Meta / Google ads", cost: "", reach: "" },
];
const rupees = (value: number | null) => (value === null ? "Enter both figures" : `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);
export function CpmCompare() {
  const [rows, setRows] = useState(channels);
  const [showCpm, setShowCpm] = useState(false);
  const set = (i: number, key: "cost" | "reach", value: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [key]: value } : r)));
  const headings = ["Channel", "Cost (₹)", "Sessions or impressions", "Cost per session or impression", ...(showCpm ? ["CPM (per 1,000)"] : [])];
  return <>
    <label className="flex min-h-11 items-center gap-3 text-sm font-medium"><input type="checkbox" className="size-5" checked={showCpm} onChange={(e) => setShowCpm(e.target.checked)} />Show CPM view (secondary)</label>
    {showCpm && <p className="mt-2 max-w-3xl text-sm leading-6 text-neutral-700">CPM lines up units only. A seated ride session, a billboard passer-by and a served social impression are different kinds of exposure, so the lowest CPM is not automatically the best buy.</p>}
    <div className="mt-4 overflow-x-auto rounded-xl border border-black/20" role="region" aria-label="Media cost calculator" tabIndex={0}>
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead className="bg-[#e4e8d6]"><tr>{headings.map((h) => <th key={h} scope="col" className="p-4">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => {
          const filled = r.cost !== "" && r.reach !== "";
          return <tr key={r.name} className="border-t border-black/15"><th scope="row" className="p-4 font-semibold">{r.name}</th>
            {(["cost", "reach"] as const).map((key) => <td key={key} className="p-2"><input aria-label={`${r.name} ${key === "cost" ? "cost" : "sessions or impressions"}`} className="min-h-11 w-full rounded-lg border border-black/20 bg-white px-3" type="number" min={0} value={r[key]} onChange={(e) => set(i, key, e.target.value)} /></td>)}
            <td className="p-4"><output>{rupees(filled ? costPerSession(Number(r.cost), Number(r.reach)) : null)}</output></td>
            {showCpm && <td className="p-4"><output>{rupees(filled ? cpm(Number(r.cost), Number(r.reach)) : null)}</output></td>}</tr>;
        })}</tbody>
      </table>
    </div>
  </>;
}
