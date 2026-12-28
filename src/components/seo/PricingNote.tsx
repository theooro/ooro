import Link from "next/link";
import { PLANNING_AUTO_DAY_RATE_RUPEES as rate } from "@/lib/campaign-policy";
import { OORO_COST_PER_SESSION } from "@/src/lib/seo/cpm";
/** Price first, then the three figures a buyer must not confuse. */
export function PricingNote({ city, live }: { city: string; live: boolean }) {
  return <section className="container-ooro pb-14">
    <h2 className="text-2xl font-semibold">Pricing</h2>
    <p className="mt-4 max-w-3xl text-lg leading-8"><strong>₹{rate} per auto per day</strong>, about <strong>₹{OORO_COST_PER_SESSION} per passenger session</strong> if an auto carries 24 passengers a day (12 rides × 2, an assumption).</p>
    <p className="mt-3 max-w-3xl leading-7 text-neutral-700">{live ? "Published Standard base price with a 30-day minimum. Inventory, taxes and final terms are confirmed in writing before booking." : `This is the Bengaluru published price, shown for budgeting only. It is not a ${city} quote, and nothing can be bought there yet.`}</p>
    <dl className="mt-6 grid max-w-4xl gap-4 sm:grid-cols-3">{[
      ["Modelled passenger sessions", "An estimate from the assumptions above, used for planning. Not a count of people."],
      ["Verified plays", "Device records that a screen reported playing the creative. They do not show that anyone watched."],
      ["Campaign delivery", "What actually ran: the screens, dates and plays in your campaign report, which can differ from the plan."],
    ].map(([term, text]) => <div key={term} className="rounded-xl border border-black/15 bg-white p-4"><dt className="font-semibold">{term}</dt><dd className="mt-2 text-sm leading-6 text-neutral-700">{text}</dd></div>)}</dl>
    <p className="mt-4 flex flex-wrap gap-5"><Link className="underline underline-offset-4" href="/tools/cpm-compare">Compare with your other media quotes</Link><Link className="underline underline-offset-4" href="/methodology">Measurement methodology</Link></p>
  </section>;
}
