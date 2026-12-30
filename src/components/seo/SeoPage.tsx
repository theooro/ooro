import Link from "next/link";
import { PublicPage } from "@/components/marketing/public-page";
import { DoohEstimator } from "./DoohEstimator";
import { ComparisonTable } from "./ComparisonTable";
import { StickyCta } from "./StickyCta";
import {
  pageGraph,
  serializeJsonLd,
  type Faq,
} from "@/src/lib/seo/schema-factory";
export function SeoPage({
  path,
  title,
  description,
  eyebrow,
  faqs = [],
  children,
  graph,
  crumbs,
  answer,
  estimator,
  comparison = false,
  waitlist = false,
}: {
  answer?: string;
  /** Seeds the budget estimator; omit on pages that carry their own tool. */
  estimator?: React.ComponentProps<typeof DoohEstimator>;
  comparison?: boolean;
  waitlist?: boolean;
  path: string;
  title: string;
  description: string;
  eyebrow: string;
  faqs?: readonly Faq[];
  children: React.ReactNode;
  crumbs?: readonly { path: string; name: string }[];
  graph?: ReturnType<typeof pageGraph>;
}) {
  const data =
    graph ??
    pageGraph({
      path,
      title,
      description,
      crumbs: [{ name: title, path }],
      faqs,
    });
  // Never send a visitor from another market into the Bengaluru brief.
  const interest = estimator?.geoLabel ? "/contact" : `/tools/campaign-brief-builder?city=${estimator?.citySlug ?? "bengaluru"}`;
  const primary = waitlist
    ? { href: interest, label: "Register interest" }
    : { href: "/advertise", label: "Launch campaign" };
  return (
    <PublicPage
      eyebrow={eyebrow}
      title={title}
      description={description}
      answer={answer}
      {...(estimator
        ? { primaryAction: primary, secondaryAction: { href: "#estimate", label: "Estimate budget" } }
        : {})}
    >
      <div className="container-ooro pt-8">
        <nav aria-label="Breadcrumb">
          <ol className="flex flex-wrap gap-x-2 gap-y-3 text-sm">
            {(
              crumbs ?? [
                { name: "Home", path: "/" },
                { name: title, path },
              ]
            ).map((c) => (
              <li key={c.path}>
                {c.path === path ? (
                  <span aria-current="page">{c.name}</span>
                ) : (
                  <>
                    <Link className="underline" href={c.path}>
                      {c.name}
                    </Link>{" "}
                    /
                  </>
                )}
              </li>
            ))}
          </ol>
        </nav>
      </div>
      {children}
      {comparison && <ComparisonTable />}
      {estimator && (
        <div id="estimate" className="container-ooro scroll-mt-24 pb-12">
          <DoohEstimator {...estimator} compact />
        </div>
      )}
      {faqs.length > 0 && (
        <section className="container-ooro py-14">
          <h2 className="text-2xl font-semibold">Questions before you plan</h2>
          <div className="mt-6 max-w-4xl divide-y divide-black/15 border-y border-black/15">
            {faqs.map((faq) => (
              <details className="py-5" key={faq.question}>
                <summary className="min-h-11 cursor-pointer text-base font-semibold focus-visible:outline-2 focus-visible:outline-offset-4">
                  {faq.question}
                </summary>
                <p className="mt-3 text-base leading-7 text-neutral-700">
                  {faq.answer}
                </p>
              </details>
            ))}
          </div>
        </section>
      )}
      {estimator && <StickyCta {...primary} />}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
      />
    </PublicPage>
  );
}
