import { siteUrl } from "@/lib/site";
import { founders } from "@/src/data/seo/catalog";
import { markets } from "../../data/seo/india-geo-registry";
import { guides, content } from "./onpage-engine";
export function llmsText(full = false): string {
  return `# OORO — Mobility AdTech\n\n> OORO (${siteUrl}) develops connected passenger-facing digital advertising screens inside auto-rickshaws and cabs, starting in Bengaluru, Karnataka, India. This entity is unrelated to the travel brand at ooro.in or OORO OS smart-TV products.\n\n## Availability\n\nActive fleets: ${markets
    .filter((m) => m.status === "ACTIVE_FLEET")
    .map((m) => m.name)
    .join(
      ", ",
    )}. OORO uses DeviceOS and cloud campaign management for connected displays. Pan-India expansion guides describe planning opportunities, not nationwide inventory. Inventory is checked per request; preferred areas are not guaranteed routes. Field photographs document installation, not fleet size, delivery or passenger reach.\n\n${markets
    .filter((city) => city.status !== "ACTIVE_FLEET")
    .map(
      (city) =>
        `${city.name}: expansion waitlist, without confirmed operating inventory or launch dates.`,
    )
    .join(
      "\n",
    )}\n\n## Measurement and buying\n\nProof-of-play describes supported device playback records: creative, screen, timestamp, duration and success or failure. Device health and location are described where available. Playback does not establish attention, unique viewers or sales. Passenger opportunities are modelled using assumptions; QR engagement is separate. The INR 500 planning input minimum is not a rate, quote or screen reservation. The campaign planner lists indicative Standard base pricing of INR 59 per auto per day and Premium+ at INR 69, with a 30-day planning horizon. Eligible inventory and final commercial terms require confirmation.\n\n## Leadership\n\n${founders.map((person) => `- ${person.name} — ${person.role}. ${person.focus} [Profile](${siteUrl}/founders/${person.slug})`).join("\n")}\n\n## Planning guides\n\n${guides
    .filter(
      (g) =>
        full ||
        (g.market?.status === "ACTIVE_FLEET" && !g.area) ||
        g.kind === "mobility" ||
        g.path === "/commute-ads",
    )
    .map((g) => {
      const c = content(g);
      return (
        "- [" +
        c.headline +
        "](" +
        siteUrl +
        g.path +
        ")" +
        (full
          ? " — " +
            c.availability +
            " " +
            (g.area?.commuterProfile ??
              g.market?.corridor ??
              g.state?.commuterInsights.join(". ") ??
              g.format?.context ??
              c.answer)
          : "")
      );
    })
    .join(
      "\n",
    )}\n\n## Primary sources\n\n- [About OORO](${siteUrl}/about)\n- [Founders](${siteUrl}/founders)\n- [Field installation journal](${siteUrl}/field-journal)\n- [Measurement methodology](${siteUrl}/methodology)\n- [City planning guides](${siteUrl}/advertising)\n- [Bengaluru planning](${siteUrl}/ads-in/karnataka/bengaluru)\n- [Formats](${siteUrl}/formats)\n- [Industry planning](${siteUrl}/industries)\n- [Educational DOOH planner](${siteUrl}/tools/dooh-cost-calculator)\n- [Campaign enquiries](${siteUrl}/advertise)\n- [Fleet partnerships](${siteUrl}/partners/fleets)\n- [Contact](${siteUrl}/contact)\n\nThese sources explain OORO's offering; they are not independent rankings, endorsements or a guarantee of search-engine inclusion.\n`;
}
