import { admin, briefParams } from "../../data/seo/admin-hierarchy";
import {
  india,
  type State,
  type Market,
} from "../../data/seo/india-geo-registry";
import { formats, type EditorialOffering } from "../../data/seo/catalog";
import type { Locality } from "../../data/seo/locations-registry";
import { seoMetadata } from "./metadata-engine";
import type { Faq } from "./schema-factory";
export interface Guide {
  path: string;
  kind: "state" | "city" | "area" | "commute" | "mobility" | "format";
  state?: State;
  market?: Market;
  area?: Locality;
  format?: EditorialOffering;
}
export const guides: Guide[] = [
  { path: "/commute-ads", kind: "commute" },
  { path: "/mobility-ads", kind: "mobility" },
  ...formats.map(
    (format): Guide => ({
      format,
      path: "/formats/" + format.slug,
      kind: "format",
    }),
  ),
];
for (const state of india) {
  guides.push(
    { state, path: state.path, kind: "state" },
    { state, path: "/commute-ads/" + state.stateSlug, kind: "commute" },
  );
  for (const market of state.markets) {
    guides.push({ state, market, path: market.path, kind: "city" });
    for (const area of market.areas)
      guides.push({
        state,
        market,
        area,
        path: market.path + "/" + area.slug,
        kind: "area",
      });
  }
}
export const guideFor = (path: string) => guides.find((g) => g.path === path);
export function content(g: Guide) {
  const { market: m, state: s, area: a, format: f, kind } = g;
  const place = a
    ? a.name + ", " + m!.name
    : (m?.name ?? s?.stateName ?? "India");
  const primary = f
    ? f.name
    : kind === "commute"
      ? "Commute ads"
      : kind === "mobility"
        ? "Mobility ads"
        : "DOOH & commute ads";
  const headline =
    (kind === "state" ? "Mobility DOOH ads" : primary) + " in " + place;
  const short = s?.isoCode === "IN-DH" && !m ? "DNH and Daman and Diu" : place;
  const title = (kind === "state" ? "Ads in " : primary + " in ") + short;
  const status = m?.status ?? s?.status;
  const availability =
    !m && s && status === "ACTIVE_FLEET"
      ? "Active fleet in " +
        s.markets
          .filter((x) => x.status === "ACTIVE_FLEET")
          .map((x) => x.name)
          .join(", ") +
        ". Coverage elsewhere requires confirmation."
      : status === "WAITLIST"
        ? "Expansion enquiry only. No fleet or launch date is confirmed."
        : status === "ACTIVE_FLEET"
          ? "Active fleet. Check dates and eligible vehicles before booking."
          : status === "ONBOARDING"
            ? "Fleet onboarding is underway. Check dates before requesting a campaign."
            : "Active fleets in Bengaluru, Hyderabad and Chennai. Check inventory for your dates.";
  const example =
    a?.keyLandmarks.join(" and ") ??
    m?.corridor ??
    s?.topTransitCorridors.join(" or ") ??
    "Silk Board to Bellandur in Bengaluru";
  const use =
    a?.recommendedUseCases.join(", ") ??
    m?.vertical ??
    s?.markets.map((x) => x.vertical).join(" or ") ??
    "local retail and services";
  const intro =
    kind === "commute"
      ? "Commute ads in " + place + " can reach riders on recurring journeys"
      : kind === "mobility"
        ? "Mobility ads in India bring brand messages to riders travelling between neighbourhoods"
        : f
          ? headline + " can put a local offer in front of riders"
          : "In " +
            place +
            ", OORO plans digital out-of-home (DOOH) ads for journeys";
  const answer =
    intro +
    " using passenger-facing screens inside auto-rickshaws and cabs. Share preferred corridors, dates and a flexible budget. OORO checks inventory before booking. Where supported, proof-of-play telemetry records playback separately from passenger attention. " +
    (status === "WAITLIST" ? "This market is waitlisted." : "");
  const query = new URLSearchParams({
    ...(s ? { state: s.stateSlug } : {}),
    ...(m ? { city: m.slug } : {}),
    ...(a ? { locality: a.slug } : {}),
    format: "mobility-dooh",
    ...(f ? { creative: f.slug } : {}),
  });
  const unit = admin.byPath.get(g.path);
  const brief =
    "/tools/campaign-brief-builder?" +
    (unit && unit.level !== "COUNTRY" ? briefParams(unit) : query);
  const faqs: Faq[] = [
    {
      question: "How do I choose a DOOH network in " + place + "?",
      answer:
        "Ask each provider for eligible vehicles, a sample playback report and a written quote for the same dates. " +
        availability,
    },
    {
      question: "How much do auto ads in " + place + " cost?",
      answer:
        "The price depends on eligible screens, campaign length and the delivery agreement. Ask for an itemised estimate for " +
        example +
        ". The planner models a budget, not a tariff.",
    },
    {
      question: "How can I verify proof of play in " + place + "?",
      answer:
        "Match creative IDs and screen IDs to timestamps and successful play events. Request exceptions separately. A play does not prove that a passenger watched or bought anything.",
    },
    {
      question: "Which journeys in " + place + " have the longest dwell time?",
      answer:
        "OORO has no verified dwell-time ranking here. Compare actual trip durations by time of day before prioritising " +
        example +
        ". Trip duration alone cannot establish viewing time.",
    },
    {
      question: "What offer could I test in " + place + "?",
      answer:
        f?.context ??
        a?.planningAdvice ??
        m?.legacy?.planningAdvice ??
        "Consider " +
          use +
          ". Give the rider one action, then compare enquiries against a baseline for the same days of the week.",
    },
    {
      question: "Can I guarantee a route in " + place + "?",
      answer:
        "No. " +
        example +
        " can inform a preferred catchment. Vehicles move, and the confirmed plan determines eligible delivery.",
    },
  ];
  const crumbs = unit
    ? admin.lineage(unit).map((x) => ({ name: x.name, path: x.path }))
    : [
        { name: "Commute ads", path: "/commute-ads" },
        ...(s ? [{ name: s.stateName, path: s.path }] : []),
        ...(m ? [{ name: m.name, path: m.path }] : []),
      ];
  if (crumbs.at(-1)?.path !== g.path)
    crumbs.push({ name: a?.name ?? f?.name ?? headline, path: g.path });
  return {
    headline,
    place,
    answer,
    availability,
    example,
    use,
    brief,
    faqs,
    crumbs,
    metadata: seoMetadata(
      g.path,
      title,
      title +
        ". " +
        (status === "WAITLIST"
          ? "Check expansion status"
          : "Plan passenger screens") +
        ", compare formats and prepare a budget with proof-of-play checks.",
    ),
  };
}
