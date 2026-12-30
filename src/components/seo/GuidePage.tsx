import { CoverageExplorer } from "./CoverageExplorer";
import { admin } from "../../data/seo/admin-hierarchy";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PublicPage } from "@/components/marketing/public-page";
import { content, guideFor, type Guide } from "../../lib/seo/onpage-engine";
import { regionalGraph, serializeJsonLd } from "../../lib/seo/schema-factory";
import { DirectAnswerBox } from "./DirectAnswerBox";
import { GeoLinkMesh } from "./GeoLinkMesh";
import { Reach } from "./Reach";
import "./guide.css";

const comparison = [
  [
    "Attention and dwell",
    "During a ride, viewing optional",
    "Passing traffic",
    "Time spent waiting",
    "While browsing or searching",
  ],
  [
    "Flexibility",
    "Eligible vehicles and dates",
    "Booked site and term",
    "Booked stop and term",
    "Platform targeting and auctions",
  ],
  [
    "Creative swaps",
    "Approved digital updates",
    "Replace printed material",
    "Replace poster or update digital unit",
    "Upload and review",
  ],
  [
    "Verification",
    "Supported device playback logs",
    "Installation evidence",
    "Site checks or digital logs",
    "Platform impressions and clicks",
  ],
  [
    "Entry budget",
    "Inventory quote",
    "Site rent plus production",
    "Panel and production quote",
    "Daily or campaign settings",
  ],
  [
    "Print and flex waste",
    "No printed creative",
    "Material per change",
    "Depends on panel type",
    "No printed creative",
  ],
];
function Focus({ guide: g }: { guide: Guide }) {
  const { state: s, market: m, area: a, format: f, kind } = g;
  if (f)
    return (
      <>
        <p>{f.context}</p>
        <ul>
          {f.checklist.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </>
    );
  if (a)
    return (
      <>
        <p>{a.commuterProfile}</p>
        <p>{a.planningAdvice}</p>
        <h3>Places to include in the brief</h3>
        <p>{a.keyLandmarks.join(" · ")}</p>
        <p>{a.recommendedUseCases.join(" · ")}</p>
      </>
    );
  if (m)
    return (
      <>
        {m.legacy && <p>{m.legacy.context}</p>}
        <h3>{m.corridor}</h3>
        <p>
          For {m.profile}, consider a campaign for {m.vertical}. Name the
          destination in {m.district} district and the dates you want OORO to
          review.
        </p>
        <h3>Campaign example for {m.name}</h3>
        <p>{m.planningExample}</p>
        {m.legacy && (
          <Link prefetch={false} href={m.legacy.source.url}>
            {m.legacy.source.label} ↗
          </Link>
        )}
      </>
    );
  if (s)
    return (
      <>
        {kind === "commute" ? (
          <p>
            Compare recurring trips across {s.stateName}. Run the same offer in
            two time windows, keep the screen-days equal and compare responses
            per successful playback. Record school holidays and special events
            separately.
          </p>
        ) : (
          <p>
            Choose a district before setting dates. {s.capital} is the capital
            reference. The following corridors are examples for planning,
            subject to local fleet checks.
          </p>
        )}
        <div className="geo-grid">
          {s.markets.map((x) => (
            <div key={x.slug}>
              <h3>
                <Link prefetch={false} href={x.path}>
                  {x.name}
                </Link>{" "}
                · {x.district} district
              </h3>
              {kind === "commute" ? (
                <p>
                  For {x.profile}, test {x.vertical} with a time-limited offer.
                  {x.planningExample}
                </p>
              ) : (
                <p>
                  {x.corridor}. Consider {x.vertical} for {x.profile}.
                </p>
              )}
            </div>
          ))}
        </div>
      </>
    );
  return kind === "mobility" ? (
    <>
      <h3>Choose the vehicle before the creative</h3>
      <p>
        In an auto, check the screen from the rear bench under changing
        daylight. In a cab, test the line of sight from both sides. Keep the
        message readable without audio and use a short destination alongside any
        QR code.
      </p>
      <Link prefetch={false} href="/studio">
        Preview a vehicle in Creative Studio ↗
      </Link>
    </>
  ) : (
    <>
      <h3>Plan a repeated journey</h3>
      <p>
        Choose a destination and a reason to act. For a weekday lunch offer,
        compare morning discovery with midday redemption. Keep the offer and
        dates consistent across areas and measure repeat scans separately from
        completed orders.
      </p>
      <Link prefetch={false} href="/ads-in/karnataka/bengaluru">
        Explore Bengaluru campaigns ↗
      </Link>
    </>
  );
}
export function resolve(path: string) {
  return guideFor(path) ?? notFound();
}
export function GuidePage({ path }: { path: string }) {
  const g = resolve(path),
    c = content(g);
  return (
    <PublicPage
      staticGuide
      editorial
      title={c.headline}
      description={<DirectAnswerBox answer={c.answer} />}
      eyebrow={g.state?.stateName ?? "India / Transit media"}
      primaryAction={{
        href: c.brief,
        label:
          g.state?.status === "WAITLIST" || g.market?.status === "WAITLIST"
            ? "Request coverage in " + c.place
            : "Launch campaign in " + c.place,
      }}
      secondaryAction={{ href: "#estimate", label: "Estimate reach & budget" }}
    >
      <div className="container-ooro geo-guide">
        <p role="note" className="geo-status">
          {c.availability}
        </p>
        <section>
          <h2>
            {g.format
              ? "Creative checklist"
              : g.kind === "commute"
                ? "Journey planning"
                : g.kind === "mobility"
                  ? "In-vehicle advertising"
                  : "Coverage corridors"}{" "}
            in {c.place}
          </h2>
          <Focus guide={g} />
        </section>
        <CoverageExplorer unit={admin.byPath.get(path)} />
        <Reach place={c.place} brief={c.brief} />
        <section>
          <h2>Pricing and proof of play</h2>
          <div className="geo-grid">
            <div>
              <h3>What determines rates?</h3>
              <p>
                Request an itemised quote for dates, eligible vehicles, creative
                changes and reporting. Agree on how missed plays are handled
                before approval.
              </p>
            </div>
            <div>
              <h3>Passenger screen setup</h3>
              <p>
                OORO uses landscape displays inside vehicles facing passengers.
                Confirm resolution, file limits and placement for the assigned
                hardware before export.
              </p>
            </div>
            <div>
              <h3>DeviceOS and reporting</h3>
              <p>
                Cloud campaign management connects approved media to DeviceOS.
                Supported records include the screen, creative, timestamp and
                playback result. Compare scans separately.
              </p>
              <Link prefetch={false} href="/methodology">
                Measurement methodology ↗
              </Link>
            </div>
          </div>
          <Link prefetch={false} className="geo-action" href="/founders">
            Meet the OORO founders ↗
          </Link>
        </section>
        <section>
          <h2>Mobility DOOH vs hoardings and digital ads</h2>
          <div
            tabIndex={0}
            role="region"
            aria-label="Advertising format comparison"
            className="geo-table"
          >
            <table>
              <thead>
                <tr>
                  {[
                    "Planning factor",
                    "OORO mobility DOOH",
                    "Static hoardings",
                    "Bus shelter ads",
                    "Meta and Google ads",
                  ].map((x) => (
                    <th key={x} scope="col">
                      {x}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {comparison.map(([label, ...cells]) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    {cells.map((cell) => (
                      <td key={cell}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section>
          <h2>Questions about {c.place}</h2>
          {c.faqs.map((x) => (
            <details key={x.question}>
              <summary>{x.question}</summary>
              <p>{x.answer}</p>
            </details>
          ))}
        </section>
        <section>
          <h2>Explore campaign options</h2>
          <GeoLinkMesh guide={g} crumbs={c.crumbs} />
        </section>
        <div className="geo-sticky">
          <Link prefetch={false} href={c.brief}>
            Build a brief ↗
          </Link>
          <Link prefetch={false} href="#estimate">
            Estimate budget
          </Link>
        </div>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: serializeJsonLd(regionalGraph(g, c)),
          }}
        />
      </div>
    </PublicPage>
  );
}
