"use client";
import { useState } from "react";
export interface CoverageRow {
  name: string;
  type: string;
  parent: string;
  group: string;
  path: string;
  brief: string;
  area?: number;
  places: string;
  search: string;
}
export function CoverageTable({
  rows,
  name,
}: {
  rows: CoverageRow[];
  name: string;
}) {
  const [group, setGroup] = useState("All");
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const matches = rows.filter(
    (row) =>
      (group === "All" || row.group === group) &&
      (!term || row.search.includes(term)),
  );
  return (
    <div className="coverage-controls">
      <div className="coverage-filters">
        <label>
          Search {name}
          <input
            type="search"
            placeholder="Name, landmark or ward number"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label>
          Area type
          <select value={group} onChange={(e) => setGroup(e.target.value)}>
            {["All", ...new Set(rows.map((r) => r.group))].map((key) => (
              <option key={key}>{key}</option>
            ))}
          </select>
        </label>
      </div>
      <p aria-live="polite">
        {matches.length} of {rows.length} areas
      </p>
      <div
        role="region"
        aria-label={"Coverage directory for " + name}
        className="geo-table"
        tabIndex={0}
      >
        <table>
          <caption className="sr-only">
            {name} administrative areas and campaign preferences
          </caption>
          <thead>
            <tr>
              {[
                "Area",
                "Parent",
                "Area (km²)",
                "Localities and references",
                "Campaign",
              ].map((x) => (
                <th key={x} scope="col">
                  {x}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matches.map((r) => (
              <tr key={r.path}>
                <th scope="row">
                  <a href={r.path}>{r.name}</a>
                  <small>{r.type}</small>
                </th>
                <td>{r.parent}</td>
                <td>{r.area ?? "—"}</td>
                <td>{r.places || "—"}</td>
                <td>
                  <a href={r.brief} aria-label={"Build a brief for " + r.name}>
                    Brief ↗
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!matches.length && (
          <p>No matching areas. Try a different type or clear the search.</p>
        )}
      </div>
    </div>
  );
}
