// Works out whether a job's location text is in the United States, and where.
// Job boards write locations every way ("Austin, TX", "New York, New York,
// United States", "Remote - US", "San Francisco"), so this reads them
// defensively and rejects anything that looks foreign.

const STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
  CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas',
  KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts',
  MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico',
  NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma',
  OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota',
  TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
  WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming'
};

const NAME_TO_CODE = Object.fromEntries(Object.entries(STATES).map(([code, name]) => [name.toLowerCase(), code]));
NAME_TO_CODE['washington dc'] = 'DC';
NAME_TO_CODE['washington d.c.'] = 'DC';

// Two-letter codes that are also country codes (Germany, India, Canada...), so
// they only count as a US state when the city isn't obviously foreign
const AMBIGUOUS_CODES = new Set(['DE', 'IN', 'CA', 'AL', 'IL', 'CO', 'PA', 'MA', 'MD', 'ID', 'AR', 'ME']);

const FOREIGN_CITY = /\b(berlin|munich|hamburg|frankfurt|cologne|bangalore|bengaluru|pune|hyderabad|mumbai|delhi|gurgaon|chennai|toronto|vancouver|montreal|ottawa|calgary|tel aviv|bogot[aá]|medell[ií]n|panama|casablanca|jakarta|buenos aires|london|dublin|paris|madrid|barcelona|amsterdam|warsaw|krakow|sydney|melbourne|singapore|tokyo|seoul|shanghai|beijing|sao paulo|são paulo|mexico city|lima|santiago)\b/i;

const FOREIGN_WORD = /\b(canada|united kingdom|uk|england|scotland|india|germany|france|ireland|spain|poland|netherlands|brazil|(?<!new )mexico|australia|singapore|japan|israel|china|korea|argentina|colombia|portugal|italy|sweden|norway|denmark|finland|switzerland|austria|belgium|philippines|romania|ukraine|turkey|egypt|nigeria|kenya|south africa|new zealand|emea|apac|latam|europe|uae|dubai|vietnam|thailand|indonesia|malaysia|pakistan|bangladesh|chile|peru|costa rica|czech|hungary|bulgaria|serbia|greece|estonia|lithuania|latvia)\b/i;

// Well-known US cities written without a state
const CITY_STATE = {
  'new york': 'NY', 'new york city': 'NY', nyc: 'NY', brooklyn: 'NY', 'san francisco': 'CA',
  sf: 'CA', 'bay area': 'CA', 'san jose': 'CA', oakland: 'CA', 'los angeles': 'CA', 'san diego': 'CA',
  'santa monica': 'CA', 'mountain view': 'CA', 'palo alto': 'CA', sunnyvale: 'CA', 'menlo park': 'CA',
  'redwood city': 'CA', 'santa clara': 'CA', irvine: 'CA', sacramento: 'CA', seattle: 'WA',
  bellevue: 'WA', kirkland: 'WA', redmond: 'WA', austin: 'TX', dallas: 'TX', houston: 'TX',
  'san antonio': 'TX', chicago: 'IL', boston: 'MA', cambridge: 'MA', denver: 'CO', boulder: 'CO',
  atlanta: 'GA', miami: 'FL', orlando: 'FL', tampa: 'FL', washington: 'DC', 'washington dc': 'DC',
  dc: 'DC', portland: 'OR', philadelphia: 'PA', pittsburgh: 'PA', phoenix: 'AZ', scottsdale: 'AZ',
  minneapolis: 'MN', detroit: 'MI', 'salt lake city': 'UT', raleigh: 'NC', charlotte: 'NC',
  nashville: 'TN', columbus: 'OH', cleveland: 'OH', cincinnati: 'OH', 'las vegas': 'NV',
  baltimore: 'MD', 'kansas city': 'MO', 'st. louis': 'MO', 'saint louis': 'MO', indianapolis: 'IN',
  'new orleans': 'LA', honolulu: 'HI', anchorage: 'AK', boise: 'ID', richmond: 'VA'
};

const GENERIC_PLACE = /^(remote|hybrid|on-?site|anywhere|usa?|u\.s\.a?\.?|united states( of america)?|america|north america|home|virtual|field|nationwide|multiple locations?)$/i;
const US_WORD = /\b(USA|U\.S\.A?\.?|United States( of America)?)\b/i;
const US_CODE_WORD = /\bUS\b/;

const isUsCountry = (country) => /^(us|usa|united states.*|u\.s\.a?\.?)$/i.test((country || '').trim());

// One location -> { city, state, remote } when it is in the US, else null.
// `country` is the board's own country field when it has one (trusted if given).
const parseUsPlace = (text, country) => {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  if (country && !isUsCountry(country)) return null;

  const remote = /\bremote\b|\banywhere\b/i.test(raw);
  const cleaned = raw
    .replace(/\((hq|headquarters|hybrid|remote|on-?site|primary|[^)]*office[^)]*)\)/gi, '')
    .replace(/^(remote|hybrid|on-?site)\s*[-–—:,(]\s*/i, '')
    .replace(/[()]/g, ',')
    .trim();
  const hasUs = isUsCountry(country) || US_WORD.test(cleaned) || US_CODE_WORD.test(cleaned);

  const tokens = cleaned.split(/\s*,\s*|\s+-\s+|\s*\/\s*/)
    .map((token) => token.replace(/\s+\d{5}(-\d{4})?$/, '').trim())
    .filter(Boolean)
    .filter((token) => !(US_WORD.test(token) && token.length < 26) && !/^US$/.test(token));

  let state = '';
  let stateIndex = -1;
  for (let i = tokens.length - 1; i >= 0 && !state; i--) {
    const token = tokens[i];
    const code = /^[A-Z]{2}$/.test(token) && STATES[token] ? token : NAME_TO_CODE[token.toLowerCase()];
    if (code) {
      state = code;
      stateIndex = i;
    }
  }
  const city = tokens.find((token, i) => i !== stateIndex && !GENERIC_PLACE.test(token)) || '';

  if (state && AMBIGUOUS_CODES.has(state) && !hasUs && (FOREIGN_CITY.test(cleaned) || FOREIGN_WORD.test(cleaned))) return null;
  if (state) return { city, state, remote };

  const viaCity = CITY_STATE[city.toLowerCase()];
  if (viaCity && !FOREIGN_WORD.test(cleaned)) return { city, state: viaCity, remote };

  if (hasUs) return { city: '', state: '', remote };
  return null;
};

// Every US place among a job's locations (strings or { text, country }), no duplicates
const usPlaces = (locations) => {
  const seen = new Set();
  const places = [];
  for (const location of locations || []) {
    const text = typeof location === 'string' ? location : location && location.text;
    const country = typeof location === 'string' ? '' : location && location.country;
    // "Austin, TX; New York, NY" and "A | B" hold several places
    const parts = String(text || '').split(/\s*[;|]\s*/);
    for (const part of parts) {
      const place = parseUsPlace(part, country);
      if (!place) continue;
      const key = `${place.city}|${place.state}|${place.remote}`;
      if (seen.has(key)) continue;
      seen.add(key);
      places.push(place);
    }
  }
  return places;
};

// Display text for places: "Austin, TX; New York, NY", "Remote (US)"
const placesText = (places) => {
  // A bare state ("TX") is redundant when a city in that state is already listed
  const citiesIn = new Set(places.filter((p) => p.city).map((p) => p.state));
  const named = places.filter((p) => p.city || (p.state && !citiesIn.has(p.state)))
    .map((p) => [p.city, p.state].filter(Boolean).join(', '));
  const unique = [...new Set(named)];
  if (unique.length) return unique.join('; ');
  return places.some((p) => p.remote) ? 'Remote (US)' : 'United States';
};

module.exports = { STATES, parseUsPlace, usPlaces, placesText };
