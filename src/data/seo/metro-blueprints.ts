import type { AdminUnit, child as makeChild } from "./admin-hierarchy";
import chennaiAreas from "./chennai-ward-areas.json";
import wards from "./bengaluru-wards.json";
import { slugify } from "./india-geo-registry";

const gba = "https://data.opencity.in/dataset/gba-wards-delimitation-2025";
const gcc =
  "https://chennaicorporation.gov.in/gcc/pdf/CDMP%20DIRECTORY%202026.pdf";
// Numbering restarts in each corporation. Areas are approximate, never apportioned to wards.
const corporations: [keyof typeof wards, number, string, string][] = [
  [
    "West",
    161,
    "Malleshwaram to Rajajinagar",
    "Compare a Sampige Road retail pickup with a Rajajinagar showroom visit. Ask shoppers which branch they intend to collect from before setting the offer radius.",
  ],
  [
    "North",
    158,
    "Hebbal to Yelahanka",
    "Separate airport connections from residential travel along Bellary Road. A pickup service can compare advance reservations with immediate requests at Hebbal.",
  ],
  [
    "South",
    147,
    "Madiwala to HSR Layout",
    "Intercity boarding near Madiwala and errands around HSR Layout call for different times. Compare a timed takeaway code with weekend table reservations.",
  ],
  [
    "Central",
    78,
    "MG Road to Indiranagar",
    "Metro connections along the central shopping streets may end on foot. Give visitors the nearest entrance and compare show visits with weekday store pickups.",
  ],
  [
    "East",
    168,
    "Marathahalli to Whitefield",
    "Office trips towards Whitefield and return journeys through Marathahalli can use different pickup windows. Compare completed lunch orders by collection point.",
  ],
];
// Zone number, name, inclusive final division, planning corridor and individual planning guidance.
// GCC 2026 zonal boundary table, including divisions 22 and 168–182.
const zones: [string, number, string, string][] = [
  [
    "Thiruvotriyur",
    14,
    "Wimco Nagar to Tiruvottiyur station",
    "For a rail feeder offer, distinguish the metro terminus from the suburban station. Put the exact pickup side on a pedestrian map.",
  ],
  [
    "Manali",
    22,
    "Manali New Town to Mathur",
    "An industrial shift change and a household shopping trip have different timing. Ask an employer for gate hours before proposing a meal collection slot.",
  ],
  [
    "Madhavaram",
    33,
    "Madhavaram bus terminus to Retteri",
    "Travellers transferring between buses may need luggage space and a precise boarding point. Compare advance enquiries with same-day pickups.",
  ],
  [
    "Tondiarpet",
    48,
    "New Washermanpet to Tondiarpet",
    "A shop close to the north Chennai metro line can advertise collection after work. Track redeemed orders by exit and collection window.",
  ],
  [
    "Royapuram",
    63,
    "Broadway to Royapuram station",
    "Separate wholesale buying trips near Broadway from rail transfers. For a trader campaign, qualify enquiries by consignment size and pickup window.",
  ],
  [
    "Thiru-Vi-Ka Nagar",
    78,
    "Perambur to Pattalam",
    "A neighbourhood service can distinguish station arrivals from home visits around Pattalam. Ask for a service street before displaying a booking slot.",
  ],
  [
    "Ambattur",
    93,
    "Ambattur Industrial Estate to Padi",
    "For suppliers serving the estate, give delivery gate instructions and a cutoff time. Measure completed trade orders separately from catalogue opens.",
  ],
  [
    "Anna Nagar",
    108,
    "Thirumangalam to Anna Nagar Tower",
    "For a store preview along Second Avenue, use the tower or metro exit as a walking reference. Reconcile timed appointments with showroom arrivals.",
  ],
  [
    "Teynampet",
    126,
    "Nungambakkam to Teynampet",
    "Test lunch reservations near office destinations separately from evening appointments along Anna Salai. Confirm the branch on the booking page.",
  ],
  [
    "Kodambakkam",
    142,
    "T. Nagar to Kodambakkam station",
    "For shopping around Pondy Bazaar, specify a collection counter and language choice. Compare reservations against purchases completed at the store.",
  ],
  [
    "Valasaravakkam",
    155,
    "Porur to Valasaravakkam",
    "A furniture retailer on Arcot Road could offer a showroom slot before asking for a home address. Compare visits with requests for delivery estimates.",
  ],
  [
    "Alandur",
    167,
    "Alandur Metro to Nanganallur",
    "Give riders changing lines an exact meeting point. A transfer provider can separate airport luggage requests from routine neighbourhood pickups.",
  ],
  [
    "Adyar",
    180,
    "Adyar to Velachery",
    "For an evening class near the southern campuses, show the nearest bus stop. Count learners who attend a demonstration separately from timetable downloads.",
  ],
  [
    "Perungudi",
    191,
    "Perungudi to Pallikaranai",
    "Distinguish trips to the technology corridor from residential services towards Pallikaranai. Collect the requested service window before quoting a visit.",
  ],
  [
    "Sozhanganallur",
    200,
    "Sholinganallur to Semmenchery",
    "For an OMR shuttle, show a landmark near the office gate and a return time. Compare recurring seat requests with single-trip registrations.",
  ],
];
export function seedMetros(
  items: AdminUnit[],
  market: AdminUnit,
  district: AdminUnit,
  other: (name: string) => AdminUnit,
  child: typeof makeChild,
) {
  const parents = new Map<string, AdminUnit>();
  const metro = market.metro!;
  const add = (u: AdminUnit) => {
    items.push(u);
    return u;
  };
  function link(parent: AdminUnit, ...keys: string[]) {
    for (const key of keys) parents.set(key, parent);
  }
  function cluster(d: AdminUnit, name: string, route: string, profile: string) {
    return add(
      child(d, "ZONE", metro + "-" + slugify(name), name, {
        metro,
        planningGroup: true,
        majorCorridors: [route],
        keyLandmarks: route.split(" to "),
        commuterProfile: profile,
      }),
    );
  }
  if (metro === "bengaluru") {
    Object.assign(market, { areaSqKm: 712, wardCount: 369 });
    for (const [direction, areaSqKm, route, profile] of corporations) {
      const slug = "bengaluru-" + direction.toLowerCase();
      const corp = add(
        child(
          district,
          "MUNICIPAL_CORPORATION",
          slug,
          "Bengaluru " + direction,
          {
            metro,
            areaSqKm,
            wardCount: wards[direction].length,
            source: gba,
            commuterProfile: profile,
            majorCorridors: [route],
            keyLandmarks: route.split(" to "),
            path: market.path + "/" + slug,
          },
        ),
      );
      wards[direction].forEach(({ name, kannada, area }, i) =>
        add(
          child(corp, "WARD", slug + "-" + (i + 1), name, {
            wardNumber: i + 1,
            aliases: [kannada],
            areaSqKm: area,
            source:
              "https://github.com/urbanmorph/notf/blob/main/website/public/assets/data/boundaries/bengaluru-wards.geojson",
          }),
        ),
      );
      if (direction === "South")
        link(
          corp,
          "koramangala",
          "btm-layout",
          "madiwala",
          "hsr-layout",
          "jayanagar",
          "jp-nagar",
        );
      if (direction === "North") link(corp, "hebbal", "yelahanka");
      if (direction === "West") link(corp, "malleshwaram");
      if (direction === "Central") link(corp, "indiranagar", "mg-road");
      if (direction === "East")
        link(corp, "marathahalli", "whitefield", "bellandur");
    }
    // The whole of Electronic City and Sarjapur Road cannot be assigned to one GBA corporation.
    link(district, "electronic-city", "sarjapur-road");
  }
  if (metro === "chennai") {
    const corp = add(
      child(
        district,
        "MUNICIPAL_CORPORATION",
        "greater-chennai",
        "Greater Chennai Corporation",
        {
          metro,
          wardCount: 200,
          source: gcc,
          commuterProfile:
            "Separate northern industrial connections, central shopping trips and southern technology commutes. Request inventory by zone before combining delivery plans.",
          keyLandmarks: ["Broadway", "Perungudi"],
          majorCorridors: ["Broadway to Perungudi"],
        },
      ),
    );
    const regions = ["North Chennai", "Central Chennai", "South Chennai"].map(
      (name) =>
        add(
          child(corp, "ZONE", slugify(name), name, {
            planningGroup: true,
            source: gcc,
          }),
        ),
    );
    let first = 1;
    const mapping: Record<number, string[]> = {
      5: ["egmore"],
      8: ["anna-nagar"],
      9: ["nungambakkam"],
      10: ["t-nagar"],
      11: ["porur"],
      13: ["adyar", "guindy", "velachery"],
    };
    zones.forEach(([name, end, route, profile], i) => {
      const n = i + 1;
      const zone = add(
        child(
          regions[i < 5 ? 0 : i < 10 ? 1 : 2],
          "ZONE",
          "chennai-zone-" + n,
          name,
          {
            wardCount: end - first + 1,
            areaSqKm: Number(
              chennaiAreas
                .slice(first - 1, end)
                .reduce((sum, n) => sum + n, 0)
                .toFixed(2),
            ),
            source: gcc,
            aliases: ["Zone " + n, ...(n === 15 ? ["Sholinganallur"] : [])],
            majorCorridors: [route],
            keyLandmarks: route.split(" to "),
            commuterProfile: profile,
            path: market.path + "/zone-" + n + "-" + slugify(name),
          },
        ),
      );
      link(zone, ...(mapping[n] ?? []));
      for (; first <= end; first++)
        add(
          child(zone, "WARD", "chennai-ward-" + first, "Ward " + first, {
            wardNumber: first,
            source: gcc,
            areaSqKm: chennaiAreas[first - 1],
          }),
        );
    });
    link(other("Chengalpattu"), "tambaram");
    link(district, "omr-it-corridor");
  }
  if (metro === "hyderabad") {
    const rr = other("Rangareddy"),
      medchal = other("Medchal Malkajgiri");
    const west = add(
      child(rr, "CORRIDOR", "western-it-corridor", "Western IT Corridor", {
        metro,
        planningGroup: true,
        commuterProfile:
          "For a workspace campaign compare desk trials in Madhapur with team bookings around Gachibowli. Ask for a specific office entrance, day and time window.",
        majorCorridors: ["HITEC City to Gachibowli"],
        keyLandmarks: ["Cyber Towers", "Durgam Cheruvu"],
        path: market.path + "/western-it-corridor",
      }),
    );
    link(west, "hitech-city", "gachibowli", "madhapur", "kondapur");
    const hills = cluster(
      district,
      "Jubilee Hills and Banjara Hills",
      "Jubilee Hills to Banjara Hills",
      "Use separate destinations for retail visits and appointments. A store near Road No. 36 should include the correct entrance and available collection hours.",
    );
    link(hills, "jubilee-hills", "banjara-hills");
    west.nearbySlugs.push(hills.slug);
    link(medchal, "uppal", "kukatpally");
    link(rr, "lb-nagar", "miyapur");
    add(
      child(rr, "LOCALITY", "hyderabad-shamshabad", "Shamshabad", {
        metro,
        path: market.path + "/shamshabad",
        commuterProfile:
          "An airport transfer operator can test advance bookings against requests for an immediate pickup. Show the pickup bay and luggage allowance before asking the rider for a departure time.",
        majorCorridors: ["Shamshabad to the airport"],
        keyLandmarks: [
          "Shamshabad bus stand",
          "Rajiv Gandhi International Airport",
        ],
      }),
    );
  }
  if (metro === "mumbai") {
    const island = other("Mumbai City");
    island.aliases.push("Island City");
    Object.assign(island, {
      keyLandmarks: ["Gateway of India", "Dadar station"],
      majorCorridors: ["Colaba to Dadar"],
      commuterProfile:
        "Southbound office journeys around Fort and ferry visitors near the Gateway of India have different schedules. Compare weekday lunch pickups with weekend tour reservations before expanding to Dadar.",
    });
    const groups: [AdminUnit, string, string, string, string[]][] = [
      [
        island,
        "South Mumbai",
        "Colaba to Fort",
        "Compare heritage walks starting near the waterfront with office lunch visits in Fort. For a longer trip north, ask customers to select Dadar or Worli explicitly.",
        ["Colaba", "Fort", "Dadar", "Worli", "lower-parel"],
      ],
      [
        district,
        "Western Suburbs",
        "Bandra to Borivali",
        "A retailer can compare appointments near Bandra station with weekend pickups in Borivali. Include the east or west side for an Andheri interchange.",
        ["bandra", "Juhu", "andheri", "Borivali", "bandra-kurla-complex"],
      ],
      [
        district,
        "Eastern Suburbs",
        "Powai to Ghatkopar",
        "For an office shuttle, distinguish passengers heading to Powai campuses from those transferring at Ghatkopar. Compare requests by return departure.",
        ["powai", "Ghatkopar"],
      ],
      [
        district,
        "Harbour and Central Suburbs",
        "Chembur to Mankhurd",
        "For Harbour line connections, name the station exit and the onward destination. Compare home delivery requests near Govandi against collections in Chembur.",
        ["Chembur", "Govandi", "Mankhurd", "Trombay"],
      ],
    ];
    for (const [d, name, route, profile, places] of groups) {
      const area = cluster(d, name, route, profile);
      for (const place of places)
        if (place === place.toLowerCase()) link(area, place);
        else
          add(
            child(area, "LOCALITY", "mumbai-" + slugify(place), place, {
              path: market.path + "/" + slugify(place),
            }),
          );
    }
  }
  return parents;
}
