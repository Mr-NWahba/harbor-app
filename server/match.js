// Decides what a job is (function, region, workplace) and whether it matches
// one of the user's role types. Everything here works from the job's title and
// location text only. No outside service is involved.

// The starting role types. The user edits these in Settings.
export const DEFAULT_SEARCH = {
  types: [
    {
      name: "Partnerships leadership",
      on: true,
      include: ["partner", "partners", "partnership", "partnerships", "alliances", "channel", "channels", "ecosystem", "co-sell", "systems integrator", "systems integrators", "gsi"],
      also: [],
      exclude: ["engineer", "engineering", "marketing", "talent partner", "people partner", "business partner", "design partner", "finance partner", "recruiting", "legal", "counsel", "solutions architect", "support", "employee relations", "specialist", "enablement", "coordinator", "associate", "delivery"],
    },
    {
      name: "Regional sales leadership",
      on: true,
      include: ["sales", "revenue", "go-to-market", "gtm"],
      also: ["head of", "vp", "vice president", "director", "regional", "rvp", "avp", "chief", "cro", "general manager"],
      exclude: ["engineer", "engineering", "operations", "ops", "enablement", "development representative", "recruiter", "compensation", "analyst", "marketing", "partner", "partnerships", "recruiting", "accounting", "accountant", "strategy", "finance", "counsel"],
    },
    {
      name: "Senior individual seller",
      on: true,
      include: ["strategic account executive", "enterprise account executive", "principal account executive", "strategic account director", "global account director", "majors", "named account executive"],
      also: [],
      exclude: [],
    },
    {
      name: "General manager",
      on: true,
      include: ["general manager", "country manager", "managing director", "head of north america", "head of americas", "head of us", "head of emea", "head of europe"],
      also: [],
      exclude: ["assistant", "office of", "marketing", "research", "recruiting", "operations"],
    },
  ],
  exclude: ["intern", "internship", "apprentice", "graduate", "junior", "assistant", "working student"],
  regions: { us: true, europe: true, remote: true, other: false },
};

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// True when the text contains the term as whole words ("partner" does not hit "partnership").
export function hasTerm(text, term) {
  const t = String(term || "").toLowerCase().trim();
  if (!t) return false;
  return new RegExp("(^|[^a-z0-9])" + escapeRe(t) + "($|[^a-z0-9])").test(String(text || "").toLowerCase());
}
const hasAny = (text, terms) => (terms || []).some((t) => hasTerm(text, t));

const US_STATES = "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC";
const US_STATE_RE = new RegExp("(,|-|\\(|^)\\s*(" + US_STATES + ")(\\b|$)");
const US_TERMS = ["united states", "usa", "u.s.", "u.s", "us", "north america", "americas", "amer", "san francisco", "sf", "bay area", "new york", "nyc", "chicago", "austin", "seattle", "boston", "los angeles", "denver", "atlanta", "washington", "miami", "dallas", "houston", "palo alto", "mountain view", "san jose", "san mateo", "sunnyvale", "santa clara", "menlo park", "redwood city", "cupertino", "san diego", "philadelphia", "phoenix", "portland", "pittsburgh", "detroit", "minneapolis", "nashville", "raleigh", "salt lake city", "brooklyn", "costa mesa", "california", "texas", "florida", "illinois", "massachusetts", "colorado", "georgia", "virginia", "east coast", "west coast"];
const EU_TERMS = ["gbr", "deu", "fra", "esp", "ita", "nld", "irl", "swe", "che", "pol", "lux", "bel", "aut", "prt", "dnk", "nor", "fin", "cze", "rou", "hun", "grc", "europe", "emea", "eu", "uk", "u.k.", "united kingdom", "england", "scotland", "ireland", "germany", "france", "netherlands", "spain", "italy", "sweden", "denmark", "norway", "finland", "switzerland", "belgium", "austria", "poland", "portugal", "estonia", "latvia", "lithuania", "czech republic", "czechia", "hungary", "romania", "greece", "luxembourg", "iceland", "croatia", "bulgaria", "dach", "nordics", "benelux", "london", "berlin", "paris", "amsterdam", "munich", "dublin", "stockholm", "zurich", "madrid", "barcelona", "copenhagen", "lisbon", "vienna", "brussels", "helsinki", "oslo", "warsaw", "prague", "hamburg", "cologne", "frankfurt", "milan", "rome", "geneva", "lausanne", "tallinn", "vilnius", "manchester", "edinburgh", "oxford", "antwerp", "ghent", "rotterdam", "gothenburg", "freiburg"];

// Which parts of the world a location text covers: any of "us", "europe", "remote", "other".
export function regionsOf(location) {
  const raw = String(location || "");
  const text = raw.toLowerCase();
  const out = [];
  if (US_STATE_RE.test(raw) || hasAny(text, US_TERMS)) out.push("us");
  if (hasAny(text, EU_TERMS)) out.push("europe");
  if (!out.length) out.push(/remote|anywhere|worldwide|global/.test(text) ? "remote" : "other");
  return out;
}

export function workplaceOf(given, location, isRemote) {
  const g = String(given || "").toLowerCase().replace(/[^a-z]/g, "");
  if (g === "remote" || isRemote === true) return "Remote";
  if (g === "hybrid") return "Hybrid";
  if (g === "onsite") return "Onsite";
  const text = String(location || "").toLowerCase();
  if (/hybrid/.test(text)) return "Hybrid";
  if (/remote/.test(text)) return "Remote";
  return "";
}

const FUNCTIONS = [
  ["Partnerships", ["partner", "partners", "partnership", "partnerships", "alliances", "channel", "ecosystem", "business development"]],
  ["Customer Success", ["customer success", "customer support", "support", "implementation", "onboarding", "customer experience", "account manager"]],
  ["Sales", ["sales", "account executive", "revenue", "gtm", "go-to-market", "solutions consultant", "sdr", "bdr", "seller", "account director"]],
  ["Marketing", ["marketing", "brand", "content", "communications", "growth", "community", "events", "pr"]],
  ["Recruiting & HR", ["recruiter", "recruiting", "talent", "people", "hr", "human resources"]],
  ["Design", ["designer", "design", "ux", "ui"]],
  ["Product", ["product manager", "product", "program manager"]],
  ["Engineering", ["engineer", "engineering", "developer", "technical staff", "research", "researcher", "scientist", "architect", "devops", "sre", "data", "machine learning", "ml", "security"]],
  ["Finance", ["finance", "financial", "accounting", "accountant", "controller", "tax", "treasury"]],
  ["Legal", ["legal", "counsel", "compliance", "paralegal", "policy"]],
  ["Operations", ["operations", "ops", "chief of staff", "strategy", "general manager", "office", "workplace", "supply chain", "logistics"]],
];
export function functionOf(title, department) {
  // An engineer on a sales team is still an engineer, except the customer-facing kinds.
  if (hasAny(title, ["engineer", "engineering", "developer", "scientist"]) && !hasAny(title, ["sales engineer", "solutions engineer", "sales engineering", "solutions engineering"])) return "Engineering";
  for (const [name, terms] of FUNCTIONS) if (hasAny(title, terms)) return name;
  for (const [name, terms] of FUNCTIONS) if (hasAny(department, terms)) return name;
  return "Other";
}

// The name of the first active role type this job matches, or "" for none.
export function matchType(job, cfg) {
  const c = cfg || DEFAULT_SEARCH;
  const title = String(job.title || "").toLowerCase();
  if (hasAny(title, c.exclude)) return "";
  const allowed = c.regions || {};
  if (!(job.regions || []).some((r) => allowed[r])) return "";
  for (const t of c.types || []) {
    if (!t.on || !t.name) continue;
    if (!hasAny(title, t.include)) continue;
    if ((t.also || []).length && !hasAny(title, t.also)) continue;
    if (hasAny(title, t.exclude)) continue;
    return t.name;
  }
  return "";
}

// ---- Places: which US state or European country a role is in (for the map) ----
const STATE_NAMES = { AL: "alabama", AK: "alaska", AZ: "arizona", AR: "arkansas", CA: "california", CO: "colorado", CT: "connecticut", DE: "delaware", FL: "florida", GA: "georgia", HI: "hawaii", ID: "idaho", IL: "illinois", IN: "indiana", IA: "iowa", KS: "kansas", KY: "kentucky", LA: "louisiana", ME: "maine", MD: "maryland", MA: "massachusetts", MI: "michigan", MN: "minnesota", MS: "mississippi", MO: "missouri", MT: "montana", NE: "nebraska", NV: "nevada", NH: "new hampshire", NJ: "new jersey", NM: "new mexico", NY: "new york", NC: "north carolina", ND: "north dakota", OH: "ohio", OK: "oklahoma", OR: "oregon", PA: "pennsylvania", RI: "rhode island", SC: "south carolina", SD: "south dakota", TN: "tennessee", TX: "texas", UT: "utah", VT: "vermont", VA: "virginia", WA: "washington state", WV: "west virginia", WI: "wisconsin", WY: "wyoming", DC: "district of columbia" };
const STATE_CITIES = {
  CA: ["san francisco", "sf", "bay area", "los angeles", "san diego", "palo alto", "mountain view", "san jose", "san mateo", "sunnyvale", "santa clara", "menlo park", "redwood city", "cupertino", "oakland", "irvine", "costa mesa", "santa monica", "sacramento", "south san francisco", "foster city", "el segundo"],
  NY: ["new york city", "nyc", "brooklyn", "manhattan"], IL: ["chicago"], TX: ["austin", "dallas", "houston", "san antonio", "plano", "fort worth"],
  WA: ["seattle", "bellevue", "redmond", "kirkland"], MA: ["boston", "cambridge, ma", "somerville"], CO: ["denver", "boulder"], GA: ["atlanta"],
  FL: ["miami", "tampa", "orlando", "jacksonville"], DC: ["washington, dc", "washington dc", "washington d.c.", "washington, d.c."], PA: ["philadelphia", "pittsburgh"],
  AZ: ["phoenix", "scottsdale", "tempe"], OR: ["portland, or", "portland"], MI: ["detroit", "ann arbor"], MN: ["minneapolis"], TN: ["nashville", "memphis"],
  NC: ["raleigh", "charlotte", "durham"], UT: ["salt lake city", "lehi"], NV: ["las vegas", "reno"], OH: ["columbus", "cincinnati", "cleveland"], MO: ["st. louis", "kansas city"],
  VA: ["arlington", "reston", "mclean"], NJ: ["jersey city", "newark"], IN: ["indianapolis"], WI: ["madison", "milwaukee"], MD: ["baltimore", "bethesda"],
};
const COUNTRIES = {
  GB: ["gbr", "united kingdom", "uk", "u.k.", "england", "scotland", "wales", "northern ireland", "great britain", "london", "manchester", "edinburgh", "cambridge, uk", "oxford", "bristol", "leeds", "birmingham, uk", "glasgow", "belfast", "cardiff"],
  IE: ["irl", "ireland", "dublin", "cork", "galway"], DE: ["deu", "germany", "deutschland", "berlin", "munich", "münchen", "hamburg", "cologne", "köln", "frankfurt", "stuttgart", "düsseldorf", "dusseldorf", "freiburg", "leipzig"],
  FR: ["fra", "france", "paris", "lyon", "toulouse", "marseille", "bordeaux", "nantes", "lille"], NL: ["nld", "netherlands", "the netherlands", "amsterdam", "rotterdam", "utrecht", "eindhoven", "the hague"],
  ES: ["esp", "spain", "madrid", "barcelona", "valencia", "malaga", "málaga", "seville", "catalonia"], IT: ["ita", "italy", "milan", "milano", "rome", "roma", "turin", "bologna"],
  SE: ["swe", "sweden", "stockholm", "gothenburg", "malmö", "malmo"], DK: ["dnk", "denmark", "copenhagen", "aarhus"], NO: ["nor", "norway", "oslo", "bergen"], FI: ["fin", "finland", "helsinki", "espoo"],
  CH: ["che", "switzerland", "zurich", "zürich", "geneva", "lausanne", "basel", "bern", "zug"], BE: ["bel", "belgium", "brussels", "antwerp", "ghent"], AT: ["aut", "austria", "vienna", "wien"],
  PL: ["pol", "poland", "warsaw", "krakow", "kraków", "wroclaw", "wrocław", "gdansk"], PT: ["prt", "portugal", "lisbon", "lisboa", "porto"], EE: ["estonia", "tallinn"], LV: ["latvia", "riga"],
  LT: ["lithuania", "vilnius", "kaunas"], CZ: ["cze", "czech republic", "czechia", "prague", "brno"], HU: ["hun", "hungary", "budapest"], RO: ["rou", "romania", "bucharest", "cluj"],
  GR: ["grc", "greece", "athens"], LU: ["lux", "luxembourg"], IS: ["iceland", "reykjavik"], HR: ["croatia", "zagreb"], BG: ["bulgaria", "sofia"], SK: ["slovakia", "bratislava"],
  SI: ["slovenia", "ljubljana"], RS: ["serbia", "belgrade"], UA: ["ukraine", "kyiv", "lviv"], CY: ["cyprus", "nicosia", "limassol"], MT: ["malta"],
};
const anyOf = (terms) => new RegExp("(^|[^a-z0-9])(" + terms.map(escapeRe).join("|") + ")($|[^a-z0-9])");
const STATE_ABBR = new RegExp("(,|-|\\(|^|/|\\|)\\s*(" + US_STATES + ")(?![A-Za-z])", "g");
const PLACE_RULES = [
  ...Object.keys(STATE_NAMES).map((st) => ["US-" + st, anyOf([STATE_NAMES[st], ...(STATE_CITIES[st] || [])])]),
  ...Object.entries(COUNTRIES).map(([cc, terms]) => [cc, anyOf(terms)]),
];
const WA_STATE = anyOf(["washington"]);

// Place codes for a location text: "US-CA", "GB", ... A role in the US or Europe with no
// state or country named gets "US" or "EU", so it still counts somewhere.
export function placesOf(location, regions = regionsOf(location)) {
  const raw = String(location || ""), text = raw.toLowerCase();
  const out = new Set();
  for (const [code, re] of PLACE_RULES) if (re.test(text)) out.add(code);
  if (regions.includes("us")) {
    for (const m of raw.matchAll(STATE_ABBR)) out.add("US-" + m[2]);
    // "Washington" alone means the state unless DC is named.
    if (WA_STATE.test(text) && !out.has("US-DC")) out.add("US-WA");
    if (![...out].some((c) => c.startsWith("US-"))) out.add("US");
  } else for (const c of [...out]) if (c.startsWith("US-")) out.delete(c);
  if (regions.includes("europe")) {
    if (![...out].some((c) => !c.startsWith("US"))) out.add("EU");
  } else for (const c of [...out]) if (!c.startsWith("US")) out.delete(c);
  return [...out];
}

// ---- Seniority, from the job title ----
export const LEVELS = ["C-level", "VP", "Head", "Director", "Manager", "Individual"];
const LEVEL_RULES = [
  ["C-level", /(^|[^a-z])(chief|ceo|cro|coo|cmo|cto|cfo|cpo|president)($|[^a-z])/],
  ["VP", /(^|[^a-z])(vp|svp|evp|rvp|avp|gvp|vice president)($|[^a-z])/],
  ["Head", /(^|[^a-z])(head of|head,|global head|general manager|managing director|country manager|gm)($|[^a-z])/],
  ["Director", /(^|[^a-z])(director)($|[^a-z])/],
];
// "Account manager" and similar are individual roles despite the word manager.
const NOT_PEOPLE_MANAGER = /(account|development|enablement|operations|partner|partnerships|product|program|project|success|customer|community|channel|alliance|alliances|territory|relationship|engagement|marketing|campaign|content|social media|office|case|category|brand|event|events|deal|renewals?|delivery|implementation|practice|client|portfolio|solutions?) manager/;
export function levelOf(title) {
  const t = String(title || "").toLowerCase();
  if (/vice president/.test(t)) return "VP"; // before "president"
  for (const [name, re] of LEVEL_RULES) if (re.test(t)) return name;
  if (/(^|[^a-z])manager($|[^a-z])/.test(t) && !NOT_PEOPLE_MANAGER.test(t)) return "Manager";
  return "Individual";
}

// The first pay figure in a compensation text, as a whole number: "$182K - $334K" -> 182000.
export function payOf(comp) {
  const m = String(comp || "").replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(k|m)?/i);
  if (!m) return 0;
  let n = Number(m[1]);
  if (/k/i.test(m[2] || "")) n *= 1000;
  else if (/m/i.test(m[2] || "")) n *= 1000000;
  else if (n < 1000 && /\d\s*k/i.test(comp)) n *= 1000; // a range such as "82-111k"
  return n >= 20000 && n <= 5000000 ? Math.round(n) : 0; // ignore hourly rates and stray numbers
}
