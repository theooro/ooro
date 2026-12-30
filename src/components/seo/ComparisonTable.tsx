const columns = ["What to compare", "OORO mobility DOOH", "Static hoardings", "Bus shelters", "Meta / Google ads"];
const rows = [
  ["Where it is seen", "Inside eligible auto-rickshaws", "A fixed roadside site", "A fixed waiting area", "In apps, feeds and search"],
  ["Buying unit", "Auto or screen per day", "Site per month", "Panel or shelter per period", "Auction: impression or click"],
  ["Location control", "Area preference, no fixed route", "Exact site", "Exact stop", "Platform geo-targeting"],
  ["Creative changes", "New file, after review", "Reprint and remount", "Reprint, unless digital", "New upload, after review"],
  ["Delivery evidence", "Device playback records", "Site photos and audits", "Site photos and audits", "Platform reporting"],
];
/** Qualitative differences only: no competitor price or performance figures. */
export function ComparisonTable() {
  return <section className="container-ooro pb-14"><h2 className="text-2xl font-semibold">How the channels differ</h2>
    <div className="mt-6 overflow-x-auto rounded-xl border border-black/20" role="region" aria-label="Advertising channel comparison" tabIndex={0}>
      <table className="w-full min-w-[760px] border-collapse text-left text-sm">
        <thead className="bg-[#e4e8d6]"><tr>{columns.map((c) => <th className="p-4" scope="col" key={c}>{c}</th>)}</tr></thead>
        <tbody>{rows.map(([head, ...cells]) => <tr className="border-t border-black/15 align-top" key={head}><th scope="row" className="p-4 font-semibold">{head}</th>{cells.map((cell, i) => <td className="p-4 leading-6" key={i}>{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>
  </section>;
}
