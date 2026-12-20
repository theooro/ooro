"use client";
import { useState } from "react";
export interface Row {
  name: string;
  path: string;
  kind: string;
  context: string;
  area?: number;
  brief: string;
  search: string;
}
export function CoverageTable({ rows }: { rows: Row[] }) {
  const [query, setQuery] = useState(""),
    [kind, setKind] = useState("");
  const visible = rows.filter(
    (r) =>
      (!kind || r.kind === kind) &&
      r.search.includes(query.toLowerCase().trim()),
  );
  return (
    <>
      <div className="my-5 flex flex-wrap gap-3">
        <input
          className="min-w-0 rounded-lg border p-3"
          type="search"
          aria-label="Search coverage"
          placeholder="Search by name or ward"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          className="max-w-full rounded-lg border bg-white p-3"
          aria-label="Coverage type"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="">All areas</option>
          {[
            ...new Set([
              "Corporations / Zones",
              "Wards",
              "Statutory Towns",
              "Localities",
              ...rows.map((r) => r.kind),
            ]),
          ].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </div>
      <p role="status">{visible.length} matching areas</p>
      <div
        className="mt-3 max-h-[32rem] overflow-auto rounded-xl border"
        tabIndex={0}
        role="region"
        aria-label="Coverage results"
      >
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-[#e4e8d6]">
            <tr>
              {[
                "Area",
                "Parent and local references",
                "Approx. km²",
                "Campaign",
              ].map((h) => (
                <th key={h} className="p-3">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.path} className="border-t">
                <th scope="row" className="p-3">
                  <a className="underline" href={r.path}>
                    {r.name}
                  </a>
                </th>
                <td className="p-3">{r.context}</td>
                <td className="p-3">{r.area ?? "—"}</td>
                <td className="p-3">
                  <a
                    className="underline"
                    href={r.brief}
                    aria-label={"Brief for " + r.name}
                  >
                    Build brief
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
