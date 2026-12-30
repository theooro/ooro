import { admin } from "@/src/data/seo/admin-hierarchy";
import { formats } from "@/src/data/seo/catalog";
import { marketFor, stateFor } from "@/src/data/seo/india-geo-registry";
import { CampaignBrief } from "@/src/components/seo/CampaignBrief";
import { getCity, getLocality } from "@/src/data/seo/locations-registry";
import type { Metadata } from "next";
import Link from "next/link";
import { CampaignBriefBuilder } from "@/components/seo/CampaignBriefBuilder";
import { PublicPage, PublicSection } from "@/components/marketing/public-page";
import { ContentFaq } from "@/components/marketing/content-faq";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata(
  "tools/campaign-brief-builder",
  "Free DOOH Campaign Brief Builder for India",
  "Create a practical digital out-of-home campaign brief for India. Organize objectives, preferred areas, creative, budget and reporting questions.",
);

export default async function CampaignBriefBuilderPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const text = (key: string) =>
    typeof query[key] === "string" ? query[key] : "";
  const requested = admin.bySlug.get(
    text("unit") || text("ward") || text("zone") || text("district"),
  );
  const unit =
    requested && requested.stateSlug === text("state") ? requested : undefined;
  const national = text("format") === "mobility-dooh" || !!unit;
  const region = stateFor(text("state"));
  const destination =
    region?.markets.find((m) => m.slug === text("city")) ??
    (!region ? marketFor(text("city")) : undefined);
  const place = destination?.areas.find((a) => a.slug === text("locality"));
  const parts = unit
    ? admin
        .lineage(unit)
        .slice(1)
        .reverse()
        .map((x) => (x.level === "DISTRICT" ? x.name + " district" : x.name))
    : [];
  if (unit?.metro) {
    const name = marketFor(unit.metro)?.name;
    if (name && !parts.includes(name)) parts.splice(-1, 0, name);
  }
  const geography = unit
    ? parts.join(", ")
    : [
        place?.name,
        destination?.name,
        region?.stateName ?? destination?.stateName,
      ]
        .filter(Boolean)
        .join(", ") || "India";
  const notes = [
    formats.find((f) => f.slug === text("creative"))?.name ??
      "Mobility DOOH · passenger screens",
    ...["screens", "days"]
      .filter((k) => /^\d{1,4}$/.test(text(k)))
      .map((k) => text(k) + " " + k),
    "Confirm availability before booking.",
  ].join(" · ");
  const city = getCity(text("city")) ?? getCity("bengaluru")!;
  const area = getLocality(city.slug, text("area"));
  const hasScenario = Boolean(
    text("area") ||
    text("screens") ||
    text("budget") ||
    (text("city") && !["auto", "cab"].includes(text("vehicle"))),
  );
  const vehicle =
    text("vehicle") === "auto"
      ? "Auto-rickshaw"
      : text("vehicle") === "cab"
        ? "City cab"
        : "";
  const placementNames: Record<string, string> = {
    screen: "Passenger screen",
    rear: "Rear panel",
    roof: "Roof branding",
    side: "Side panels",
  };
  const selectedPlacements = [...new Set(text("placements").split(","))]
    .filter((key) => Object.hasOwn(placementNames, key))
    .map((key) => placementNames[key]);
  const paint = /^#[0-9a-fA-F]{6}$/.test(text("paint")) ? text("paint") : "";
  const finish = ["satin", "metallic", "matte"].includes(text("finish"))
    ? text("finish")
    : "";
  const lighting = ["day", "night"].includes(text("lighting"))
    ? text("lighting")
    : "";
  const studioNotes = vehicle
    ? `Studio concept: ${vehicle}. Requested placements: ${selectedPlacements.join(", ") || "To confirm"}. ${paint ? `Paint ${paint}. ` : ""}${finish ? `Finish ${finish}. ` : ""}${lighting ? `Lighting ${lighting}. ` : ""}Vehicle, placement permissions and availability require confirmation. Local artwork files are not attached.`
    : "";

  return (
    <PublicPage
      eyebrow="Free campaign planning tool"
      title={
        national
          ? "Plan a campaign in " + geography
          : city.status === "ACTIVE_PILOT"
            ? "Build a clearer " + city.name + " DOOH campaign brief."
            : `Prepare an expansion enquiry for ${city.name}.`
      }
      description="Organize your campaign objective, preferred areas, budget, creative and reporting questions in a brief you can copy and share. It helps prepare a request; it does not reserve inventory."
      size="compact"
      primaryAction={{
        href: "#brief-builder",
        label: "Start your campaign brief",
      }}
      secondaryAction={{
        href: "/advertise",
        label: "Explore campaign planning",
      }}
    >
      <div id="brief-builder" className="scroll-mt-24">
        {!national && hasScenario && (
          <CampaignBrief
            city={city}
            area={area}
            inputs={{
              screens: Number(text("screens") || 10),
              days: Number(text("days") || 14),
              budget: Number(text("budget") || 5000),
            }}
          />
        )}
        {national ? (
          <CampaignBriefBuilder
            initialValues={{
              areas: geography,
              delivery: notes,
              budget: /^\d{1,8}$/.test(text("budget")) ? text("budget") : "",
            }}
          />
        ) : (
          city.status === "ACTIVE_PILOT" && (
            <CampaignBriefBuilder
              initialValues={{
                areas: area?.name ?? "",
                budget: text("budget"),
                delivery: studioNotes,
              }}
            />
          )
        )}
      </div>
      <PublicSection title="Use the brief to request a proposal">
        <p>
          A completed brief helps a media partner assess your request. OORO
          confirms campaign approval, eligible screens, delivery authorization
          and commercial terms before delivery. Preferred areas do not guarantee
          a particular vehicle, route or delivery volume.
        </p>
        <p className="mt-5">
          Need help deciding what to include? Read the{" "}
          <Link
            className="underline decoration-[#829d00] underline-offset-4"
            href="/guides/dooh-campaign-brief-bengaluru"
          >
            DOOH campaign brief guide
          </Link>
          , review{" "}
          <Link
            className="underline decoration-[#829d00] underline-offset-4"
            href="/methodology"
          >
            OORO&apos;s campaign planning methodology
          </Link>
          , or{" "}
          <Link
            className="underline decoration-[#829d00] underline-offset-4"
            href="/advertise"
          >
            request campaign planning
          </Link>
          .
        </p>
      </PublicSection>
      <ContentFaq
        title="Campaign brief builder questions"
        items={[
          {
            question: "Is this tool free and does it send my information?",
            answer:
              "Yes, it is free. The brief is generated in your browser and is not submitted to OORO or stored by this tool.",
          },
          {
            question:
              "Does the brief builder check screen availability or campaign pricing?",
            answer:
              "No. It organizes your request but does not check live inventory, calculate reach, quote prices or book a campaign. OORO confirms availability and terms separately.",
          },
          {
            question:
              "What if I do not know the technical creative specifications?",
            answer:
              "Leave that field open and ask the media provider for current specifications before producing final artwork.",
          },
        ]}
      />
    </PublicPage>
  );
}
