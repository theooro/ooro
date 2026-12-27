/** City-specific hub copy. Waitlist cities must never read as operating. */
export interface CityHub {
  availability: string;
  opportunities: readonly { heading: string; body: string }[];
  categories: readonly { industry: string; why: string }[];
  faqs: readonly { question: string; answer: string }[];
}
export const cityHubs: Readonly<Record<string, CityHub>> = {
  bengaluru: {
    availability: "Bengaluru is the only city where OORO takes campaign requests. Installation work is documented in the field journal. No fleet size is published, so eligible screens and dates are confirmed for each request.",
    opportunities: [
      { heading: "Outer Ring Road and Whitefield workdays", body: "Office corridors in the east suit services used around the working day: lunch plans, gyms, clinics and apps. Name the side of the road and the campus or junction your customers use, because crossing the corridor takes time." },
      { heading: "Neighbourhood retail in the south and west", body: "Jayanagar, JP Nagar, BTM Layout and Malleshwaram have shopping streets with repeat local customers. A store can tie one dated offer to a block or market that riders already know, and count redemptions at the counter." },
      { heading: "Central and north destinations", body: "MG Road and Indiranagar lean towards dining and retail visits; Hebbal and Yelahanka towards residential services, education and property. Separate these into different briefs instead of one city-wide message." },
    ],
    categories: [
      { industry: "restaurants-and-cafes", why: "Openings and time-bound offers around a known street." },
      { industry: "healthcare-clinics", why: "Factual service and timing information for a nearby catchment." },
      { industry: "edtech-and-colleges", why: "Admission dates with a mobile enquiry page." },
      { industry: "real-estate", why: "Site-visit campaigns with registration details." },
      { industry: "d2c-brands", why: "A single product introduced with a scannable shop link." },
      { industry: "fintech-and-apps", why: "One use case and a tested install link." },
    ],
    faqs: [
      { question: "Can I advertise with OORO in Bengaluru now?", answer: "You can submit a campaign request. Eligible screens, dates and terms are confirmed before anything is booked." },
      { question: "What is the minimum term?", answer: "Published pricing is per auto per day with a 30-day minimum. Terms of three months or longer may qualify for a negotiated discount." },
      { question: "Can I choose neighbourhoods?", answer: "You can state preferred areas. Vehicles move with their trips, so a preference is not a fixed route." },
      { question: "What will the report show?", answer: "Device playback records and, where a QR code is used, scans. Passenger numbers are modelled and labelled as such." },
    ],
  },
  chennai: {
    availability: "Chennai is waitlist-only. OORO has no confirmed screens, routes or launch date in the city, and nothing on this page is a booking. Registering interest tells the team where demand is.",
    opportunities: [
      { heading: "Shopping-led briefs", body: "T. Nagar, Anna Nagar and Velachery are destinations people travel to with a purpose. A future campaign would work best with a shop's street, an offer window and Tamil-first creative." },
      { heading: "OMR and Guindy workdays", body: "The IT corridor and the Guindy interchange suit workplace services and apps. Long distances along OMR mean a brief should name the stretch or campus that matters." },
      { heading: "Southern and central catchments", body: "Tambaram, Adyar, Egmore and Porur differ sharply: suburban households, institutions, rail travellers and western growth. Treat each as its own brief with its own measure." },
    ],
    categories: [
      { industry: "restaurants-and-cafes", why: "Destination dining with clear location and hours." },
      { industry: "healthcare-clinics", why: "Appointment information for a defined neighbourhood." },
      { industry: "edtech-and-colleges", why: "Course and admission deadlines in Tamil and English." },
      { industry: "real-estate", why: "Projects along the southern and western growth corridors." },
    ],
    faqs: [
      { question: "Can I book screens in Chennai?", answer: "No. Chennai is waitlist-only until operations are confirmed." },
      { question: "Will I be charged to join the waitlist?", answer: "Registering interest is an enquiry by email, not a purchase or a reservation." },
      { question: "Is the Bengaluru rate valid in Chennai?", answer: "No Chennai rate has been published. The Bengaluru figure is shown only to help you size a budget." },
      { question: "What should I send?", answer: "Your destination, preferred areas, season, creative languages and how you would measure response." },
    ],
  },
  hyderabad: {
    availability: "Hyderabad is waitlist-only. OORO has no confirmed screens, routes or launch date in the city, and nothing on this page is a booking. Registering interest tells the team where demand is.",
    opportunities: [
      { heading: "Western office belt", body: "HITEC City, Madhapur, Gachibowli and Kondapur concentrate workplaces alongside new housing. A future brief should separate office-hour services from household ones." },
      { heading: "Secunderabad and market streets", body: "Rail travel, long-established markets and food destinations call for landmark-based directions and a plain offer. Telugu, Urdu and English each have a place." },
      { heading: "Residential north-west and east", body: "Kukatpally, Miyapur, Uppal and LB Nagar are places to reach families and students with education, health and value retail offers, each with its own catchment." },
    ],
    categories: [
      { industry: "restaurants-and-cafes", why: "Food destinations with a clear address and hours." },
      { industry: "edtech-and-colleges", why: "Coaching batches and entrance-exam dates." },
      { industry: "fintech-and-apps", why: "Apps introduced to commuting professionals." },
      { industry: "real-estate", why: "Project awareness with verifiable details." },
    ],
    faqs: [
      { question: "Can I book screens in Hyderabad?", answer: "No. Hyderabad is waitlist-only until operations are confirmed." },
      { question: "When will OORO launch in Hyderabad?", answer: "No date has been announced. Do not build a time-bound campaign around an expected launch." },
      { question: "Is the Bengaluru rate valid in Hyderabad?", answer: "No Hyderabad rate has been published. The Bengaluru figure is shown only to help you size a budget." },
      { question: "What should I send?", answer: "Your destination, preferred areas, season, creative languages and how you would measure response." },
    ],
  },
};
