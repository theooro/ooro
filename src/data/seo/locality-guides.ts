/**
 * Hand-written planning guides for priority localities. Advice and clearly
 * hypothetical briefs only: no audience figures, screen counts, traffic volumes,
 * partners or results. A locality in a waitlist city is indexable only with one.
 */
export interface LocalityGuide {
  fits: string;
  brief: string;
  message: string;
  check: string;
  faqs: readonly { question: string; answer: string }[];
}
const guide = (fits: string, brief: string, message: string, check: string, ...qa: [string, string][]): LocalityGuide => ({
  fits,
  brief,
  message,
  check,
  faqs: qa.map(([question, answer]) => ({ question, answer })),
});

export const localityGuides: Readonly<Record<string, LocalityGuide>> = {
  "bengaluru/bellandur": guide(
    "Bellandur sits where Outer Ring Road offices meet apartment communities, so two kinds of advertiser have a case. Weekday services aimed at office staff, such as lunch subscriptions, gyms near tech parks and commute-friendly clinics, speak to the working day. Home services, schools and grocery delivery speak to the residents behind the main road. Trying to address both in one creative usually weakens each.",
    "Suppose a physiotherapy clinic behind the Outer Ring Road wants desk workers to book a first assessment. A workable brief names the clinic, the side of the road it is on, evening slots, one sentence about neck and back pain, and a QR code to a booking page that shows fees before asking for a phone number. Success is counted in booked assessments, not scans.",
    "Say which side of Outer Ring Road you are on and name the nearest gate or cross road, because a U-turn can turn a short trip into a long one. Lead with the action and keep the offer to a single line a rider can read while the auto is stopped.",
    "Confirm that your address is reachable at the hours you advertise, and state parking or gate-entry limits on the landing page. If your customers are inside a private tech park, do not assume an auto carrying your creative will be allowed through its gates.",
    ["Should a Bellandur campaign run at weekends?", "Run weekends if your service is for residents. An office-worker offer can reasonably concentrate on weekdays; say which in the brief."],
    ["Is Sarjapur Road included?", "Not automatically. Name it as a second preference if your customers come from there, and OORO will say whether it can be accommodated."],
  ),
  "bengaluru/yelahanka": guide(
    "Yelahanka is a settled north Bengaluru neighbourhood with its own shopping streets, schools and colleges, and newer housing spreading towards the airport road. Businesses whose customers live nearby have the clearest case: tuition centres, dental and family clinics, furniture and appliance stores, and residential projects with a site customers can visit.",
    "Suppose a coaching centre is opening a weekend batch. The brief would give the course and class level, the first batch date, the centre's landmark, and a QR code to a page listing timings and fees. It would run for the weeks before admissions close, and enquiries would be tagged so they can be separated from walk-ins.",
    "Kannada and English each reach different riders here, so ask for both versions if your staff can answer in both. Use a landmark people actually say aloud, such as the railway station or a named circle, instead of a plot number.",
    "Yelahanka is also known for the Air Force Station, which hosts the Aero India show. If your dates overlap a major event, plan for different travel patterns and do not treat event crowds as your usual customer. No advertising rights at the station or the show are implied.",
    ["Can this target airport travellers?", "Not reliably. Living near the airport road does not mean a given auto trip is going to the airport."],
    ["How early should an admissions campaign start?", "Work back from the closing date and allow time for creative review and a change of offer if early enquiries are weak."],
  ),
  "bengaluru/btm-layout": guide(
    "BTM Layout is dense with paying-guest housing, small eateries, training institutes and neighbourhood clinics. That suits offers a person can act on within the week: a meal plan, a short course, a gym's joining month, laundry or a health check. Large considered purchases need a longer story than a passenger screen can carry.",
    "Suppose a tiffin service wants monthly subscribers among people who cook rarely. The brief states delivery areas by BTM stage, the price of a week's trial, cut-off times for ordering and a QR code to a menu. A separate code for this campaign shows how many trial orders began from the screen.",
    "Name the stage, 1st or 2nd, and a junction riders recognise, such as Udupi Garden. Write the price into the creative when price is the reason to act; a rider cannot ask a follow-up question.",
    "Check that the landing page works for someone who has just moved to the city: a map link, a phone number, and timings. Silk Board is close by, and slow traffic there is not evidence of how long anyone looks at a screen.",
    ["Is BTM Layout suitable for students-only offers?", "An area preference cannot select students. Write the eligibility rule into the offer and check it when someone redeems."],
    ["Can the offer change mid-campaign?", "Ask when booking. A replacement creative goes through review before it is scheduled."],
  ),
  "bengaluru/jayanagar": guide(
    "Jayanagar has long-established retail around the 4th Block complex, jewellers and clothing stores, specialist clinics, and schools and colleges. Shops with a physical counter and a seasonal calendar fit well: a festival collection, a wedding-season preview, a health screening month or an admissions open day.",
    "Suppose a saree store is showing a festival collection for ten days. The brief gives the block and street, the closing date, one image with large type, and a QR code to a small lookbook with opening hours and directions. Staff note how many visitors mention the screen or show the code, which is a rough but honest signal.",
    "Readers here may prefer Kannada or English, and a familiar block number often helps more than a full address. One photograph and one date read better than a catalogue squeezed onto a small screen.",
    "Check parking and metro directions on the landing page; Jayanagar station on the Green Line is a landmark riders know, though metro advertising is a separate medium that OORO does not sell. Festival dates move demand, so book creative review early.",
    ["Does a Jayanagar preference cover JP Nagar?", "No. List JP Nagar as a second area if your customers travel from there."],
    ["What should a retailer measure?", "Code redemptions, enquiries and counter mentions, kept separate from playback records."],
  ),
  "chennai/tambaram": guide(
    "Tambaram is a southern gateway where suburban trains, buses and GST Road meet, with residential growth beyond it and long-established institutions such as Madras Christian College. Local services with a repeat customer are the natural fit: coaching, clinics, two-wheeler service, furniture and housing projects further south.",
    "Suppose a housing project south of Tambaram wants weekend site visits. A sensible brief gives the distance from Tambaram station, the registration number, a starting price only if it is accurate, and a QR code to book a visit slot. Visits booked and attended are the measure; screen plays are only delivery.",
    "Tamil should lead, with English where the offer is technical. Say whether your place is east or west of the railway line, since crossing it changes the journey.",
    "OORO has no confirmed screens in Chennai, so treat any brief as a request to be considered, not a booking. Station, train and bus-stand advertising belong to their operators and are not part of OORO's format.",
    ["Can I book Tambaram now?", "No. Chennai is waitlist-only. Send your dates and catchment to register interest."],
    ["What helps OORO assess demand here?", "A specific destination, the season you want to run and how you would measure response."],
  ),
  "chennai/velachery": guide(
    "Velachery combines apartment neighbourhoods, a large mall in Phoenix Marketcity, restaurants and an MRTS station. Advertisers who benefit from a short decision, such as dining, salons, children's activity centres and appliance offers, can write a message that fits a single ride.",
    "Suppose a swimming school is taking summer registrations for children. The brief would name the pool's street, age groups, batch dates and safety supervision, with a QR code to a form. Parents compare options, so the landing page should answer fees and timings before asking for details.",
    "Use Tamil and English versions, keep the street name visible, and avoid promising a travel time: traffic and monsoon waterlogging can change it considerably.",
    "Chennai is a waitlist market and no screens are confirmed in Velachery. If your campaign depends on a season, say so, so OORO can tell you honestly whether it could be ready in time. Mall interiors are separate media with their own owners.",
    ["Is mall advertising included?", "No. OORO's format is a screen inside a vehicle, not inside a mall."],
    ["Should monsoon months be avoided?", "Not necessarily. Decide whether your offer is still easy to act on when travel is disrupted."],
  ),
  "chennai/adyar": guide(
    "Adyar is a leafy residential area along the Adyar river, next to large institutions including IIT Madras, with cafés, clinics, schools and specialist retail. Services chosen on trust, such as healthcare, early learning and professional coaching, suit factual creative better than urgency.",
    "Suppose a paediatric clinic is adding evening consultations. The brief states the doctor's qualification, hours, the nearest junction and an appointment link, with no claim about cures. The clinic counts appointments that cite the code, and reviews the wording for medical advertising rules before submitting.",
    "Name Adyar signal or a road riders know, write times in full, and prefer a calm layout with high contrast over animation.",
    "No OORO inventory is confirmed in Chennai. Campus gates and institutional premises have their own access and advertising rules, and an area preference gives no right to advertise inside them.",
    ["Can a campaign target IIT Madras students?", "No. A passenger screen cannot select who boards, and campus advertising is controlled by the institute."],
    ["What should health advertisers avoid?", "Diagnosis targeting, guaranteed outcomes and unverifiable comparisons."],
  ),
  "chennai/egmore": guide(
    "Egmore is a central area built around a major railway terminus, with hotels, hospitals, the Government Museum and wholesale and retail streets nearby. Riders may be visitors with luggage or residents on an errand, so decide which one you are writing for before choosing the offer.",
    "Suppose a budget hotel wants direct bookings from arriving travellers. The brief gives walking distance from the station, a starting tariff with taxes stated, late check-in rules and a QR code to book. A separate code keeps these bookings apart from online travel agency traffic.",
    "Visitors may not read Tamil, so pair it with English, and use the station as the landmark. Keep the address short enough to show to a driver.",
    "Chennai is waitlist-only and no screens are confirmed around Egmore. Railway premises and trains are not part of OORO's offering, and nothing here implies permission to advertise on railway property.",
    ["Will the ad reach people leaving the station?", "It cannot be promised. There are no confirmed vehicles, and a future area preference would not fix one to the station."],
    ["Which businesses should wait?", "Any that need a guaranteed pickup-point audience; a station-owned medium is the better route for that."],
  ),
  "hyderabad/madhapur": guide(
    "Madhapur is where offices around HITEC City meet cafés, co-living, fitness studios and craft retail at Shilparamam. Apps, subscription services, dining and events that a working adult can try this week have the most natural case.",
    "Suppose a fitness studio is offering a trial class. The brief names the studio's lane, class times before and after office hours, the trial price and a QR code to a slot picker. Attendance at the trial is the measure, followed by how many of those join.",
    "English reaches many office riders here, and a Telugu line helps with residents and support staff. Durgam Cheruvu and the cable bridge are widely understood landmarks for direction.",
    "OORO has no confirmed screens in Hyderabad. A brief registers interest only. Office parks control their own premises, and no access to them is implied.",
    ["Is Madhapur the same as HITEC City for planning?", "They overlap. State which streets or buildings you mean so the preference is usable."],
    ["Can an event be promoted here?", "You can register the interest now, but with no confirmed inventory do not make ticket sales depend on it."],
  ),
  "hyderabad/secunderabad": guide(
    "Secunderabad grew around a cantonment and one of the region's busiest rail hubs, Secunderabad Junction, with old market streets, jewellers, textile shops and food that draws visitors. Retailers, travel-adjacent services and long-standing restaurants have a clear reason to speak to passing riders.",
    "Suppose a textile showroom near a market street wants wedding-season visitors. The brief gives the landmark, a festive date range, one strong image and a QR code to directions and opening hours. Staff record visitors who mention it, since most purchases happen at the counter.",
    "Telugu, Urdu and English are all in everyday use, so choose by your customers and not by habit. Say which side of the station you mean.",
    "Hyderabad is waitlist-only. No vehicles are confirmed, and railway or cantonment property is governed separately from anything OORO offers.",
    ["Can a campaign reach train passengers?", "Not as a promise. Station media is sold by the railway's licensees."],
    ["What is a good first brief here?", "One shop, one season, one action and a way to count it at the counter."],
  ),
  "hyderabad/gachibowli": guide(
    "Gachibowli pairs large office campuses and the Financial District nearby with gated communities, the University of Hyderabad and sports venues such as the Gachibowli Stadium. Relocation services, interiors, international schools, healthcare and weekend leisure fit households that have recently moved in.",
    "Suppose an interior design firm wants consultations from new flat owners. The brief names the communities it already serves only if that is true, offers a site measurement visit, and links by QR code to real project photographs and a booking form. Consultations held are the measure.",
    "Keep the message short and specific, in English with Telugu as useful. Long campus roads mean a nearby landmark may still be a drive away, so give one that is precise.",
    "No Hyderabad inventory is confirmed. Gated communities and campuses restrict entry, and an area preference does not place a vehicle inside them.",
    ["Do stadium events guarantee extra reach?", "No. With no confirmed vehicles there is nothing to guarantee, and event travel differs from daily trips."],
    ["Who should register interest?", "Businesses whose service area includes the western offices and nearby homes and who can wait for confirmation."],
  ),
  "hyderabad/kukatpally": guide(
    "Kukatpally, including the large KPHB housing colony, is a busy residential and shopping district on the metro's Red Line with coaching institutes, clinics, supermarkets and value retail. Offers aimed at families and students, with a clear price, suit the way people shop here.",
    "Suppose a coaching institute is enrolling for an entrance exam course. The brief states the exam, batch start, fee range, the KPHB phase or road, and a QR code to a demo class sign-up. No rank or selection guarantee appears unless it can be substantiated.",
    "Telugu first is usually right, with the course name in English as students search for it. Cite the phase number or a metro station as the landmark.",
    "OORO lists Hyderabad as a waitlist market with no confirmed screens. Metro station and train advertising are separate from in-vehicle screens.",
    ["Is Miyapur included?", "Name it as a second area if it matters; do not assume one preference covers both."],
    ["When should admissions advertisers ask?", "Early, because there is no launch date and a course deadline should never depend on an unconfirmed channel."],
  ),
};
export const localityGuide = (city: string, area: string) => localityGuides[`${city}/${area}`];
