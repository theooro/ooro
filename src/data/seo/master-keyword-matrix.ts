/**
 * One primary URL per intent cluster. Pages for formats added in this file,
 * comparisons and tools read their H1, title and description from here, so the
 * matrix and the site cannot drift apart. No search volumes are recorded: none
 * were measured, and invented volumes would mislead prioritisation.
 */
export type PageType =
  | "FORMAT_PILLAR"
  | "CITY_HUB"
  | "LOCALITY"
  | "DISTRICT"
  | "GLOBAL_COUNTRY"
  | "TOOL"
  | "COMPARISON"
  | "GUIDE";

export interface KeywordCluster {
  id: string;
  /** A path, or a pattern with {city} {area} {district} {country} placeholders. */
  canonicalUrl: string;
  pageType: PageType;
  keywords: readonly string[];
  primaryH1: string;
  titleTemplate: string;
  metaDescriptionTemplate: string;
  secondaryH2s: readonly string[];
  faqPrompts: readonly string[];
}

function cluster(
  id: string,
  pageType: PageType,
  canonicalUrl: string,
  primaryH1: string,
  titleTemplate: string,
  metaDescriptionTemplate: string,
  keywords: string,
  secondaryH2s: readonly string[],
  faqPrompts: readonly string[],
): KeywordCluster {
  return {
    id,
    pageType,
    canonicalUrl,
    primaryH1,
    titleTemplate,
    metaDescriptionTemplate,
    keywords: keywords.split("|"),
    secondaryH2s,
    faqPrompts,
  };
}

export const keywordClusters: readonly KeywordCluster[] = [
  // ---- Format pillars --------------------------------------------------
  cluster(
    "dooh",
    "FORMAT_PILLAR",
    "/formats/dooh-advertising",
    "DOOH advertising (digital out-of-home)",
    "DOOH advertising: digital out-of-home",
    "What digital out-of-home advertising is, where OORO's in-vehicle screens fit, how delivery is recorded and what to confirm before booking.",
    "dooh|dooh advertising|digital out of home|digital out-of-home advertising|digital ooh|dooh network|dooh company|dooh agency|dooh platform|dooh media|dooh screens|digital signage advertising network",
    ["Where DOOH screens sit", "Buying and measurement", "Before requesting a campaign"],
    ["What does DOOH stand for?", "How is DOOH measured?"],
  ),
  cluster(
    "pdooh",
    "FORMAT_PILLAR",
    "/formats/programmatic-dooh",
    "Programmatic DOOH (pDOOH)",
    "Programmatic DOOH (pDOOH) explained",
    "How programmatic digital out-of-home is bought, and how that differs from OORO's current direct booking of passenger screens.",
    "programmatic dooh|pdooh|programmatic digital out of home|programmatic ooh|dooh dsp|dooh ssp|programmatic dooh india|programmatic outdoor advertising",
    ["How programmatic buying works", "How OORO sells today", "Questions for any pDOOH supplier"],
    ["Can I buy OORO screens through a DSP?", "What is an impression multiplier?"],
  ),
  cluster(
    "ooh",
    "FORMAT_PILLAR",
    "/formats/outdoor-ooh-advertising",
    "Outdoor (OOH) advertising",
    "Outdoor and OOH advertising guide",
    "Compare outdoor media families, from hoardings and street furniture to transit and in-vehicle screens, and choose by the job you need done.",
    "ooh|ooh ads|ooh advertising|out of home advertising|outdoor ads|outdoor advertising|outdoor media|outdoor media agency|ambient advertising|ooh agency|ooh company",
    ["Outdoor media families", "Choosing by objective", "Costs to ask about"],
    ["What is the difference between OOH and DOOH?", "Is in-vehicle advertising outdoor advertising?"],
  ),
  cluster(
    "in-cab",
    "FORMAT_PILLAR",
    "/formats/in-cab-screen-advertising",
    "In-cab screen advertising",
    "In-cab screen advertising campaign planning",
    "Plan passenger-facing cab screen campaigns with hardware, vehicle and date eligibility reviewed by OORO.",
    "in-cab ads|in cab advertising|cab screen ads|taxi ads|taxi advertising|taxi interior digital screens|rideshare advertising|app cab advertising|uber cab advertising|ola cab advertising|rapido cab advertising|taxi tv|in-taxi screens",
    ["Start with the campaign context", "Before requesting a campaign"],
    ["Is inventory guaranteed for this campaign?", "What evidence can I review?"],
  ),
  cluster(
    "in-auto",
    "FORMAT_PILLAR",
    "/formats/auto-rickshaw-advertising",
    "Auto-rickshaw advertising",
    "Auto-rickshaw advertising campaign planning",
    "Passenger-facing digital screens inside eligible auto-rickshaws, with campaign inventory confirmed before booking.",
    "in-auto ads|auto rickshaw ads|auto rickshaw advertising|auto digital screen ads|tuk-tuk advertising|three-wheeler transit ads|auto advertising|in-auto screen advertising",
    ["Start with the campaign context", "Before requesting a campaign"],
    ["Is inventory guaranteed for this campaign?", "What evidence can I review?"],
  ),
  cluster(
    "mobility",
    "FORMAT_PILLAR",
    "/formats/transit-mobility-advertising",
    "Transit and mobility advertising",
    "Transit and mobility advertising",
    "Commute, transit and in-vehicle advertising formats compared, including what a passenger screen does that a vehicle wrap or moving billboard does not.",
    "commute ads|mobility ads|mobility advertising|transit ads|transit advertising|transit media|moving billboard ads|in-vehicle advertising|passenger screen advertising|fleet media network|mobile digital billboards",
    ["Inside the vehicle and outside it", "What OORO offers", "Planning a commute brief"],
    ["Does OORO sell moving billboards?", "What is a fleet media network?"],
  ),
  cluster(
    "hyperlocal",
    "FORMAT_PILLAR",
    "/formats/hyperlocal-dooh",
    "Hyperlocal DOOH advertising",
    "Hyperlocal DOOH advertising campaign planning",
    "Turn a neighborhood or service-area preference into an actionable mobility advertising brief.",
    "hyperlocal dooh|hyperlocal advertising|geo-fenced vehicle ads|geofenced dooh|locality advertising screens",
    ["Start with the campaign context", "Before requesting a campaign"],
    ["Is inventory guaranteed for this campaign?", "What evidence can I review?"],
  ),
  cluster(
    "qr",
    "FORMAT_PILLAR",
    "/formats/qr-code-transit-ads",
    "QR-code transit campaigns",
    "QR-code transit campaigns campaign planning",
    "Connect passenger-screen creative to a mobile offer or enquiry page, with QR engagement reviewed separately from playback.",
    "qr code transit ads|interactive passenger ads|qr advertising in cabs|scan to buy transit ads",
    ["Start with the campaign context", "Before requesting a campaign"],
    ["Is inventory guaranteed for this campaign?", "What evidence can I review?"],
  ),
  // ---- Guides and existing landing pages -------------------------------
  cluster(
    "proof-of-play",
    "GUIDE",
    "/methodology",
    "Clear about what is verified and what is estimated.",
    "OORO Campaign Planning Methodology",
    "Read the assumptions behind OORO's campaign planning estimates and the limitations of audience and playback measures.",
    "proof of play advertising|proof of play|dooh measurement|dooh impressions methodology",
    ["Current planning benchmark"],
    ["Is an estimated impression a verified view?"],
  ),
  cluster(
    "bengaluru-cost",
    "GUIDE",
    "/auto-advertising-cost-bengaluru",
    "OORO advertising pricing starts with a campaign brief.",
    "OORO Advertising Pricing & Campaign Options in Bengaluru",
    "See OORO's daily auto-screen rates, minimum campaign terms and how to request confirmed availability.",
    "auto advertising cost bangalore|auto rickshaw advertising rates|cab advertising rates bangalore|dooh advertising cost per day|dooh pricing india|transit advertising minimum budget",
    ["What can vary between campaign options"],
    ["What is the minimum campaign term?"],
  ),
  cluster(
    "bengaluru-auto",
    "GUIDE",
    "/auto-rickshaw-advertising-bangalore",
    "Auto-rickshaw advertising in Bengaluru",
    "Auto-rickshaw advertising in Bengaluru",
    "Passenger-screen advertising in Bengaluru autos, with eligibility and dates confirmed before booking.",
    "auto rickshaw advertising in bangalore|auto ads bengaluru",
    ["Plan the campaign"],
    ["Which areas can I prefer?"],
  ),
  cluster(
    "bengaluru-cab",
    "GUIDE",
    "/cab-advertising-bengaluru",
    "Cab advertising in Bengaluru",
    "Cab advertising in Bengaluru",
    "Plan in-cab screen advertising requests in Bengaluru with vehicle eligibility reviewed first.",
    "cab advertising bangalore|taxi ads bengaluru",
    ["Plan the campaign"],
    ["Which vehicles are eligible?"],
  ),
  cluster(
    "bengaluru-outdoor",
    "GUIDE",
    "/outdoor-advertising-bengaluru",
    "Outdoor advertising in Bengaluru",
    "Outdoor advertising in Bengaluru",
    "Weigh outdoor options in Bengaluru, including passenger screens inside autos.",
    "outdoor advertising bangalore|outdoor ads bengaluru|hoarding alternatives bangalore",
    ["Plan the campaign"],
    ["How does a passenger screen differ from a hoarding?"],
  ),
  cluster(
    "bengaluru-digital",
    "GUIDE",
    "/digital-advertising-bengaluru",
    "Digital advertising in Bengaluru",
    "Digital advertising in Bengaluru",
    "Where in-vehicle digital screens sit alongside online channels for a Bengaluru business.",
    "digital advertising bangalore|local advertising bengaluru",
    ["Plan the campaign"],
    ["Is this online advertising?"],
  ),
  // ---- Comparisons -----------------------------------------------------
  cluster(
    "vs-hoardings",
    "COMPARISON",
    "/compare/mobility-dooh-vs-hoardings",
    "Mobility DOOH vs static hoardings",
    "Mobility DOOH vs hoardings and billboards",
    "Compare passenger screens inside auto-rickshaws with fixed hoardings on buying unit, production, evidence and when each one fits.",
    "vs hoardings|vs billboards|hoarding vs digital ads|billboard vs transit advertising|hoarding cost vs auto ads",
    ["Side-by-side comparison", "When a hoarding is the better choice", "When passenger screens fit"],
    ["Is a passenger screen cheaper than a hoarding?", "Can I use both?"],
  ),
  cluster(
    "vs-bus-shelter",
    "COMPARISON",
    "/compare/mobility-dooh-vs-bus-shelter-ads",
    "Mobility DOOH vs bus shelter ads",
    "Mobility DOOH vs bus shelter advertising",
    "Compare in-vehicle passenger screens with bus shelter panels on audience situation, location control, permissions and evidence.",
    "vs bus shelter ads|bus shelter advertising alternative|street furniture vs in-vehicle ads",
    ["Side-by-side comparison", "When a shelter is the better choice", "When passenger screens fit"],
    ["Which gives more location control?"],
  ),
  cluster(
    "vs-online",
    "COMPARISON",
    "/compare/mobility-dooh-vs-meta-google-ads",
    "Mobility DOOH vs Meta and Google ads",
    "Mobility DOOH vs Meta and Google ads",
    "Compare passenger screens with online ad platforms on targeting, billing, attribution and the kind of attention each one asks for.",
    "vs meta ads|vs google ads|dooh vs social media ads|offline vs online advertising for local business",
    ["Side-by-side comparison", "What online ads do better", "What a passenger screen adds"],
    ["Can DOOH be attributed like online ads?"],
  ),
  // ---- Tools and research ----------------------------------------------
  cluster(
    "calculator",
    "TOOL",
    "/tools/dooh-cost-calculator",
    "DOOH campaign cost & opportunity planner",
    "DOOH campaign cost & opportunity planner",
    "Explore a hypothetical screen-day and budget scenario. Modelled passenger opportunities are not unique reach, verified impressions or a quote.",
    "dooh cost calculator|campaign calculator|ad budget calculator transit|dooh roi calculator|dooh budget estimator",
    ["Quick budget & opportunity estimator"],
    ["What does the estimate include?"],
  ),
  cluster(
    "cpm",
    "TOOL",
    "/tools/cpm-compare",
    "Media cost and CPM comparison calculator",
    "Media cost and CPM calculator",
    "Compare ₹59 per auto per day with your own hoarding, shelter and online quotes, per passenger session first, with an optional CPM view.",
    "cpm calculator|cost per impression|cost per thousand impressions calculator|ooh cpm|dooh cpm|cpm comparison",
    ["Compare four channels", "How the figure is calculated", "Read the result carefully"],
    ["Is a lower CPM always better?"],
  ),
  cluster(
    "benchmark",
    "GUIDE",
    "/research/india-dooh-mobility-benchmark",
    "India DOOH and mobility media benchmark",
    "India DOOH and mobility media benchmark",
    "Published India out-of-home market figures with sources, a transparent commute-media cost model and a citable methodology.",
    "india dooh market|india ooh market size|dooh benchmark india|commute media economics|transit media research india",
    ["Market context", "Commute media cost model", "Method and limitations", "Cite or embed"],
    ["Can I quote these figures?"],
  ),
  // ---- Geography -------------------------------------------------------
  cluster(
    "city",
    "CITY_HUB",
    "/advertising/{city}",
    "OOH & DOOH advertising in {city}",
    "OOH & DOOH advertising in {city}",
    "Plan passenger-facing auto-rickshaw screen advertising in {city}.",
    "dooh in {city}|dooh advertising in {city}|ooh advertising in {city}|outdoor advertising in {city}|advertising agency near me {city}",
    ["Availability before assumptions", "{city} planning context", "Compare the channel"],
    ["Can I book OORO screens in {city} now?", "What does advertising in {city} cost?"],
  ),
  cluster(
    "locality",
    "LOCALITY",
    "/ads-in/{city}/{area}",
    "Ads in {area}, {city}",
    "Ads in {area}, {city}",
    "Plan passenger-screen advertising around {area}, {city}.",
    "ads in {area}|advertising in {area} {city}|{area} auto ads|{area} cab ads",
    ["Planning around {area}", "Useful brief inputs"],
    ["Can I guarantee a route through {area}?"],
  ),
  cluster(
    "district",
    "DISTRICT",
    "/india/{district}",
    "{district} advertising coverage",
    "{district} advertising coverage",
    "Administrative coverage and enquiry planning for {district}.",
    "advertising in {district}|{district} outdoor advertising|{district} dooh",
    ["Coverage directory"],
    ["Is inventory available in {district}?"],
  ),
  cluster(
    "country",
    "GLOBAL_COUNTRY",
    "/global/{country}",
    "Mobility DOOH planning notes: {country}",
    "Mobility DOOH notes: {country}",
    "Local terms, vehicle context and buying questions for in-vehicle advertising in {country}. OORO does not operate there.",
    "taxi advertising {country}|rideshare advertising {country}|transit dooh {country}|publicidad exterior {country}|pantallas en taxis {country}",
    ["Local vocabulary", "Vehicle and permission context", "Metro areas"],
    ["Does OORO operate in {country}?"],
  ),
];

export function clusterById(id: string): KeywordCluster {
  const found = keywordClusters.find((c) => c.id === id);
  if (!found) throw new Error("Unknown keyword cluster " + id);
  return found;
}
