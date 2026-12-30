/**
 * Research blueprints for markets OORO does NOT operate in. Every country page
 * stays noindex until it gains local data (see quality-gate.ts).
 */
export interface GlobalMarket {
  slug: string;
  name: string;
  code: string;
  currency: string;
  metros: readonly string[];
  terms: readonly string[];
  vehicles: string;
  permissions: string;
}
const market = (
  slug: string,
  name: string,
  code: string,
  currency: string,
  metros: string,
  terms: string,
  vehicles: string,
  permissions: string,
): GlobalMarket => ({ slug, name, code, currency, metros: metros.split("|"), terms: terms.split("|"), vehicles, permissions });

export const globalMarkets: readonly GlobalMarket[] = [
  market("united-states", "United States", "US", "USD", "New York|Los Angeles|Chicago|San Francisco", "rideshare advertising|taxi TV|taxi-top displays|DOOH network",
    "Ask each supplier whether a screen sits on the roof or inside the cabin, and whether the vehicle is a taxi or an app-based car.",
    "Ask which city or state licence covers advertising in the vehicle, and who holds it."),
  market("united-kingdom", "United Kingdom", "GB", "GBP", "London|Manchester|Birmingham|Glasgow", "OOH|taxi advertising|black cab advertising|DOOH",
    "Ask whether the inventory is in licensed black cabs or private-hire cars, since interiors and operators differ.",
    "Ask which licensing authority has approved in-vehicle advertising for the vehicles offered."),
  market("united-arab-emirates", "United Arab Emirates", "AE", "AED", "Dubai|Abu Dhabi|Sharjah", "taxi media|digital transit advertising|outdoor advertising",
    "Ask which fleets carry interior screens and whether creative can run in both Arabic and English.",
    "Ask which transport authority concession covers the screens, and request written evidence."),
  market("singapore", "Singapore", "SG", "SGD", "Singapore", "ride-hailing screen ads|taxi advertising|digital OOH",
    "Ask whether the screens are in taxis, private-hire cars or both, and how island-wide delivery is reported.",
    "Ask what the transport regulator requires for advertising in licensed vehicles."),
  market("saudi-arabia", "Saudi Arabia", "SA", "SAR", "Riyadh|Jeddah|Dammam", "taxi media|transit advertising|outdoor digital screens",
    "Ask which app-based or taxi fleets have screens installed, city by city.",
    "Ask which transport and municipal permits apply, and what content review the creative needs."),
  market("indonesia", "Indonesia", "ID", "IDR", "Jakarta|Surabaya|Bandung|Medan", "ride-hailing advertising|iklan transportasi|ojek media|screen taksi",
    "Motorcycle rides have no rear-seat screen, so ask what share of the offered inventory is in cars.",
    "Ask which city permits and ride-hailing platform consents the supplier holds."),
  market("philippines", "Philippines", "PH", "PHP", "Metro Manila|Cebu City|Davao City", "transit ads|ride-hailing screen ads|tricycle advertising|jeepney advertising",
    "Ask which vehicle type carries the screen, because seating position and viewing distance differ between them.",
    "Ask which franchising conditions and local government permits apply to the fleet."),
  market("germany", "Germany", "DE", "EUR", "Berlin|Hamburg|Munich|Cologne", "Außenwerbung|Taxiwerbung|DOOH|urban mobility media",
    "Ask how the in-vehicle audience compares with the public transport media available for the same budget.",
    "Ask how road traffic, data protection and local taxi rules apply, especially before any sensing."),
  market("australia", "Australia", "AU", "AUD", "Sydney|Melbourne|Brisbane|Perth", "out of home|taxi advertising|rideshare screens|digital OOH",
    "Ask how the supplier separates airport, commuter and leisure trips in its estimates.",
    "Ask which state or territory transport conditions apply to the vehicles."),
  market("brazil", "Brazil", "BR", "BRL", "São Paulo|Rio de Janeiro|Belo Horizonte|Brasília", "publicidade exterior|mídia em táxi|telas em carros de aplicativo|mídia out of home",
    "Ask whether screens are in taxis or app-based cars, and prepare creative in Portuguese.",
    "Ask how the city's outdoor advertising law treats vehicles before committing to a buy."),
  market("canada", "Canada", "CA", "CAD", "Toronto|Montreal|Vancouver|Calgary", "rideshare advertising|taxi advertising|affichage extérieur|DOOH",
    "Ask how seasonal travel affects delivery and whether creative is needed in French as well as English.",
    "Ask which provincial and municipal licences and language requirements apply."),
  market("japan", "Japan", "JP", "JPY", "Tokyo|Osaka|Yokohama|Nagoya", "taxi signage|タクシー広告|transit advertising|OOH",
    "Ask which taxi fleets have rear-seat screens and what audience evidence the operator can show.",
    "Ask what creative review standards and Japanese-language requirements apply."),
];
export const getMarket = (slug: string) => globalMarkets.find((m) => m.slug === slug);
