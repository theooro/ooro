export interface Comparison {
  slug: string;
  cluster: "vs-hoardings" | "vs-bus-shelter" | "vs-online";
  other: string;
  answer: string;
  sections: readonly { heading: string; body: string }[];
  faqs: readonly { question: string; answer: string }[];
}
export const comparisons: readonly Comparison[] = [
  {
    slug: "mobility-dooh-vs-hoardings", cluster: "vs-hoardings", other: "static hoardings and billboards",
    answer: "A hoarding sells one fixed site, usually by the month, to everyone passing it. OORO's mobility DOOH sells screen time inside autos and cabs, by vehicle and day, to the people riding. Choose a hoarding when the address matters; choose passenger screens when you want close viewing, quick creative changes and playback records.",
    sections: [
      { heading: "When a hoarding is the better choice", body: "Pick a hoarding when the campaign is about one landmark, a junction you want to own, or large-format impact near your premises. It keeps the same position day and night, can be seen from a distance, and needs no vehicle to be in the right place at the right time." },
      { heading: "When passenger screens fit", body: "Pick passenger screens when the message needs a few seconds of close reading, a QR code, or a change of offer mid-campaign. A rider is seated with the screen in view. The trade-off is that vehicles move where trips take them, so location is a preference rather than a booked address." },
    ],
    faqs: [
      { question: "Is a passenger screen cheaper than a hoarding?", answer: "The entry commitment can be smaller, but cost per person reached depends on the site and the assumptions used. Enter your own hoarding quote into the media cost calculator before deciding." },
      { question: "Can I use both?", answer: "Yes. A hoarding can carry the landmark message while passenger screens repeat the offer and give a scannable next step. Measure them separately so one does not take credit for the other." },
    ],
  },
  {
    slug: "mobility-dooh-vs-bus-shelter-ads", cluster: "vs-bus-shelter", other: "bus shelter advertising",
    answer: "Bus shelter advertising reaches people waiting at, or passing, one exact stop. OORO's mobility DOOH reaches riders inside autos and cabs wherever their trips go. Shelters give precise location control; passenger screens give a seated, close view and device playback records. Neither unit is interchangeable, so compare quotes on the same time period.",
    sections: [
      { heading: "When a shelter is the better choice", body: "A shelter suits a business beside a particular stop, a route-specific offer, or wayfinding to a nearby store. You know the street, the direction of traffic and roughly who waits there at different hours. Municipal concessions decide which shelters are available and who may sell them." },
      { heading: "When passenger screens fit", body: "Passenger screens suit offers that should follow riders across a catchment instead of waiting at one stop. Creative can be updated without printing or remounting. You give up certainty about which streets the vehicle uses, and availability depends on eligible participating vehicles." },
    ],
    faqs: [{ question: "Which gives more location control?", answer: "A bus shelter. It is fixed. An area preference for in-vehicle screens shapes planning but does not hold a vehicle in that area." }],
  },
  {
    slug: "mobility-dooh-vs-meta-google-ads", cluster: "vs-online", other: "Meta and Google ads",
    answer: "Meta and Google ads are bought by auction, targeted to online signals, and report clicks and conversions on the platform or your site. OORO's passenger screens reach people physically travelling and report device playback plus any QR scans. Online ads are stronger for attribution; passenger screens add local, offline presence.",
    sections: [
      { heading: "What online ads do better", body: "Online platforms can target by search intent or interest, start with very small daily budgets, stop instantly and connect a click to a purchase with consented tracking. If your main question is which creative produced a sale this week, start there." },
      { heading: "What a passenger screen adds", body: "A screen in a vehicle reaches riders who are not searching for you, in the area where your business operates, without competing inside a feed. It cannot retarget them. Use a QR code, a distinct offer code or a landing page to see some of the response." },
    ],
    faqs: [{ question: "Can DOOH be attributed like online ads?", answer: "Not in the same way. Playback records and QR scans show delivery and some engagement. They do not identify a viewer or prove that the screen caused a purchase." }],
  },
];
