import Link from "next/link";
import {
  availabilityNotice,
  type City,
  type Locality,
} from "@/src/data/seo/locations-registry";
import { calculatePlanning } from "@/src/lib/seo/estimator";
export function CampaignBrief({
  city,
  area,
  inputs,
  geography,
}: {
  geography?: string;
  city: City;
  area?: Locality;
  inputs: { screens: number; days: number; budget: number };
}) {
  const scenario = calculatePlanning(inputs);
  const query = new URLSearchParams({
    city: city.slug,
    ...(area ? { area: area.slug } : {}),
    budget: String(scenario.budget),
  });
  const subject = `OORO ${geography ?? city.name} ${area?.name ?? ""} campaign enquiry`;
  const body = `${geography ? "Preferred geography" : "Preferred city"}: ${geography ?? city.name}\nPreferred area: ${area?.name ?? "To discuss"}\nPlanning budget: INR ${scenario.budget}\nHypothetical screen scenario: ${scenario.screens}\nProposed duration: ${scenario.days} days\n\nObjective:\nPreferred dates:\nCreative requirements:\n\nI understand inventory, routes, rates and delivery are not confirmed by this planning note.`;
  return (
    <section className="container-ooro py-14">
      <h2 className="text-2xl font-semibold">Your campaign planning note</h2>
      <dl className="mt-6 grid max-w-3xl gap-5 rounded-xl border border-black/15 bg-white p-6 sm:grid-cols-2">
        {[
          [geography ? "Geography" : "City", geography ?? city.name],
          ["Preferred area", area?.name ?? "Discuss a catchment"],
          ["Planning budget", `₹${scenario.budget.toLocaleString("en-IN")}`],
          [
            "Hypothetical scenario",
            `${scenario.screens} screens for ${scenario.days} days`,
          ],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-neutral-600">{label}</dt>
            <dd className="mt-1 font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-5 max-w-3xl leading-7 text-neutral-700">
        {geography
          ? "Area preferences require an availability review."
          : availabilityNotice(city)}
      </p>
      <p className="mt-4 max-w-3xl leading-7 text-neutral-700">
        Add your objective, preferred dates, offer, landing page and creative
        requirements in the enquiry. Hypothetical screens are planning inputs;
        OORO allocates eligible inventory separately.
      </p>
      <div className="mt-7 flex flex-wrap gap-4">
        {!geography && city.status === "ACTIVE_PILOT" && (
          <Link
            className="inline-flex min-h-12 items-center rounded-lg bg-black px-5 font-semibold text-white"
            href={`/advertise?${query}`}
          >
            Continue to campaign planner
          </Link>
        )}
        <a
          className="inline-flex min-h-12 items-center rounded-lg border border-black px-5 font-semibold"
          href={`mailto:jay@theooro.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}
        >
          {geography || city.status === "ACTIVE_PILOT"
            ? "Email this enquiry"
            : "Email expansion interest"}
        </a>
      </div>
      <p className="mt-4 text-sm text-neutral-600">
        Email opens in your mail application; nothing is sent automatically.
      </p>
    </section>
  );
}
