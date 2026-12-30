"use client";
import { useState } from "react";
import { calculatePlanning } from "../../lib/seo/estimator";
const fields = [
  ["screens", "Screens", 1, 1000],
  ["days", "Days", 1, 365],
  ["budget", "Budget (₹)", 500, 10000000],
] as const;
export function Reach({ place, brief }: { place: string; brief: string }) {
  const [values, set] = useState({ screens: "10", days: "14", budget: "5000" });
  const valid = fields.every(
    ([key, , min, max]) =>
      Number.isInteger(+values[key]) &&
      +values[key] >= min &&
      +values[key] <= max,
  );
  const plan = calculatePlanning({
    screens: +values.screens,
    days: +values.days,
    budget: +values.budget,
  });
  return (
    <section id="estimate">
      <h2>Estimate reach and budget in {place}</h2>
      <div className="geo-fields">
        {fields.map(([key, label, min, max]) => (
          <label key={key}>
            {label}
            <input
              type="number"
              min={min}
              max={max}
              required
              inputMode="numeric"
              value={values[key]}
              onChange={(e) => set({ ...values, [key]: e.currentTarget.value })}
            />
          </label>
        ))}
      </div>
      <output aria-live="polite">
        {valid
          ? plan.modelledOpportunities.toLocaleString("en-IN") +
            " passenger opportunities · ₹" +
            Math.round(plan.budgetPerDay).toLocaleString("en-IN") +
            " per day"
          : "Enter 1–1,000 screens, 1–365 days and ₹500–₹1,00,00,000 in whole numbers."}
      </output>
      <p>
        Example only. Each screen-day assumes 12 trips with two passengers each.
        Repeat journeys count. Budget changes your daily allocation, not the
        number of screens. This is neither unique reach nor a quote.
      </p>
      {valid && (
        <a
          className="geo-action"
          href={brief + "&" + new URLSearchParams(values)}
        >
          Use estimate in my brief ↗
        </a>
      )}
    </section>
  );
}
