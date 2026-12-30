import { getCity, getLocalities } from "./locations-registry";
export type Status = "ACTIVE_FLEET" | "ONBOARDING" | "WAITLIST";
type District = [
  city: string,
  district: string,
  corridor: string,
  profile: string,
  vertical: string,
  planningExample: string,
];
type Region = [
  code: string,
  state: string,
  capital: string,
  nearby: string[],
  districts: District[],
];
// Editorial examples for briefs, never measured traffic or a guarantee of route coverage.
const regions: Region[] = [
  [
    "AP",
    "Andhra Pradesh",
    "Amaravati",
    ["TS", "TN", "OD"],
    [
      [
        "Visakhapatnam",
        "Visakhapatnam",
        "Rushikonda to MVP Colony",
        "coastal campus trips",
        "student dining",
        "For a student meal plan, show the pickup window and the walking distance from a campus entrance. Compare prepaid meal purchases with menu opens.",
      ],
      [
        "Vijayawada",
        "NTR",
        "Benz Circle to PNBS",
        "bus connections",
        "travel booking",
        "A bus operator could show the bay number beside its departure time. Count confirmed bookings separately from timetable checks.",
      ],
    ],
  ],
  [
    "AR",
    "Arunachal Pradesh",
    "Itanagar",
    ["AS", "NL"],
    [
      [
        "Itanagar",
        "Itanagar Capital Complex",
        "Ganga Market to Naharlagun",
        "hill town shopping",
        "retail delivery",
        "Ask a retailer to draw the delivery boundary first. Offer separate collection times for Ganga Market and orders headed towards Naharlagun.",
      ],
      [
        "Pasighat",
        "East Siang",
        "Main Market to the airport",
        "regional arrivals",
        "guest houses",
        "A guest house can pair an arrival transfer with a room enquiry. Track how often visitors request a pickup before choosing a room.",
      ],
    ],
  ],
  [
    "AS",
    "Assam",
    "Dispur",
    ["ML", "AR", "WB"],
    [
      [
        "Guwahati",
        "Kamrup Metropolitan",
        "Paltan Bazaar to Ganeshguri",
        "rail and office transfers",
        "work lunches",
        "Test advance lunch orders with a cutoff before the midday rush. Keep orders near Paltan Bazaar separate from Ganeshguri office deliveries.",
      ],
      [
        "Dibrugarh",
        "Dibrugarh",
        "Chowkidinghee to Assam Medical College",
        "hospital visits",
        "visitor accommodation",
        "A short-stay listing should lead with distance, check-in flexibility and a phone number. Avoid collecting medical details in a lodging enquiry.",
      ],
    ],
  ],
  [
    "BR",
    "Bihar",
    "Patna",
    ["UP", "JH", "WB"],
    [
      [
        "Patna",
        "Patna",
        "Gandhi Maidan to Patna Junction",
        "central rail transfers",
        "budget stays",
        "Compare a same-day room offer near the junction with advance reservations around Gandhi Maidan. Use the selected check-in date to identify which need the ad met.",
      ],
      [
        "Gaya",
        "Gaya",
        "Gaya Junction to Bodh Gaya",
        "pilgrim connections",
        "guided tours",
        "A tour provider can offer a station pickup or a meeting point in Bodh Gaya. Compare paid reservations by start point.",
      ],
    ],
  ],
  [
    "CG",
    "Chhattisgarh",
    "Raipur",
    ["MP", "OD", "MH"],
    [
      [
        "Raipur",
        "Raipur",
        "Telibandha to Pandri",
        "city shopping",
        "home furnishings",
        "A furniture store could show one room setting and invite a showroom appointment. Separate design consultations from requests for a delivery quote.",
      ],
      [
        "Bhilai",
        "Durg",
        "Power House to Civic Centre",
        "industrial shift travel",
        "training programmes",
        "For a technical course, show a sample evening timetable. Measure applications for shift-compatible batches instead of combining all brochure downloads.",
      ],
    ],
  ],
  [
    "GA",
    "Goa",
    "Panaji",
    ["KA", "MH"],
    [
      [
        "Panaji",
        "North Goa",
        "Patto to Miramar",
        "waterfront leisure",
        "caf\u00e9s",
        "Pair the caf\u00e9 offer with an expiry time and a map to the entrance. Compare weekday takeaway orders with weekend seated bookings.",
      ],
      [
        "Margao",
        "South Goa",
        "Madgaon station to Colva",
        "beach transfers",
        "local stays",
        "A coastal property could let guests select station collection before asking for room dates. Split transfer enquiries from confirmed stays.",
      ],
    ],
  ],
  [
    "GJ",
    "Gujarat",
    "Gandhinagar",
    ["RJ", "MH", "MP"],
    [
      [
        "Ahmedabad",
        "Ahmedabad",
        "Navrangpura to SG Highway",
        "university and office trips",
        "professional courses",
        "Give prospective learners a choice of a weekend workshop or a weekday class. Track attendance at each sample session.",
      ],
      [
        "Surat",
        "Surat",
        "Ring Road to Varachha",
        "textile trading",
        "business logistics",
        "A delivery provider can quote by parcel weight and pickup market. Ask for the destination PIN code before promising a dispatch time.",
      ],
    ],
  ],
  [
    "HR",
    "Haryana",
    "Chandigarh",
    ["DL", "PB", "RJ"],
    [
      [
        "Gurugram",
        "Gurugram",
        "Cyber City to Golf Course Road",
        "office shuttle connections",
        "coworking",
        "Invite riders to reserve a trial desk at a specific building. Compare day passes redeemed with longer office enquiries.",
      ],
      [
        "Faridabad",
        "Faridabad",
        "Badarpur to Bata Chowk",
        "industrial metro commutes",
        "skill centres",
        "Show a practical workshop and the nearest metro exit. Count participants who attend the demonstration separately from course enquiries.",
      ],
    ],
  ],
  [
    "HP",
    "Himachal Pradesh",
    "Shimla",
    ["PB", "UK"],
    [
      [
        "Shimla",
        "Shimla",
        "ISBT to Victory Tunnel",
        "hill bus arrivals",
        "hotel transfers",
        "Hotel guests may arrive by different buses. Let them select an arrival stop and luggage requirement before requesting a transfer.",
      ],
      [
        "Dharamshala",
        "Kangra",
        "Kotwali Bazaar to McLeod Ganj",
        "uphill visitor trips",
        "walking tours",
        "A walking tour should state its starting point, gradient and duration. Compare advance reservations with same-day availability checks.",
      ],
    ],
  ],
  [
    "JH",
    "Jharkhand",
    "Ranchi",
    ["BR", "WB", "OD"],
    [
      [
        "Ranchi",
        "Ranchi",
        "Albert Ekka Chowk to Doranda",
        "civic appointments",
        "document services",
        "For a document service, lead with opening hours and a checklist. Count booked appointments without requesting identity documents from the ad.",
      ],
      [
        "Jamshedpur",
        "East Singhbhum",
        "Sakchi to Bistupur",
        "factory and market journeys",
        "employee meals",
        "A meal provider can ask teams for headcount and shift end time. Compare repeat group orders with individual trial orders.",
      ],
    ],
  ],
  [
    "KA",
    "Karnataka",
    "Bengaluru",
    ["TN", "AP", "KL", "MH"],
    [
      [
        "Bengaluru",
        "Bengaluru Urban",
        "Silk Board to Bellandur",
        "Outer Ring Road office travel",
        "weekday lunch subscriptions",
        "An office lunch service could compare a Bellandur pickup point with delivery near Silk Board. Use one menu and separate redemption links so a change in the offer does not distort the comparison.",
      ],
      [
        "Mysuru",
        "Mysuru",
        "Palace to Gokulam",
        "heritage and residential trips",
        "local workshops",
        "Invite visitors to a scheduled craft demonstration near the palace or a longer workshop in Gokulam. Measure confirmed seats for each session.",
      ],
    ],
  ],
  [
    "KL",
    "Kerala",
    "Thiruvananthapuram",
    ["KA", "TN"],
    [
      [
        "Kochi",
        "Ernakulam",
        "Vyttila to Kakkanad",
        "interchange to Infopark journeys",
        "employee transport",
        "Show the last pickup for an evening shuttle and the exact boarding point. Ask which shift needs service before quoting a monthly pass.",
      ],
      [
        "Thiruvananthapuram",
        "Thiruvananthapuram",
        "Kazhakkoottam to Technopark",
        "IT park transfers",
        "rental homes",
        "A rental listing can offer viewing slots near a particular campus gate. Ask visitors to choose a move-in month before scheduling a visit.",
      ],
    ],
  ],
  [
    "MP",
    "Madhya Pradesh",
    "Bhopal",
    ["MH", "UP", "RJ"],
    [
      [
        "Indore",
        "Indore",
        "Palasia to Vijay Nagar",
        "commercial high street trips",
        "restaurant openings",
        "Use an opening-week dining code with the branch address on the redemption page. Reconcile redeemed tables against the restaurant register.",
      ],
      [
        "Bhopal",
        "Bhopal",
        "MP Nagar to Rani Kamlapati",
        "station feeder journeys",
        "intercity travel",
        "An intercity operator could display the next departure and the correct station side. Separate completed tickets from fare searches.",
      ],
    ],
  ],
  [
    "MH",
    "Maharashtra",
    "Mumbai",
    ["GJ", "KA", "MP"],
    [
      [
        "Mumbai",
        "Mumbai Suburban",
        "Andheri to BKC",
        "suburban rail to office transfers",
        "business dining",
        "Separate Andheri East and West pickup instructions. A BKC lunch venue can compare table bookings with corporate catering leads without assuming every rider works nearby.",
      ],
      [
        "Pune",
        "Pune",
        "Shivajinagar to Hinjawadi",
        "westbound technology park trips",
        "managed housing",
        "For shared housing, let tenants compare deposit terms and shuttle stops. Measure scheduled visits by preferred move-in date.",
      ],
      [
        "Nagpur",
        "Nagpur",
        "Sitabuldi to MIHAN",
        "metro and airport connections",
        "airport services",
        "A transfer service can display luggage capacity and pickup instructions. Split terminal pickups from onward journeys into MIHAN.",
      ],
    ],
  ],
  [
    "MN",
    "Manipur",
    "Imphal",
    ["NL", "MZ", "AS"],
    [
      [
        "Imphal",
        "Imphal West",
        "Ima Market to Keishampat",
        "bazaar errands",
        "weaving cooperatives",
        "A weaving cooperative could feature one maker and a collection point. Distinguish wholesale catalogue requests from finished garment orders.",
      ],
      [
        "Thoubal",
        "Thoubal",
        "Thoubal Bazaar to Wangjing",
        "valley market travel",
        "agricultural supplies",
        "A supplier could invite stock checks for a named product at a local dealer. Track collection requests before scheduling a demonstration.",
      ],
    ],
  ],
  [
    "ML",
    "Meghalaya",
    "Shillong",
    ["AS"],
    [
      [
        "Shillong",
        "East Khasi Hills",
        "Police Bazaar to Laitumkhrah",
        "college and shopping trips",
        "bookshops",
        "List a small set of course books and offer store collection. Use a reservation code to compare availability checks with actual purchases.",
      ],
      [
        "Tura",
        "West Garo Hills",
        "Tura Bazaar to Chandmari",
        "hillside household errands",
        "grocery delivery",
        "Ask shoppers to select their delivery locality before displaying a grocery basket. Compare first deliveries with repeat orders a week later.",
      ],
    ],
  ],
  [
    "MZ",
    "Mizoram",
    "Aizawl",
    ["AS", "TR", "MN"],
    [
      [
        "Aizawl",
        "Aizawl",
        "Dawrpui to Chanmari",
        "ridge shopping trips",
        "apparel stores",
        "A clothing shop can offer size reservations at a named branch. Check how many reserved garments are tried on or collected.",
      ],
      [
        "Lunglei",
        "Lunglei",
        "Venglai to Lunglei Bazaar",
        "town centre errands",
        "mobile retail",
        "A phone retailer can show service hours and let customers reserve a repair slot. Keep accessory sales separate from repair enquiries.",
      ],
    ],
  ],
  [
    "NL",
    "Nagaland",
    "Kohima",
    ["AS", "MN", "AR"],
    [
      [
        "Kohima",
        "Kohima",
        "Razhu Point to High School Junction",
        "school and civic journeys",
        "stationery",
        "A stationer could offer a prepacked supply list for collection. Measure paid bundles against checklist downloads without collecting pupil details.",
      ],
      [
        "Dimapur",
        "Dimapur",
        "railway station to Hong Kong Market",
        "wholesale shopping",
        "parcel services",
        "Give traders a parcel estimator with pickup hours. Track labels purchased separately from searches for delivery zones.",
      ],
    ],
  ],
  [
    "OD",
    "Odisha",
    "Bhubaneswar",
    ["AP", "CG", "WB"],
    [
      [
        "Bhubaneswar",
        "Khordha",
        "Jayadev Vihar to Patia",
        "campus and technology trips",
        "career coaching",
        "A training centre can invite students to a sample class near Patia. Include the building entrance and count verified class attendance.",
      ],
      [
        "Cuttack",
        "Cuttack",
        "Badambadi to College Square",
        "bus to college transfers",
        "exam preparation",
        "Show one exam calendar and a short diagnostic session. Count completed practice sessions before comparing enrolments.",
      ],
    ],
  ],
  [
    "PB",
    "Punjab",
    "Chandigarh",
    ["HR", "HP", "CH"],
    [
      [
        "Ludhiana",
        "Ludhiana",
        "Bharat Nagar to Ferozepur Road",
        "factory supplier visits",
        "trade exhibitions",
        "A trade show can feature a machinery demonstration and a time slot. Reconcile registrations with badge scans at the venue.",
      ],
      [
        "Amritsar",
        "Amritsar",
        "Hall Gate to Golden Temple",
        "old city visits",
        "heritage dining",
        "A restaurant could display its walking approach from Hall Gate and an available meal window. Count redeemed offers by time of day.",
      ],
    ],
  ],
  [
    "RJ",
    "Rajasthan",
    "Jaipur",
    ["GJ", "HR", "MP"],
    [
      [
        "Jaipur",
        "Jaipur",
        "MI Road to Malviya Nagar",
        "retail and airport trips",
        "jewellery showrooms",
        "A showroom can use one collection preview and offer appointment times. Distinguish confirmed consultations from catalogue requests.",
      ],
      [
        "Jodhpur",
        "Jodhpur",
        "Paota to Clock Tower",
        "craft market visits",
        "artisan retail",
        "A craft seller could link to a workshop visit with optional shipping. Track in-person purchases and later deliveries separately.",
      ],
    ],
  ],
  [
    "SK",
    "Sikkim",
    "Gangtok",
    ["WB"],
    [
      [
        "Gangtok",
        "Gangtok",
        "Deorali to MG Marg",
        "taxi stand arrivals",
        "guided excursions",
        "An excursion provider should name the taxi meeting point and weather cancellation terms. Compare confirmed departures with itinerary saves.",
      ],
      [
        "Namchi",
        "Namchi",
        "Central Park to Char Dham",
        "pilgrimage day trips",
        "day tours",
        "Show how long the return journey is expected to take and where the tour ends. Track confirmed group sizes per departure.",
      ],
    ],
  ],
  [
    "TN",
    "Tamil Nadu",
    "Chennai",
    ["KA", "AP", "KL", "PY"],
    [
      [
        "Chennai",
        "Chennai",
        "Guindy to Taramani",
        "suburban rail and IT campus transfers",
        "workplace catering",
        "For a workplace catering trial, show an order deadline in Tamil and English. Keep menu and pricing constant when comparing language versions and measure delivered group orders.",
      ],
      [
        "Coimbatore",
        "Coimbatore",
        "Gandhipuram to Peelamedu",
        "college and textile business journeys",
        "technical courses",
        "An institute can advertise an evening lab visit with a specific bus stop. Record attendance by subject before comparing applications.",
      ],
    ],
  ],
  [
    "TS",
    "Telangana",
    "Hyderabad",
    ["AP", "KA", "MH"],
    [
      [
        "Hyderabad",
        "Hyderabad",
        "Begumpet to Madhapur",
        "metro connections to western offices",
        "shared workspaces",
        "A workspace could compare day-pass bookings near Madhapur with team meeting requests from Begumpet. Ask customers to select the branch they actually plan to visit.",
      ],
      [
        "Warangal",
        "Warangal",
        "Warangal station to MGM Hospital",
        "rail to medical district journeys",
        "short stays",
        "A lodge could highlight flexible arrival times and room accessibility. Count booked room nights without inferring a medical condition from the journey.",
      ],
    ],
  ],
  [
    "TR",
    "Tripura",
    "Agartala",
    ["AS", "MZ"],
    [
      [
        "Agartala",
        "West Tripura",
        "Battala to Ujjayanta Palace",
        "central shopping journeys",
        "department stores",
        "A department store could offer collection from a specific counter. Use dated receipts to compare redemptions on market days and ordinary weekdays.",
      ],
      [
        "Udaipur",
        "Gomati",
        "Matabari to Udaipur station",
        "temple rail connections",
        "travel assistance",
        "Clarify that the pickup is in Gomati, Tripura. Give visitors the return departure details before asking for a reservation.",
      ],
    ],
  ],
  [
    "UP",
    "Uttar Pradesh",
    "Lucknow",
    ["DL", "BR", "UK"],
    [
      [
        "Lucknow",
        "Lucknow",
        "Hazratganj to Gomti Nagar",
        "administrative and retail journeys",
        "family dining",
        "A dining venue can show a family menu and parking entrance. Separate weekend group reservations from weekday lunch orders.",
      ],
      [
        "Noida",
        "Gautam Buddha Nagar",
        "Sector 18 to Sector 62",
        "metro to campus journeys",
        "office rentals",
        "A workspace listing could show the walk from the nearest metro gate. Compare tours booked in Sector 62 with enquiries for shorter meeting-room use.",
      ],
    ],
  ],
  [
    "UK",
    "Uttarakhand",
    "Dehradun / Gairsain",
    ["UP", "HP"],
    [
      [
        "Dehradun",
        "Dehradun",
        "Clock Tower to Rajpur Road",
        "school and retail travel",
        "after-school classes",
        "A class provider could offer a parent information session on Rajpur Road. Count adult bookings without collecting information about children.",
      ],
      [
        "Haridwar",
        "Haridwar",
        "railway station to Har Ki Pauri",
        "riverfront arrivals",
        "pilgrim lodging",
        "A guest house can list luggage storage hours and the walking approach. Compare pre-arrival enquiries with reservations that include storage.",
      ],
    ],
  ],
  [
    "WB",
    "West Bengal",
    "Kolkata",
    ["BR", "JH", "OD"],
    [
      [
        "Kolkata",
        "Kolkata",
        "Esplanade to Park Street",
        "central metro and leisure trips",
        "theatre tickets",
        "A theatre can promote the next performance with a seat map. Measure completed seat purchases separately from programme views.",
      ],
      [
        "Siliguri",
        "Darjeeling",
        "Hill Cart Road to Sevoke Road",
        "hill gateway shopping",
        "outdoor gear",
        "A shop could take advance reservations for gear collection before onward travel. Ask for the pickup date and item size on the same page.",
      ],
    ],
  ],
  [
    "AN",
    "Andaman and Nicobar Islands",
    "Sri Vijaya Puram",
    ["TN", "AP"],
    [
      [
        "Sri Vijaya Puram",
        "South Andaman",
        "Aberdeen Bazaar to Phoenix Bay",
        "ferry boarding trips",
        "boat bookings",
        "A boat operator should identify the departure jetty and reporting time. Reconcile passenger bookings with departures after weather changes.",
      ],
      [
        "Mayabunder",
        "North and Middle Andaman",
        "Mayabunder jetty to main market",
        "island supply trips",
        "provision stores",
        "A provision store can take pickup lists before a ferry arrives. Confirm stock by phone before directing customers to the shop.",
      ],
    ],
  ],
  [
    "CH",
    "Chandigarh",
    "Chandigarh",
    ["PB", "HR"],
    [
      [
        "Chandigarh",
        "Chandigarh",
        "Sector 17 to Chandigarh IT Park",
        "sector to office journeys",
        "business hotels",
        "A hotel could pair meeting room capacity with a sector address. Compare day conference enquiries with overnight business reservations.",
      ],
    ],
  ],
  [
    "DH",
    "Dadra and Nagar Haveli and Daman and Diu",
    "Daman",
    ["GJ", "MH"],
    [
      [
        "Daman",
        "Daman",
        "Nani Daman to Devka Beach",
        "weekend coastal trips",
        "resorts",
        "A coastal resort can offer a day pass with clear pool hours and inclusions. Count passes scanned at reception separately from room sales.",
      ],
      [
        "Silvassa",
        "Dadra and Nagar Haveli",
        "Silvassa to Rakholi",
        "industrial estate trips",
        "staff transport",
        "A transport provider can request shift times and boarding points from employers. Compare viable group pickups with individual seat requests.",
      ],
      [
        "Diu",
        "Diu",
        "Diu Fort to Nagoa Beach",
        "fort and beach visits",
        "cycle hire",
        "A rental service could show the return point and deposit terms before a rider reserves a cycle. Track hires completed by rental length.",
      ],
    ],
  ],
  [
    "DL",
    "Delhi",
    "New Delhi",
    ["HR", "UP"],
    [
      [
        "Delhi NCR",
        "New Delhi",
        "Connaught Place to India Gate",
        "central Delhi office and visitor trips",
        "city experiences",
        "For a central Delhi event, show the venue gate and the nearest metro exit. Brief Noida and Gurugram separately when the offer crosses state lines.",
      ],
      [
        "Rohini",
        "North West Delhi",
        "Rithala to Rohini West",
        "residential metro feeder trips",
        "local tuition",
        "A tuition centre can offer a parent orientation at one sector branch. Compare attended orientations with requests for another branch.",
      ],
    ],
  ],
  [
    "JK",
    "Jammu and Kashmir",
    "Srinagar / Jammu",
    ["LA", "HP", "PB"],
    [
      [
        "Srinagar",
        "Srinagar",
        "Lal Chowk to Dal Gate",
        "lakefront transfers",
        "handicrafts",
        "A craft shop can offer a demonstration and a delivery option. Compare reserved visits with orders shipped after a visit.",
      ],
      [
        "Jammu",
        "Jammu",
        "Jammu Tawi to Bahu Plaza",
        "station to business district journeys",
        "conference venues",
        "A conference venue can give organisers a capacity chart and a station transfer option. Track qualified event dates and headcounts.",
      ],
    ],
  ],
  [
    "LA",
    "Ladakh",
    "Leh",
    ["JK", "HP"],
    [
      [
        "Leh",
        "Leh",
        "airport to Main Bazaar",
        "high altitude arrivals",
        "local guides",
        "A guide can present a flexible itinerary with clear cancellation terms. Let visitors select a later start date before requesting a quote.",
      ],
      [
        "Kargil",
        "Kargil",
        "bus stand to Main Bazaar",
        "intertown stopovers",
        "roadside hospitality",
        "A stopover property could show kitchen closing times and vehicle parking access. Separate advance dinner bookings from overnight reservations.",
      ],
    ],
  ],
  [
    "LD",
    "Lakshadweep",
    "Kavaratti",
    ["KL"],
    [
      [
        "Kavaratti",
        "Lakshadweep",
        "jetty to Kavaratti town",
        "short island connections",
        "ferry information services",
        "First check whether suitable passenger vehicles operate for the requested trip. A ferry information service should link to current operator notices with a visible update time.",
      ],
    ],
  ],
  [
    "PY",
    "Puducherry",
    "Puducherry",
    ["TN", "KL", "AP"],
    [
      [
        "Puducherry",
        "Puducherry",
        "White Town to Promenade Beach",
        "historic quarter visits",
        "boutique stays",
        "Offer a walking map to the property and explain check-in arrangements. Separate weekend stay requests from longer weekday bookings.",
      ],
      [
        "Karaikal",
        "Karaikal",
        "Karaikal station to Beach Road",
        "coastal rail arrivals",
        "seafood dining",
        "A restaurant could show its lunch hours and a reservation number. Track group tables booked ahead of coastal visits.",
      ],
    ],
  ],
];
export const slugify = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
export const territories = ["AN", "CH", "DH", "DL", "JK", "LA", "LD", "PY"];
const rollout: Partial<Record<string, Status>> = {};
const stateKeys = new Map(regions.map(([code, name]) => [code, slugify(name)]));

export const india = regions.map(
  ([code, stateName, capital, nearby, districts]) => {
    const stateSlug = slugify(stateName);
    const markets = districts.map(
      ([name, district, corridor, profile, vertical, planningExample]) => {
        const slug = slugify(name),
          legacy = getCity(slug);
        const status: Status =
          legacy?.status === "ACTIVE_PILOT"
            ? "ACTIVE_FLEET"
            : (rollout[slug] ?? "WAITLIST");
        return {
          name,
          slug,
          district,
          corridor,
          profile,
          vertical,
          planningExample,
          status,
          stateSlug,
          stateName,
          legacy,
          areas: getLocalities(slug).filter((a) => a.state === stateName),
          path: "/ads-in/" + stateSlug + "/" + slug,
        };
      },
    );
    const status: Status = markets.some((m) => m.status === "ACTIVE_FLEET")
      ? "ACTIVE_FLEET"
      : markets.some((m) => m.status === "ONBOARDING")
        ? "ONBOARDING"
        : "WAITLIST";
    return {
      stateSlug,
      stateName,
      capital,
      isoCode: "IN-" + code,
      territory: territories.includes(code),
      majorDistricts: markets.map((m) => m.district),
      markets,
      status,
      commuterInsights: markets.map((m) => m.name + " — " + m.profile),
      topTransitCorridors: markets.map((m) => m.corridor),
      nearbySlugs: nearby.map((c) => stateKeys.get(c)!),
      estimatedDailyCommuteProfile: markets.map((m) => m.profile).join(" and "),
      path: "/ads-in/" + stateSlug,
    };
  },
);
export type State = (typeof india)[number];
export type Market = State["markets"][number];
export const markets = india.flatMap((s) => s.markets);
export const marketFor = (slug: string) => markets.find((m) => m.slug === slug);
export const stateFor = (slug: string) =>
  india.find((s) => s.stateSlug === slug);
export const areas = markets.flatMap((m) =>
  m.areas.map((area) => ({ market: m, area, path: m.path + "/" + area.slug })),
);
export const oldAreaPath = (city: string, area: string) =>
  city === "delhi-ncr" && ["noida", "gurugram"].includes(area)
    ? marketFor(area)!.path
    : marketFor(city)!.path + "/" + area;
