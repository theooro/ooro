import type { Metadata } from "next";
import { ServiceLanding } from "@/components/seo/ServiceLanding";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata(
  "cab-advertising-bengaluru",
  "Upcoming Cab Screen Advertising in Bengaluru",
  "Cab screen advertising from OORO is upcoming and not yet operating in Bengaluru. Auto-rickshaw screens are the format you can request today."
);

export default function CabAdvertisingPage() {
  return <ServiceLanding
    eyebrow="Bengaluru / Cab advertising"
    title="Cab screen advertising is upcoming."
    intro="Cab advertising can mean in-app placements, exterior branding or a screen inside the vehicle. OORO’s cab screens are upcoming and not yet operating. Today you can request auto-rickshaw screens in Bengaluru."
    sections={[
      {
        title: "Know which cab advertising format a proposal includes",
        body: "A rider app promotion, a printed vehicle wrap and an interior digital display are different placements. Before comparing offers, confirm where the message appears, who sees it, how long it runs and who operates the media. OORO does not sell ride-hailing app ads or exterior cab wraps.\n\nOORO’s operating format is the digital screen inside eligible auto-rickshaws in Bengaluru. No cab screens are confirmed and no cab launch date has been announced.",
      },
      {
        title: "Plan around the customer context",
        body: "Describe the customer, the message and the action you want them to take. A short in-vehicle message may suit a simple brand idea, launch or offer better than a detailed explanation. Send the reader to a mobile-friendly page when the offer needs more information.\n\nPreferred areas and dates help OORO assess cab interest. They are planning inputs, not a guarantee of a particular cab, route, passenger profile or screen availability.",
      },
      {
        title: "What you can book today",
        body: "Cab screens cannot be booked. For an auto-rickshaw campaign, prepare the objective, preferred Bengaluru areas, budget and draft creative, and ask OORO to confirm eligible inventory and terms in writing before you commit.\n\nSee [how OORO plans campaigns](/how-it-works), review [DOOH advertising in Bengaluru](/digital-advertising-bengaluru), or [start an auto-rickshaw campaign request](/advertise).",
      },
      {
        title: "Understand what the report can establish",
        body: "Once cab screens operate, and where supported, Proof-of-Play records could show device-reported playback for approved creative. A playback record is not a count of unique cab passengers, proof that someone noticed the message, or a guarantee of visits and sales. Ask which data fields and exceptions apply to the specific campaign.\n\nRead [OORO’s measurement methodology](/methodology) and the guide to [Proof-of-Play in DOOH](/guides/proof-of-play-dooh) before comparing a screen report with other media metrics.",
      },
      {
        title: "Compare cab-screen proposals fairly",
        body: "Compare total cost for the same dates and scope. Check production or tax exclusions, cancellation terms, the screens included, how availability is confirmed and what evidence is delivered. Do not compare a projected audience opportunity from one plan with a device playback record from another as though they measure the same thing.\n\nFor broader local planning, see [advertising in Bengaluru](/bengaluru), [auto-rickshaw advertising](/auto-rickshaw-advertising-bangalore), and [the OOH versus DOOH guide](/guides/digital-vs-outdoor-advertising).",
      },
    ]}
    faqs={[
      { question: "Does OORO sell ads inside cab-hailing apps?", answer: "No. OORO does not sell in-app advertising or ride-hailing search placements. Its own cab screens are upcoming." },
      { question: "Can I book cab screens in Bengaluru today?", answer: "No. Cab screens are upcoming and not yet operating. You can register interest, or request auto-rickshaw screens." },
      { question: "Does cab-screen advertising guarantee bookings or sales?", answer: "No. Playback records, where supported, do not prove passenger attention, visits or sales." },
    ]}
  />;
}
