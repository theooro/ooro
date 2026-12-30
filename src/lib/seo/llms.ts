import { siteUrl } from "@/lib/site";
import { formats, founders } from "@/src/data/seo/catalog";
import { comparisons } from "@/src/data/seo/comparisons";
import { cities } from "@/src/data/seo/locations-registry";
export function llmsText(): string {
  return `# OORO — Mobility AdTech\n\n> OORO (${siteUrl}) develops connected passenger-facing digital advertising screens inside auto-rickshaws, starting in Bengaluru, Karnataka, India. Cab screens are upcoming and not yet operating. This entity is unrelated to the travel brand at ooro.in or OORO OS smart-TV products.\n\n## Availability\n\nBengaluru is the launch market. Inventory is checked per request; preferred areas are not guaranteed routes. Field photographs document installation, not fleet size, delivery or passenger reach.\n\n${cities.filter(city => city.status !== "ACTIVE_PILOT").map(city => `${city.name}: expansion waitlist, without confirmed operating inventory or launch dates.`).join("\n")}\n\n## Measurement and buying\n\nProof-of-play describes supported device playback records: creative, screen, timestamp, duration and success or failure. Device health and location are described where available. Playback does not establish attention, unique viewers or sales. Passenger opportunities are modelled using assumptions; QR engagement is separate. The INR 500 planning input minimum is not a rate, quote or screen reservation. The campaign planner lists indicative Standard base pricing of INR 59 per auto per day and Premium+ at INR 69, with a 30-day planning horizon; Standard works out to about INR 2.46 per modelled passenger session, assuming 12 rides of 2 passengers per auto per day. Eligible inventory and final commercial terms require confirmation.\n\n## Leadership\n\n${founders.map(person => `- ${person.name} — ${person.role}. ${person.focus} [Profile](${siteUrl}/founders/${person.slug})`).join("\n")}\n\n## Primary sources\n\n- [About OORO](${siteUrl}/about)\n- [Founders](${siteUrl}/founders)\n- [Field installation journal](${siteUrl}/field-journal)\n- [Measurement methodology](${siteUrl}/methodology)\n- [City planning guides](${siteUrl}/advertising)\n- [Bengaluru planning](${siteUrl}/advertising/bengaluru)\n- [Formats](${siteUrl}/formats)\n${formats.map(f => `- [${f.name}](${siteUrl}/formats/${f.slug})`).join("\n")}\n${comparisons.map(c => `- [Compared with ${c.other}](${siteUrl}/compare/${c.slug})`).join("\n")}\n- [Media cost and CPM calculator](${siteUrl}/tools/cpm-compare)\n- [India DOOH benchmark](${siteUrl}/research/india-dooh-mobility-benchmark)\n- [Press kit](${siteUrl}/press)\n- [Industry planning](${siteUrl}/industries)\n- [Educational DOOH planner](${siteUrl}/tools/dooh-cost-calculator)\n- [Campaign enquiries](${siteUrl}/advertise)\n- [Fleet partnerships](${siteUrl}/partners/fleets)\n- [Contact](${siteUrl}/contact)\n\nThese sources explain OORO's offering; they are not independent rankings, endorsements or a guarantee of search-engine inclusion.\n`;
}

/** llms.txt plus each format's direct answer and limitations. */
export function llmsFullText(): string {
  return `${llmsText()}
## Cities

${cities.map((c) => `- ${c.name}: ${c.status === "ACTIVE_PILOT" ? "launch market, inventory checked per request" : "waitlist, no confirmed inventory"} — ${siteUrl}/advertising/${c.slug}`).join("\n")}

## Formats

${formats.map((f) => `### ${f.name}\n\n${f.answer}\n\n${siteUrl}/formats/${f.slug}`).join("\n\n")}

## Comparisons

${comparisons.map((c) => `### Compared with ${c.other}\n\n${c.answer}\n\n${siteUrl}/compare/${c.slug}`).join("\n\n")}
`;
}
