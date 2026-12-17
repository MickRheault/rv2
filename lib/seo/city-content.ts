// Server-rendered editorial guides and FAQs for city rental pages.
// Bespoke evergreen guides cover the top 25 destinations; all other cities use a factual template fallback.
// Live counts and daily price ranges are injected at render time with strict > 0 / non-null guards.

export interface FAQItem {
  question: string;
  answer: string;
}

export interface CityGuideSectionBlock {
  heading: string;
  paragraphs: string[];
}

export interface CityGuideMetrics {
  shopCount: number;
  motorcycleCount: number;
  minPrice?: number;
  maxPrice?: number;
  currency?: string;
}

export interface CityGuideContent {
  isBespoke: boolean;
  heading: string;
  intro: string;
  sections: CityGuideSectionBlock[];
  faqs: FAQItem[];
}

interface BespokeCitySeed {
  ridingOverview: string;
  routesAndBikes: string;
  licenceAndRules: string;
  depositAndForeigners: string;
  costNote: string;
  licenceAnswer: string;
  depositAnswer: string;
  foreignersAnswer: string;
}

function normalizeSlugKey(countrySlug: string, citySlug: string): string {
  const clean = (value: string) =>
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
      .replace(/\s+/g, '-');

  return `${clean(countrySlug)}/${clean(citySlug)}`;
}

function formatPriceNumber(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
  }).format(amount);
}

export function buildLiveMetricsSummary(
  cityName: string,
  countryName: string,
  metrics: CityGuideMetrics
): string {
  const shopCount = Number.isFinite(metrics.shopCount) && metrics.shopCount > 0 ? metrics.shopCount : 0;
  const motorcycleCount =
    Number.isFinite(metrics.motorcycleCount) && metrics.motorcycleCount > 0
      ? metrics.motorcycleCount
      : 0;
  const minPrice =
    typeof metrics.minPrice === 'number' && Number.isFinite(metrics.minPrice) && metrics.minPrice > 0
      ? metrics.minPrice
      : undefined;
  const maxPrice =
    typeof metrics.maxPrice === 'number' && Number.isFinite(metrics.maxPrice) && metrics.maxPrice > 0
      ? metrics.maxPrice
      : undefined;
  const currency = metrics.currency?.trim() ? metrics.currency.trim().toUpperCase() : undefined;

  const shopWord = shopCount === 1 ? 'rental shop' : 'rental shops';
  const bikeWord = motorcycleCount === 1 ? 'motorcycle' : 'motorcycles';

  let priceSentence = '';
  if (minPrice !== undefined && currency) {
    if (maxPrice !== undefined && maxPrice > minPrice) {
      priceSentence = `, with published daily rates ranging from ${currency} ${formatPriceNumber(minPrice)} to ${currency} ${formatPriceNumber(maxPrice)} per day`;
    } else {
      priceSentence = `, with published daily rates starting from ${currency} ${formatPriceNumber(minPrice)} per day`;
    }
  }

  if (shopCount > 0 && motorcycleCount > 0) {
    return `Global Moto Rentals currently lists ${shopCount} motorcycle ${shopWord} and ${motorcycleCount} available ${bikeWord} in ${cityName}, ${countryName}${priceSentence}.`;
  }

  if (shopCount > 0) {
    return `Global Moto Rentals currently lists ${shopCount} motorcycle ${shopWord} in ${cityName}, ${countryName}.`;
  }

  if (motorcycleCount > 0) {
    return `Global Moto Rentals currently lists ${motorcycleCount} available ${bikeWord} in ${cityName}, ${countryName}${priceSentence}.`;
  }

  return `Use Global Moto Rentals to compare local motorcycle rental shops, models, and published rental terms in ${cityName}, ${countryName}.`;
}

function buildLiveCostAnswer(
  cityName: string,
  metrics: CityGuideMetrics,
  evergreenCostNote: string
): string {
  const minPrice =
    typeof metrics.minPrice === 'number' && Number.isFinite(metrics.minPrice) && metrics.minPrice > 0
      ? metrics.minPrice
      : undefined;
  const maxPrice =
    typeof metrics.maxPrice === 'number' && Number.isFinite(metrics.maxPrice) && metrics.maxPrice > 0
      ? metrics.maxPrice
      : undefined;
  const currency = metrics.currency?.trim() ? metrics.currency.trim().toUpperCase() : undefined;

  if (minPrice !== undefined && currency) {
    const rangePhrase =
      maxPrice !== undefined && maxPrice > minPrice
        ? `${currency} ${formatPriceNumber(minPrice)} to ${currency} ${formatPriceNumber(maxPrice)} per day`
        : `${currency} ${formatPriceNumber(minPrice)} per day`;
    return `Published daily rates listed for ${cityName} currently span ${rangePhrase}, depending on engine size and model class. ${evergreenCostNote}`;
  }

  return evergreenCostNote;
}

const THAILAND_LICENCE_ANSWER =
  'Foreign riders need a valid home motorcycle licence with a full motorcycle category endorsement paired with a matching 1949 or 1968 International Driving Permit (IDP). A car-only licence does not legally cover scooters or motorcycles in Thailand, and travel insurance typically requires a valid motorcycle licence and IDP.';

const VIETNAM_LICENCE_ANSWER =
  'Riders operating any motorcycle or scooter over 50cc in Vietnam legally need a valid home motorcycle licence accompanied by a 1968 Vienna Convention International Driving Permit (IDP) with a motorcycle endorsement, or a converted Vietnamese licence. Always confirm that your licence class matches the displacement you plan to ride.';

const EU_LICENCE_ANSWER =
  'Holders of EU/EEA driving licences can ride matching motorcycle categories (AM, A1, A2, or full A) directly. Visitors from outside the EU generally need a valid home motorcycle licence alongside an International Driving Permit (IDP) matching the engine class, and many shops enforce minimum age and riding experience thresholds for larger bikes.';

const BESPOKE_CITY_SEEDS: Record<string, BespokeCitySeed> = {
  'thailand/bangkok': {
    ridingOverview:
      'Renting a motorcycle in Bangkok gives riders flexible access to both neighborhood commuting and multi-day touring routes out of central Thailand. City traffic around Sukhumvit, Silom, and Rama IV is dense during weekday rush hours, so compact automatic scooters are popular for urban errands, while mid-size and big bikes suit riders heading out toward Ayutthaya, Khao Yai, or Kanchanaburi.',
    routesAndBikes:
      'Note that motorcycles are prohibited on Bangkok elevated expressways, tollways, and certain flyovers and tunnels, so always use surface lanes and watch overhead restriction signs. For longer highway stretches outside the metro ring, 300cc to 650cc bikes offer more comfortable cruising stability than small urban scooters.',
    licenceAndRules:
      'Traffic moves on the left and helmets are mandatory for both riders and passengers. Police checkpoints around central intersections routinely verify motorcycle endorsements and International Driving Permits, so carry original physical documents rather than phone photos.',
    depositAndForeigners:
      'Bangkok rental shops commonly ask for a refundable cash deposit, a credit card hold, or passport details depending on bike value. Photograph existing scuffs, check tire tread and brake pads before leaving, and confirm mileage limits or provincial travel boundaries directly with the provider.',
    costNote:
      'Small scooters sit at the lower end of daily pricing, whereas maxi-scooters and big touring motorcycles cost more and frequently offer weekly or monthly discounts.',
    licenceAnswer: THAILAND_LICENCE_ANSWER,
    depositAnswer:
      'Most Bangkok shops require a refundable security deposit in cash or via card hold, plus a passport copy for verification. Higher-displacement motorcycles usually carry larger deposits, and many reputable shops accept a cash deposit rather than holding your physical passport.',
    foreignersAnswer:
      'Yes, foreigners can rent motorcycles and scooters across Bangkok without Thai residency. Bring your passport, home motorcycle licence, and matching IDP, and check your travel insurance policy to confirm motorcycle displacement coverage before riding.',
  },
  'thailand/chiang-mai': {
    ridingOverview:
      'Chiang Mai is Thailand’s premier motorcycle touring hub, offering quick access from the Old City moat straight into mountain switchbacks. Riders use scooters for Doi Suthep and local cafés, while dual-sport, naked, and adventure bikes dominate longer northern loops.',
    routesAndBikes:
      'Iconic circuits such as the Samoeng Loop, the Mae Hong Son Loop (Route 1095), and the road toward Doi Inthanon feature steep gradients, tight hairpins, and occasional gravel washouts during rainy months. Choosing a well-maintained 150cc to 500cc machine with strong brakes makes mountain descents far safer and more enjoyable.',
    licenceAndRules:
      'Traffic keeps left, and checkpoints around the Old City corners and Chiang Mai University frequently inspect helmets and motorcycle IDPs. During cool-season mornings and burning-season months, plan early starts and check mountain visibility.',
    depositAndForeigners:
      'Shops around the Old City and Nimman offer both cash deposits and passport-copy options depending on the bike tier. Inspect tires, chains, and lights thoroughly before heading out of town, and ask whether roadside assistance extends outside Chiang Mai province.',
    costNote:
      'Scooters are budget-friendly for day trips, while adventure and big-bike fleets command higher daily rates with multi-day tiered savings for loop itineraries.',
    licenceAnswer: THAILAND_LICENCE_ANSWER,
    depositAnswer:
      'Chiang Mai rental shops typically take a refundable cash deposit or card authorization alongside a photocopy of your passport. Higher-value adventure and touring bikes generally require a larger deposit than city scooters.',
    foreignersAnswer:
      'Yes, foreigners routinely rent scooters and touring motorcycles in Chiang Mai. You will need your passport, valid motorcycle licence, and IDP, and you should verify that your shop permits riding on mountain routes outside the city.',
  },
  'thailand/phuket': {
    ridingOverview:
      'A motorcycle or scooter in Phuket makes it easy to connect Patong, Kata, Karon, Rawai, and Phuket Old Town without relying on point-to-point taxis. Because island roads combine steep coastal hills with busy tourist corridors, confident throttle and brake control is essential.',
    routesAndBikes:
      'Hilly passes such as Patong Hill and the winding coastal road toward Promthep Cape reward 125cc to 300cc scooters with good brakes and fresh tires. Riders planning longer excursions across Sarasin Bridge toward Phang Nga should verify mainland travel permissions with their shop.',
    licenceAndRules:
      'Traffic moves on the left and helmets are strictly enforced at Chalong Circle, Patong, and airport approaches. Expect frequent police licence checks where an IDP with a motorcycle stamp is required.',
    depositAndForeigners:
      'Inspect every panel and take timestamped walk-around photos at pickup. Many Phuket shops offer hotel or airport delivery for multi-day rentals, though cash deposits and fuel policies vary by provider.',
    costNote:
      'Daily rates vary by season—high-season winter months often tighten availability and lift rates compared with the quieter green season, while weekly rentals reduce the per-day cost.',
    licenceAnswer: THAILAND_LICENCE_ANSWER,
    depositAnswer:
      'Most Phuket shops request a refundable cash deposit and a passport photo or copy; some still ask to hold a passport, so compare shop conditions beforehand if you prefer leaving cash instead.',
    foreignersAnswer:
      'Yes, foreigners can rent across Phuket by presenting a passport, motorcycle licence, and valid IDP. Watch for slick surfaces after tropical showers and verify that your travel insurance covers the bike’s engine capacity.',
  },
  'thailand/koh-samui': {
    ridingOverview:
      'Renting a motorbike on Koh Samui lets you circle the island’s 50-kilometer ring road (Route 4169) linking Chaweng, Bophut, Maenam, Lamai, and Lipa Noi at your own pace. While the main ring road is paved and straightforward, inland hillside shortcuts can be remarkably steep.',
    routesAndBikes:
      'Automatic 125cc to 160cc scooters handle coastal cruising comfortably, while 300cc maxi-scooters provide extra climbing power for two-up riders tackling hillside villas and viewpoints. Avoid unpaved jungle tracks unless your shop explicitly authorizes off-road use.',
    licenceAndRules:
      'Keep left, wear a fastened helmet, and anticipate sand patches near beach turnoffs and sudden tropical downpours. Checkpoints in Chaweng and Bophut regularly check helmets and motorcycle IDPs.',
    depositAndForeigners:
      'Document existing scratches in clear daylight before riding away and confirm whether ferry crossings to neighboring islands are allowed under your rental agreement.',
    costNote:
      'Scooter rentals are economical for short stays and drop further on weekly or monthly arrangements, while larger scooters and motorcycles carry higher daily rates.',
    licenceAnswer: THAILAND_LICENCE_ANSWER,
    depositAnswer:
      'Koh Samui rental shops generally ask for a refundable cash deposit plus a passport copy. Terms differ by shop, so confirm whether a cash deposit replaces leaving an original passport.',
    foreignersAnswer:
      'Yes, foreigners can easily rent scooters and motorcycles on Koh Samui. Carry your original passport copy or ID, home motorcycle licence, and IDP, and stick to paved roads suited to your rental bike.',
  },
  'thailand/pattaya': {
    ridingOverview:
      'Pattaya offers one of Thailand’s broadest selections of both everyday scooters and high-displacement motorcycles, making it easy to move between Central Pattaya, Jomtien, Pratumnak, and Naklua or ride south toward Rayong and Sattahip.',
    routesAndBikes:
      'Compact automatic scooters navigate Pattaya’s one-way beach roads easily, while mid-size cruisers, sportbikes, and touring models shine on coastal highways and weekend rides toward Silverlake, Bang Saray, and Chantaburi.',
    licenceAndRules:
      'Traffic keeps left and police stops along Beach Road, Second Road, and Sukhumvit frequently verify helmets and IDPs. Stay alert for sudden songthaew stops and pedestrian crossings in busy nightlife districts.',
    depositAndForeigners:
      'Long-stay visitors often negotiate monthly packages, while short-term riders should check daily mileage caps, insurance deductibles, and whether out-of-province travel is permitted.',
    costNote:
      'Standard commuter scooters sit at the lowest price tier, whereas big bikes require higher daily rates and larger security deposits; weekly and monthly tiers are common.',
    licenceAnswer: THAILAND_LICENCE_ANSWER,
    depositAnswer:
      'Expect a refundable cash deposit scaled to the bike’s engine class plus a passport copy for the contract. Confirm refund conditions and damage checklists in writing at pickup.',
    foreignersAnswer:
      'Yes, foreigners can rent short-term or monthly in Pattaya with a passport, valid motorcycle licence, and IDP. Always verify local third-party insurance and any optional collision coverage offered by the shop.',
  },
  'thailand/krabi': {
    ridingOverview:
      'Riding in Krabi connects Ao Nang, Krabi Town, Klong Muang, and inland limestone valleys with far less urban congestion than larger Thai hubs. Open rural highways make day rides to Tiger Cave Temple, Emerald Pool, and Hot Springs effortless.',
    routesAndBikes:
      'Reliable 125cc to 160cc scooters handle Ao Nang and coastal hops cleanly, while 250cc+ motorcycles offer extra comfort on longer provincial rides toward Phang Nga or Khao Sok.',
    licenceAndRules:
      'Traffic moves on the left; wear a helmet at all times and slow down on shaded rural curves where rain or palm debris can reduce grip. Keep your physical motorcycle licence and IDP accessible for roadside checks.',
    depositAndForeigners:
      'Because Krabi has a smaller pool of specialist big-bike shops than Chiang Mai or Bangkok, booking ahead during November through April helps secure your preferred model and helmet size.',
    costNote:
      'Rates vary primarily by engine displacement and high-season demand, with multi-day discounts common for week-long coastal stays.',
    licenceAnswer: THAILAND_LICENCE_ANSWER,
    depositAnswer:
      'Krabi rental shops typically ask for a refundable cash deposit and passport verification. Check each shop’s listing conditions to confirm deposit amounts and return hours.',
    foreignersAnswer:
      'Yes, foreigners can rent motorcycles and scooters across Ao Nang and Krabi Town with a passport, valid motorcycle licence, and IDP.',
  },
  'thailand/chiang-rai': {
    ridingOverview:
      'Chiang Rai serves as the northern gateway to the Golden Triangle, Mae Salong tea plantations, and Phu Chi Fa ridge roads. Roads outside the compact city center are quieter than Chiang Mai and wind through dramatic highland scenery.',
    routesAndBikes:
      'Mid-size touring bikes and 150cc to 300cc scooters handle steep mountain climbs toward Doi Tung and Doi Mae Salong far better than underpowered commuter scooters, especially with luggage or a passenger.',
    licenceAndRules:
      'Keep left, watch for early-morning mountain fog in winter months, and carry original licence documents plus your IDP for border-region military and police checkpoints.',
    depositAndForeigners:
      'Confirm whether one-way drop-offs to Chiang Mai are supported if you plan a linear northern itinerary, and always check fuel stops before heading into remote ridge roads.',
    costNote:
      'Daily pricing reflects bike size and touring equipment such as phone mounts or top boxes, with better per-day value on multi-day northern loop hires.',
    licenceAnswer: THAILAND_LICENCE_ANSWER,
    depositAnswer:
      'Shops generally require a refundable cash deposit and passport copy, with larger deposits for touring and adventure motorcycles.',
    foreignersAnswer:
      'Yes, foreigners can rent in Chiang Rai with a passport, motorcycle licence, and IDP. Note that crossing international borders into Laos or Myanmar on a Thai rental bike is normally prohibited.',
  },
  'thailand/kanchanaburi': {
    ridingOverview:
      'Kanchanaburi combines relaxed riverside town riding with scenic western-Thailand highways leading to Erawan Waterfalls, Sai Yok, Hellfire Pass, and Sangkhlaburi. Because national parks and historic sites are widely spaced across the province, a motorcycle is one of the most practical ways to explore on your own schedule.',
    routesAndBikes:
      'A 125cc to 160cc scooter easily covers Erawan, riverside cafes, and nearby temples, while 250cc to 500cc bikes offer stronger brakes and steadier cruising for the long, sweeping mountain highway up Route 323 toward Thong Pha Phum and Sangkhlaburi.',
    licenceAndRules:
      'Traffic keeps left and helmets are legally required for both rider and passenger. Highway 323 carries regional trucks alongside tourist traffic, so pass cautiously on hill climbs, stay alert for wildlife at dawn or dusk, and carry original licence papers for checkpoints near border districts.',
    depositAndForeigners:
      'Verify distance or provincial limits before riding all the way to Sangkhlaburi, inspect brakes, lights, and tire tread before departure, and carry cash for smaller rural fuel stations along mountain stretches.',
    costNote:
      'Scooters are affordable for single-day park trips, while touring motorcycles cost more per day and usually offer discounted multi-day rates for extended western-Thailand itineraries.',
    licenceAnswer: THAILAND_LICENCE_ANSWER,
    depositAnswer:
      'Most Kanchanaburi shops request a refundable cash deposit and a passport copy at pickup; confirm exact deposit amounts, fuel return expectations, and late-return terms in writing before signing.',
    foreignersAnswer:
      'Yes, foreigners can rent motorcycles and scooters in Kanchanaburi using a passport, home motorcycle licence, and matching IDP, and should verify travel insurance coverage before riding highway routes.',
  },
  'spain/barcelona': {
    ridingOverview:
      'Barcelona is one of Europe’s most motorcycle-friendly cities, featuring dedicated street parking bays and smooth urban flow from Eixample to Barceloneta. Beyond the city, coastal curves along Garraf and mountain twists around Montserrat and Montseny are less than an hour away.',
    routesAndBikes:
      'Electric and 125cc scooters excel in urban zones and LEZ (ZBE) low-emission corridors, whereas A2 and full-A sport-tourers and adventure bikes open up Pyrenees, Costa Brava, and Priorat routes.',
    licenceAndRules:
      'Traffic keeps right and helmets are mandatory. Check Spain’s licence equivalence rules carefully: EU B-licence holders with three or more years of experience may ride up to 125cc in Spain, while larger displacements require an A2 or A licence.',
    depositAndForeigners:
      'Barcelona rental shops almost always hold a security deposit via credit card pre-authorization and include mandatory third-party liability insurance, often with optional deductible reduction and top-case add-ons.',
    costNote:
      'Urban scooters are priced for flexible daily or weekend hire, while premium touring and adventure motorcycles vary by engine class, season, and included mileage.',
    licenceAnswer: EU_LICENCE_ANSWER,
    depositAnswer:
      'Most Barcelona shops require a credit card security pre-authorization sized to the motorcycle’s excess/deductible. Debit cards and cash deposits are less widely accepted for larger bikes, so confirm payment terms in advance.',
    foreignersAnswer:
      'Yes, international visitors can rent across Barcelona with a passport or national ID, an accepted motorcycle licence (plus an IDP if issued outside the EU/EEA), and a credit card in the rider’s name.',
  },
  'italy/rome': {
    ridingOverview:
      'Navigating Rome on two wheels lets you move effortlessly between Trastevere, Monti, Testaccio, and panoramic hills while bypassing tight car parking. Outside the ring road, riders quickly reach the Castelli Romani lakes, Tivoli, and the rolling hills of Lazio and Umbria.',
    routesAndBikes:
      'Agility matters on Rome’s sampietrini cobblestones and narrow historic lanes, making 125cc to 300cc scooters ideal inside the city. For multi-day rides toward Tuscany or the Amalfi Coast, mid-size adventure or touring bikes offer superior highway comfort.',
    licenceAndRules:
      'Drive on the right, wear an ECE-certified helmet, and pay close attention to ZTL (Zona a Traffico Limitato) camera signs—some restricted zones permit two-wheelers while pedestrian and historic-core zones do not. Mopeds under 150cc are barred from Italian autostrade.',
    depositAndForeigners:
      'Italian rental agencies operate professionally with credit card deposits, formal damage checklists, and optional theft/collision waivers. Always lock scooters with a disc lock or chain in busy tourist areas.',
    costNote:
      'Pricing scales from city scooters up to Italian and European touring fleets, with stronger demand and higher rates from spring through early autumn.',
    licenceAnswer: EU_LICENCE_ANSWER,
    depositAnswer:
      'Expect a refundable credit card security hold matching the insurance excess, plus photo ID and licence verification at pickup. Ask whether theft protection is included in the base rate.',
    foreignersAnswer:
      'Yes, foreigners can rent scooters and motorcycles in Rome. Non-EU riders should carry a valid home motorcycle licence together with a 1949 or 1968 IDP and a credit card for the security deposit.',
  },
  'greece/athens': {
    ridingOverview:
      'Athens is both a vibrant Mediterranean city for scooter mobility and the main staging point for mainland Peloponnese touring, Delphi mountain roads, and island-hopping ferries from Piraeus and Rafina.',
    routesAndBikes:
      'Compact scooters handle central Athens traffic efficiently, while dual-sport and touring motorcycles excel on coastal highways toward Cape Sounion, Nafplio, Meteora, and island mountain roads.',
    licenceAndRules:
      'Traffic moves on the right and helmets are legally required. Greek limestone asphalt can become notably slick when dry dust or first rainfall coats the surface, so smooth throttle and braking inputs are vital. Confirm ferry transport approval with your shop before boarding islands.',
    depositAndForeigners:
      'Reputable Athens shops provide clear mileage policies, third-party insurance, and optional panniers or phone mounts. Verify minimum age requirements and whether your rental covers mainland-only or island travel.',
    costNote:
      'Scooter hires stay economical year-round, while adventure and touring motorcycle rates peak during the summer riding season and drop for multi-week bookings.',
    licenceAnswer: EU_LICENCE_ANSWER,
    depositAnswer:
      'Most Athens agencies take a refundable credit card pre-authorization as a security deposit, scaling with engine size and selected insurance excess.',
    foreignersAnswer:
      'Yes, foreigners can rent motorcycles and scooters in Athens. EU/UK licences are accepted for matching categories, while non-EU riders generally need a valid motorcycle licence paired with an IDP.',
  },
  'portugal/lisbon': {
    ridingOverview:
      'Lisbon’s steep hills, coastal avenues, and nearby Atlantic vistas make two-wheel travel rewarding both inside the capital and along scenic day loops to Sintra, Cascais, Cabo da Roca, and Setúbal.',
    routesAndBikes:
      'A 125cc to 300cc scooter climbs Lisbon’s cobbled streets comfortably, while mid-size touring and adventure motorcycles are ideal for heading north along the Silver Coast or south into the Alentejo and Algarve.',
    licenceAndRules:
      'Keep right, watch for tram tracks and slick calçada portuguesa stone tiles when damp, and check whether your rental includes a Via Verde transponder for Portugal’s electronic-only motorways.',
    depositAndForeigners:
      'Lisbon shops typically hold a credit card deposit, supply helmets and locks, and require advance approval for crossing into Spain.',
    costNote:
      'Daily prices depend on bike class, touring luggage, and peak summer dates, with multi-day rates offering meaningful savings.',
    licenceAnswer: EU_LICENCE_ANSWER,
    depositAnswer:
      'Expect a refundable credit card hold covering the deductible, along with ID and licence checks at pickup. Ask upfront about electronic toll billing and cross-border fees if riding into Spain.',
    foreignersAnswer:
      'Yes, foreigners can rent in Lisbon with a passport, accepted motorcycle licence (plus an IDP if required for non-EU licences), and a credit card in the primary rider’s name.',
  },
  'vietnam/ho-chi-minh-city': {
    ridingOverview:
      'Ho Chi Minh City (Saigon) is southern Vietnam’s largest hub for both urban scooter hire and cross-country touring fleets. Inside District 1 and surrounding neighborhoods, traffic flows as a steady stream of scooters where predictable lane positioning and calm scanning matter most.',
    routesAndBikes:
      'Semi-automatic and automatic 110cc to 150cc scooters suit daily city commuting and Mekong Delta day rides, while 150cc to 500cc manual and adventure bikes are preferred for long rides north through Dalat, Nha Trang, and the Ho Chi Minh Trail.',
    licenceAndRules:
      'Traffic keeps right, helmets are mandatory, and motorcycles are excluded from major expressways. Carry your original licence documents and vehicle registration card (blue card copy or original per shop policy) whenever riding out of the city.',
    depositAndForeigners:
      'Several Saigon specialists support one-way rentals to Da Nang or Hanoi with luggage transfer and roadside support. Confirm deposit terms, oil-change intervals on multi-week trips, and mechanical support protocols before setting off.',
    costNote:
      'City scooters are inexpensive on weekly or monthly terms, whereas touring motorcycles and one-way cross-country packages carry higher daily rates and drop-off fees.',
    licenceAnswer: VIETNAM_LICENCE_ANSWER,
    depositAnswer:
      'Rental shops in Ho Chi Minh City typically ask for a refundable cash deposit, card hold, or passport deposit depending on bike value and rental length. Compare shop conditions to choose a deposit arrangement you are comfortable with.',
    foreignersAnswer:
      'Yes, foreigners can rent scooters and touring bikes in Ho Chi Minh City. To ride legally and keep travel insurance valid on bikes above 50cc, carry a home motorcycle licence with a 1968 IDP motorcycle endorsement.',
  },
  'vietnam/hanoi': {
    ridingOverview:
      'Hanoi is the launchpad for northern Vietnam’s most celebrated mountain routes, including the Ha Giang Loop, Cao Bang, Ninh Binh, Mai Chau, and Ba Be Lake. Traffic in the Old Quarter is dense and brisk, easing once you cross the Red River bridges into rural highways.',
    routesAndBikes:
      'While scooters handle urban errands and Ninh Binh trips, manual dual-sport and 150cc to 300cc touring bikes are strongly preferred for steep northern passes, variable mountain asphalt, and loaded saddlebags.',
    licenceAndRules:
      'Keep right and wear a quality full-face or open-face helmet suited to highway speeds. Police checkpoints in northern touring provinces actively check for 1968 IDPs with motorcycle endorsements.',
    depositAndForeigners:
      'Inspect brakes, lights, tires, and luggage racks carefully before leaving Hanoi, and ask your shop about emergency breakdown support, spare parts, or one-way drop-off options in central or southern Vietnam.',
    costNote:
      'Daily prices scale from commuter semi-automatics up to dual-sport and adventure bikes, with better daily rates on multi-week northern expeditions.',
    licenceAnswer: VIETNAM_LICENCE_ANSWER,
    depositAnswer:
      'Hanoi shops commonly require a refundable cash or card security deposit alongside a passport copy, with larger deposits for dual-sport and higher-capacity touring models.',
    foreignersAnswer:
      'Yes, foreigners can rent motorcycles across Hanoi. Verify that your home licence and 1968 IDP cover motorcycles over 50cc before starting mountain loops.',
  },
  'vietnam/da-nang': {
    ridingOverview:
      'Da Nang’s wide coastal boulevards, bridges, and direct access to the Hai Van Pass make it one of Vietnam’s easiest and most scenic cities to explore by motorcycle. Riders can combine beach roads, Son Tra Peninsula viewpoints, and historic Hoi An in a single ride.',
    routesAndBikes:
      'Automatic scooters work well for coastal cruising, while semi-automatic or manual bikes are safer on steep descents on Son Tra Peninsula (where automatic scooters are restricted on certain upper slopes) and across the Hai Van Pass toward Hue.',
    licenceAndRules:
      'Traffic keeps right, helmets are mandatory, and coastal winds across bridges and mountain passes can be strong during autumn monsoon months.',
    depositAndForeigners:
      'Da Nang is also a popular midpoint for one-way Vietnam rentals between Hanoi and Ho Chi Minh City. Check whether helmet upgrades, luggage racks, and hotel delivery are included.',
    costNote:
      'Daily rates depend on scooter versus manual touring class and rental duration, with multi-day and one-way options priced separately.',
    licenceAnswer: VIETNAM_LICENCE_ANSWER,
    depositAnswer:
      'Most Da Nang rental shops request a refundable cash deposit and passport copy; touring shops may also accept a card hold for larger bikes.',
    foreignersAnswer:
      'Yes, foreigners can rent motorcycles and scooters in Da Nang. Carry your passport copy, vehicle papers, and valid motorcycle licence with a 1968 IDP for bikes over 50cc.',
  },
  'vietnam/hoi-an': {
    ridingOverview:
      'Renting a scooter or motorcycle in Hoi An opens up quiet rice-paddy lanes, An Bang Beach, Cam Thanh coconut groves, My Son Sanctuary, and coastal day rides up to Da Nang and the Hai Van Pass. Note that the pedestrian Ancient Town core restricts motorized vehicles during set hours.',
    routesAndBikes:
      'Light automatic scooters and semi-automatics suit flat coastal roads and countryside loops, while manual 150cc+ bikes provide better engine braking and climbing control for mountain runs over the Hai Van Pass toward Hue.',
    licenceAndRules:
      'Keep right, respect Ancient Town pedestrian hours by using designated edge parking lots, and wear a properly fastened helmet on both town and highway stretches. Watch for bicycles and farm vehicles on narrow rural dike roads.',
    depositAndForeigners:
      'Many Hoi An shops offer hotel delivery, luggage forwarding, and one-way drop-offs in Da Nang or Hue. Always test brakes, horn, tires, and turn signals and photograph existing marks before departing.',
    costNote:
      'Daily scooter rentals are budget-friendly, with discounts for multi-day or weekly bookings and higher daily rates for manual touring bikes and one-way transfers.',
    licenceAnswer: VIETNAM_LICENCE_ANSWER,
    depositAnswer:
      'Hoi An shops generally ask for a refundable cash deposit or passport verification at pickup; review each shop’s stated rental conditions beforehand to choose your preferred deposit option.',
    foreignersAnswer:
      'Yes, foreigners can rent scooters and motorcycles in Hoi An. To ride legally and maintain travel insurance coverage on bikes over 50cc, carry a valid home motorcycle licence paired with a 1968 IDP.',
  },
  'vietnam/dalat': {
    ridingOverview:
      'Set in Vietnam’s Central Highlands, Dalat features cool mountain air, pine-forested hills, coffee plantations, and sweeping passes connecting Elephant Falls, Pongour Falls, and surrounding highland lakes. Hill grades are steeper than coastal cities, making good braking and tire grip essential.',
    routesAndBikes:
      'Strong 125cc to 150cc scooters handle city climbs and nearby waterfalls cleanly, while manual motorcycles and dual-sports are ideal for descending Prenn, Mimosa, or Ngoan Muc passes toward Mui Ne or Nha Trang with reliable engine braking.',
    licenceAndRules:
      'Drive on the right, pack a rain jacket and warm layer for cool misty highland afternoons, and watch for damp pine needles and wet red clay on shaded mountain curves. Avoid long unlit pass descents after nightfall.',
    depositAndForeigners:
      'Check tire tread, brake feel, and headlight alignment before leaving town, especially if riding early in the morning when fog can roll across highland ridges. Confirm whether one-way drop-offs to coastal hubs are available.',
    costNote:
      'Pricing reflects scooter versus manual touring motorcycle class and rental duration, with multi-day Central Highlands itineraries offering lower daily averages.',
    licenceAnswer: VIETNAM_LICENCE_ANSWER,
    depositAnswer:
      'Dalat rental shops typically ask for a refundable cash deposit and a passport copy at pickup; manual touring and dual-sport models generally carry higher deposits than city scooters.',
    foreignersAnswer:
      'Yes, foreigners can rent motorcycles and scooters in Dalat. Carry your passport copy, vehicle registration papers, and a valid motorcycle licence with a 1968 IDP for engines over 50cc.',
  },
  'cambodia/siem-reap': {
    ridingOverview:
      'Siem Reap gives riders relaxed access to countryside villages, Kulen Mountain, Tonle Sap approaches, and longer Cambodian dirt or tarmac loops. Before riding near the Angkor Archaeological Park circuit, check current local temple-zone vehicle regulations and parking rules.',
    routesAndBikes:
      'Automatic scooters suit central town errands and paved regional roads, while 150cc to 250cc dual-sport bikes open up red-earth countryside tracks and multi-day rides toward Battambang, Koh Ker, or Preah Vihear.',
    licenceAndRules:
      'Traffic keeps right and helmets are mandatory. Road surfaces outside central Siem Reap can shift rapidly from smooth tarmac to loose gravel, sand, or deep potholes—especially during the wet season—so keep speeds conservative and carry drinking water.',
    depositAndForeigners:
      'Confirm whether off-road riding and cross-province travel are covered by your rental agreement, photograph existing wear at pickup, and inspect tires, chains, and lights carefully before heading into rural districts.',
    costNote:
      'Scooters are economical for local sightseeing, while well-maintained dual-sport and adventure motorcycles command higher daily rates with multi-day tiered savings.',
    licenceAnswer:
      'Under Cambodian law, motorcycles over 125cc require a valid motorcycle licence (paired with an International Driving Permit or local Cambodian licence), while smaller scooters still require riders to follow local traffic rules and satisfy travel-insurance licence conditions.',
    depositAnswer:
      'Siem Reap shops commonly request a refundable cash deposit or card authorization plus passport verification; dual-sport fleets generally carry higher deposits than city scooters.',
    foreignersAnswer:
      'Yes, foreigners routinely rent scooters and dual-sport motorcycles in Siem Reap. Verify your licence class, travel insurance coverage, and permitted riding zones with the shop before pickup.',
  },
  'nepal/kathmandu': {
    ridingOverview:
      'Kathmandu is the classic starting point for Himalayan motorcycle expeditions to Pokhara, Lower and Upper Mustang, Manang, Nagarkot, and the Kathmandu Valley rim. Busy urban ring roads quickly give way to dramatic mountain highways and high-altitude gravel tracks.',
    routesAndBikes:
      'Classic single-cylinder tourers and rugged 250cc to 450cc dual-sport or adventure bikes are the standard choice for Nepal’s mixed tarmac, loose stone, and stream crossings, whereas scooters are best kept to Kathmandu Valley sightseeing.',
    licenceAndRules:
      'Traffic keeps left and helmets are mandatory. Mountain highways experience monsoon landslides, dusty dry-season roadworks, and slow-moving buses on narrow climbs—allow generous daily riding buffers and avoid riding mountain highways after dark.',
    depositAndForeigners:
      'Specialist Kathmandu workshops often provide pannier racks, spare tubes, basic toolkits, and up-to-date road reports. Confirm trekking-area permits (such as ACAP or TIMS where applicable) and out-of-valley breakdown recovery terms before departing.',
    costNote:
      'Daily rates depend on motorcycle model, luggage or gear inclusions, and peak spring/autumn riding seasons, with multi-week expedition discounts commonly available.',
    licenceAnswer:
      'Foreign riders need a valid home motorcycle licence accompanied by an International Driving Permit (IDP) with a motorcycle endorsement to ride legally in Nepal and keep travel insurance valid.',
    depositAnswer:
      'Kathmandu rental shops typically require a refundable cash deposit, credit card hold, or passport arrangement depending on the motorcycle tier and expedition length. Confirm exact refund terms in writing.',
    foreignersAnswer:
      'Yes, foreigners can rent motorcycles across Thamel and central Kathmandu. Bring your passport, motorcycle licence, IDP, and travel insurance that explicitly covers high-altitude motorcycle touring.',
  },
  'indonesia/bali': {
    ridingOverview:
      'A scooter or motorcycle is the primary way to get around Bali, connecting Canggu, Seminyak, Ubud, Uluwatu, and quieter north and east coast roads around Sidemen, Amed, and Kintamani. Narrow lanes and heavy southern traffic reward patient, defensive riding.',
    routesAndBikes:
      '125cc to 160cc automatic scooters fit narrow shortcuts and coastal traffic easily, while 250cc+ scooters and dual-sport bikes add comfort for mountain climbs up to Bedugul, Kintamani, or Munduk.',
    licenceAndRules:
      'Traffic moves on the left and helmets are mandatory. Police checkpoints in tourist areas frequently verify International Driving Permits with a motorcycle endorsement, and vehicle registration (STNK) must stay with the bike.',
    depositAndForeigners:
      'Check brakes, horn, and tire tread before accepting delivery, and never leave your original passport if a shop offers a cash deposit or verified copy alternative.',
    costNote:
      'Scooter rentals offer very competitive weekly and monthly pricing, while maxi-scooters and larger manual motorcycles sit in higher daily tiers.',
    licenceAnswer:
      'Foreign riders need a valid home motorcycle licence paired with a 1949 or 1968 International Driving Permit (IDP) bearing a motorcycle endorsement—or a valid Indonesian SIM C licence.',
    depositAnswer:
      'Many Bali rental providers accept a refundable cash deposit and passport photo/copy rather than holding an original passport, though terms vary by bike value and shop.',
    foreignersAnswer:
      'Yes, foreigners can rent scooters and motorcycles across Bali. Carry your STNK registration card, motorcycle licence, and IDP at all times, and confirm your travel insurance covers two-wheel riding in Indonesia.',
  },
  'indonesia/lombok': {
    ridingOverview:
      'Lombok offers noticeably quieter, smoother highways than Bali, linking Kuta Lombok’s south-coast surf bays, Senggigi, Tetebatu rice terraces, and the dramatic mountain passes around Mount Rinjani and Sembalun. Exploring on two wheels gives you easy access to secluded coves that public transport rarely reaches.',
    routesAndBikes:
      'Automatic 125cc to 160cc scooters handle coastal bays and surf-rack rides comfortably, while dual-sport or 250cc bikes provide stronger suspension and braking for steep highland climbs around Sembalun and rougher beach access tracks.',
    licenceAndRules:
      'Traffic moves on the left and helmets are mandatory across the island. Expect stray livestock, unlit rural roads after sunset, and sudden sand or gravel patches near southern beach turnoffs—carry your vehicle registration (STNK) and original licence documents whenever riding.',
    depositAndForeigners:
      'Verify whether surf racks, phone mounts, rain ponchos, and two well-fitting helmets are included in the rental rate. Photograph existing bodywork marks at delivery and top up fuel before heading into northern mountain loops.',
    costNote:
      'Rates vary by scooter size, trail or manual class, and length of stay, with multi-day, weekly, and monthly discounts widely offered across Kuta and Senggigi.',
    licenceAnswer:
      'Foreign riders need a valid home motorcycle licence plus a 1949 or 1968 International Driving Permit (IDP) with a motorcycle endorsement—or a valid Indonesian SIM C licence—to ride legally and keep travel insurance valid.',
    depositAnswer:
      'Most Lombok rental shops accept a refundable cash deposit and a passport photo or copy rather than holding your original passport; confirm exact security terms and fuel expectations before pickup.',
    foreignersAnswer:
      'Yes, foreigners can easily rent scooters and motorcycles in Kuta Lombok, Senggigi, and Mataram by presenting a passport, valid motorcycle licence, and matching IDP.',
  },
  'philippines/cebu': {
    ridingOverview:
      'Renting a motorcycle in Cebu lets riders escape metro congestion toward the scenic Transcentral Highway, Moalboal, Kawasan Falls, Oslob, and northern coastal towns. Highway scenery is rewarding, though provincial roads mix buses, tricycles, and busy town centers that demand attentive riding.',
    routesAndBikes:
      'Automatic 125cc to 160cc scooters handle city-to-coast hops cleanly, while 250cc to 500cc bikes offer smoother passing power and braking stability on long coastal stretches and steep crossings over Cebu’s central mountain spine.',
    licenceAndRules:
      'Traffic keeps right and helmets are mandatory under Philippine law. Note that motorcycles under 400cc are barred from expressway lanes governed by national big-bike displacement rules, so follow posted bridge and expressway signage carefully.',
    depositAndForeigners:
      'Confirm whether inter-island RoRo ferry crossings (such as to Bohol, Siquijor, or Negros) are permitted under your rental contract, and inspect brakes, headlights, and tire tread thoroughly before mountain descents.',
    costNote:
      'Commuter scooters sit at the entry price tier, while expressway-legal 400cc+ motorcycles carry higher daily rates, stricter experience checks, and larger deposits.',
    licenceAnswer:
      'Foreign visitors may drive in the Philippines for up to 90 days from arrival using a valid foreign motorcycle licence (in English, or accompanied by an official English translation or IDP). Stays beyond 90 days require conversion to a Philippine licence.',
    depositAnswer:
      'Cebu rental shops typically require a refundable cash deposit alongside a government ID or passport copy, with larger deposits and formal inspection sheets for big bikes.',
    foreignersAnswer:
      'Yes, foreigners can rent motorcycles and scooters in Cebu with a valid passport and foreign motorcycle licence within the 90-day visitor window; verify travel insurance displacement limits before riding.',
  },
  'philippines/siargao': {
    ridingOverview:
      'Siargao is built for unhurried island riding along palm-lined concrete roads connecting General Luna, Cloud 9, Pacifico, Burgos, Alegria, and Magpupungko Rock Pools. Traffic is light outside General Luna, making two-wheel travel the default way to reach surf breaks and lagoons across the island.',
    routesAndBikes:
      'Automatic 125cc to 160cc scooters—frequently fitted with side surf racks—are the island standard for beach hops and full-island loops, while light dual-sports add extra suspension comfort on unpaved coastal spur tracks.',
    licenceAndRules:
      'Keep right, wear a fastened helmet, and stay alert for wet concrete patches after tropical showers, stray dogs, sand near beach turnoffs, and unlit stretches along the Tourism Road after dusk.',
    depositAndForeigners:
      'Inspect tires, brake levers, headlights, and surf-rack bolts carefully at pickup, take quick walk-around photos, and refuel in General Luna or Dapa before heading north toward Pacifico and Burgos where stations are sparser.',
    costNote:
      'Daily scooter pricing is straightforward across General Luna, with lower per-day rates offered for week-long and monthly surf stays; surf racks are often included or available for a small fee.',
    licenceAnswer:
      'Foreign visitors can legally ride in the Philippines for up to 90 days from arrival using a valid foreign motorcycle licence (in English, or paired with an International Driving Permit or official translation).',
    depositAnswer:
      'Most Siargao shops request a refundable cash deposit and a passport or ID copy at pickup; confirm upfront whether helmets, a surf rack, and island-wide pickup support are included.',
    foreignersAnswer:
      'Yes, foreigners routinely rent scooters in General Luna and across Siargao with a valid foreign motorcycle licence and passport. Always double-check that your travel insurance covers scooter riding.',
  },
  'colombia/medellin': {
    ridingOverview:
      'Medellín sits in the Aburrá Valley surrounded by winding Andean mountain roads leading to Guatapé, Santa Elena, Jardín, and the Coffee Axis (Eje Cafetero). Cool highland temperatures, green valleys, and dramatic elevation changes make Antioquia one of South America’s premier riding regions.',
    routesAndBikes:
      'Dual-sport and adventure motorcycles (200cc to 800cc) shine on Antioquia’s steep mountain switchbacks and occasional rural unpaved stretches, while nimble street bikes handle valley commuting efficiently.',
    licenceAndRules:
      'Traffic keeps right, helmets are mandatory, and motorcycles in Medellín must respect local Pico y Placa restriction days where applicable. Confirm that your rental carries valid SOAT mandatory insurance and current technical inspection papers before departing.',
    depositAndForeigners:
      'Pack warm layers and rain gear—mountain passes chill quickly and afternoon showers are common—and clarify daily mileage allowances, luggage rack availability, and roadside recovery coverage with your rental provider.',
    costNote:
      'Daily pricing scales from light dual-sports up to full adventure touring motorcycles, with multi-day discounts common for week-long Coffee Axis and Andean circuits.',
    licenceAnswer:
      'Foreign visitors can ride in Colombia for the duration of their tourist stay using a valid foreign motorcycle licence; carrying an International Driving Permit (IDP) alongside your home licence is recommended for roadside checks.',
    depositAnswer:
      'Medellín shops typically require a refundable credit card hold or cash security deposit scaled to the motorcycle’s value, plus passport verification and a signed inspection checklist.',
    foreignersAnswer:
      'Yes, foreigners can rent motorcycles in Medellín with a passport, valid home motorcycle licence, and security deposit. Always verify SOAT coverage and any optional collision damage waiver before departing.',
  },
  'peru/cusco': {
    ridingOverview:
      'Cusco is the premier Andean base for riding through the Sacred Valley, Pisac, Ollantaytambo, Maras, Moray, and high-altitude passes toward Puno, Lake Titicaca, or Arequipa. Crisp mountain air, sweeping paved highways, and scenic dirt side tracks create unforgettable touring.',
    routesAndBikes:
      'Fuel-injected 250cc to 650cc dual-sport and adventure motorcycles handle high elevations (above 3,300 meters) and mixed asphalt-to-gravel terrain far more reliably than carbureted bikes or small urban scooters.',
    licenceAndRules:
      'Drive on the right, acclimatize to Cusco’s altitude before tackling long mountain stages, and stay alert for sudden weather shifts, livestock, and heavy trucks on narrow Andean passes. Ensure valid SOAT insurance papers stay in the motorcycle’s document pouch.',
    depositAndForeigners:
      'Confirm whether unpaved routes, aluminum panniers, heated or cold-weather riding gear, and backup tools are included, and check roadside assistance boundaries outside the Sacred Valley before signing.',
    costNote:
      'Adventure and dual-sport rentals are priced per day with better value on multi-day bookings for Sacred Valley and southern Peru touring loops.',
    licenceAnswer:
      'Foreign tourists may ride in Peru with a valid home motorcycle licence paired with an International Driving Permit (IDP) covering the motorcycle category for the duration of their tourist stay.',
    depositAnswer:
      'Cusco rental shops generally take a refundable credit card pre-authorization or cash deposit proportional to the motorcycle’s insurance deductible, alongside passport and licence verification.',
    foreignersAnswer:
      'Yes, foreigners can rent motorcycles in Cusco by presenting a passport, valid motorcycle licence, IDP, and security deposit, and should confirm high-altitude motorcycle coverage in their travel insurance.',
  },
};

export const BESPOKE_CITY_KEYS = Object.freeze(Object.keys(BESPOKE_CITY_SEEDS));

/**
 * Returns server-rendered city editorial copy + visible FAQ items (300–500 words).
 * Uses reviewed evergreen guides for the top 25 destinations and a factual template fallback elsewhere.
 */
export function getCityGuideContent(params: {
  cityName: string;
  countryName: string;
  citySlug: string;
  countrySlug: string;
  metrics: CityGuideMetrics;
}): CityGuideContent {
  const { cityName, countryName, citySlug, countrySlug, metrics } = params;
  const key = normalizeSlugKey(countrySlug, citySlug);
  const seed = BESPOKE_CITY_SEEDS[key];
  const liveSummary = buildLiveMetricsSummary(cityName, countryName, metrics);

  if (seed) {
    return {
      isBespoke: true,
      heading: `Motorcycle Rental Guide for ${cityName}, ${countryName}`,
      intro: `${liveSummary} ${seed.ridingOverview}`,
      sections: [
        {
          heading: `Choosing a Bike & Riding in ${cityName}`,
          paragraphs: [seed.routesAndBikes],
        },
        {
          heading: `Licences, Deposits & Practical Tips`,
          paragraphs: [seed.licenceAndRules, seed.depositAndForeigners],
        },
      ],
      faqs: [
        {
          question: `How much does it cost to rent a motorcycle in ${cityName}?`,
          answer: buildLiveCostAnswer(cityName, metrics, seed.costNote),
        },
        {
          question: `What licence do I need to rent a motorcycle in ${cityName}?`,
          answer: seed.licenceAnswer,
        },
        {
          question: `Do motorcycle rental shops in ${cityName} require a deposit or passport?`,
          answer: seed.depositAnswer,
        },
        {
          question: `Can foreigners rent a motorcycle in ${cityName}?`,
          answer: seed.foreignersAnswer,
        },
      ],
    };
  }

  const fallbackCostNote = `Daily prices in ${cityName} depend on engine displacement, model year, season, and rental length—weekly and monthly hires often lower the per-day cost compared with single-day rentals.`;

  return {
    isBespoke: false,
    heading: `Motorcycle Rental Guide for ${cityName}, ${countryName}`,
    intro: `${liveSummary} Comparing local shops side by side helps you match the right scooter, commuter, or touring motorcycle to local road conditions, distance plans, and luggage needs.`,
    sections: [
      {
        heading: `Choosing the Right Motorcycle in ${cityName}`,
        paragraphs: [
          `Before booking in ${cityName}, match engine size to where you plan to ride. Light automatic scooters are practical for short urban trips and narrow streets, while mid-size and touring motorcycles offer better stability, braking, and comfort on regional highways or hilly routes outside the city.`,
        ],
      },
      {
        heading: `Documents, Deposits & Pickup Checks`,
        paragraphs: [
          `Confirm local licensing rules for ${countryName} before traveling—riders generally need a valid home motorcycle licence matching the bike’s engine category, often paired with an International Driving Permit (IDP). At pickup, inspect tires, brakes, lights, and existing cosmetic marks, take walk-around photos, and clarify mileage limits, fuel policies, and roadside assistance directly with the rental shop.`,
        ],
      },
    ],
    faqs: [
      {
        question: `How much does it cost to rent a motorcycle in ${cityName}?`,
        answer: buildLiveCostAnswer(cityName, metrics, fallbackCostNote),
      },
      {
        question: `What licence do I need to rent a motorcycle in ${cityName}?`,
        answer: `Most shops in ${cityName}, ${countryName} require a valid home motorcycle licence covering the displacement you plan to ride, and foreign visitors typically also need an International Driving Permit (IDP). Always confirm exact licence requirements with the shop and your travel insurer before booking.`,
      },
      {
        question: `Do motorcycle rental shops in ${cityName} require a deposit or passport?`,
        answer: `Rental shops in ${cityName} commonly require a refundable security deposit via cash or credit card hold alongside ID or passport verification. Deposit amounts vary by motorcycle class, so review each shop’s listed rental conditions before pickup.`,
      },
      {
        question: `Can foreigners rent a motorcycle in ${cityName}?`,
        answer: `Yes, international travelers can generally rent motorcycles in ${cityName}, ${countryName} by presenting a passport, valid motorcycle licence, IDP where required, and the shop’s security deposit. Always check local helmet laws and verify motorcycle coverage in your travel insurance policy.`,
      },
    ],
  };
}
