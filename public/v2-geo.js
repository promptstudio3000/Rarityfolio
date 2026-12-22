// Market by place: continent → country → region → city. Pokémon trading is still local (cards
// change hands in person or by post), so offers and collectors can be filtered from the whole
// world down to one's own city. Pure module shared by the browser (public/v2-trades.js) and the
// server (server/v2/market-geo.mjs). Only what the user typed is stored: no GPS, no address.

export const CONTINENTS = {
  EU: ['Evropa', 'Europe'],
  NA: ['Severní Amerika', 'North America'],
  SA: ['Jižní Amerika', 'South America'],
  AS: ['Asie', 'Asia'],
  AF: ['Afrika', 'Africa'],
  OC: ['Oceánie', 'Oceania'],
};

// [code, continent, Czech, English]
const C = [
  ['CZ', 'EU', 'Česko', 'Czechia'],
  ['SK', 'EU', 'Slovensko', 'Slovakia'],
  ['DE', 'EU', 'Německo', 'Germany'],
  ['AT', 'EU', 'Rakousko', 'Austria'],
  ['PL', 'EU', 'Polsko', 'Poland'],
  ['HU', 'EU', 'Maďarsko', 'Hungary'],
  ['SI', 'EU', 'Slovinsko', 'Slovenia'],
  ['HR', 'EU', 'Chorvatsko', 'Croatia'],
  ['IT', 'EU', 'Itálie', 'Italy'],
  ['FR', 'EU', 'Francie', 'France'],
  ['ES', 'EU', 'Španělsko', 'Spain'],
  ['PT', 'EU', 'Portugalsko', 'Portugal'],
  ['NL', 'EU', 'Nizozemsko', 'Netherlands'],
  ['BE', 'EU', 'Belgie', 'Belgium'],
  ['LU', 'EU', 'Lucembursko', 'Luxembourg'],
  ['CH', 'EU', 'Švýcarsko', 'Switzerland'],
  ['GB', 'EU', 'Spojené království', 'United Kingdom'],
  ['IE', 'EU', 'Irsko', 'Ireland'],
  ['DK', 'EU', 'Dánsko', 'Denmark'],
  ['SE', 'EU', 'Švédsko', 'Sweden'],
  ['NO', 'EU', 'Norsko', 'Norway'],
  ['FI', 'EU', 'Finsko', 'Finland'],
  ['EE', 'EU', 'Estonsko', 'Estonia'],
  ['LV', 'EU', 'Lotyšsko', 'Latvia'],
  ['LT', 'EU', 'Litva', 'Lithuania'],
  ['RO', 'EU', 'Rumunsko', 'Romania'],
  ['BG', 'EU', 'Bulharsko', 'Bulgaria'],
  ['GR', 'EU', 'Řecko', 'Greece'],
  ['RS', 'EU', 'Srbsko', 'Serbia'],
  ['UA', 'EU', 'Ukrajina', 'Ukraine'],
  ['US', 'NA', 'Spojené státy', 'United States'],
  ['CA', 'NA', 'Kanada', 'Canada'],
  ['MX', 'NA', 'Mexiko', 'Mexico'],
  ['BR', 'SA', 'Brazílie', 'Brazil'],
  ['AR', 'SA', 'Argentina', 'Argentina'],
  ['CL', 'SA', 'Chile', 'Chile'],
  ['CO', 'SA', 'Kolumbie', 'Colombia'],
  ['JP', 'AS', 'Japonsko', 'Japan'],
  ['KR', 'AS', 'Jižní Korea', 'South Korea'],
  ['CN', 'AS', 'Čína', 'China'],
  ['TW', 'AS', 'Tchaj-wan', 'Taiwan'],
  ['HK', 'AS', 'Hongkong', 'Hong Kong'],
  ['SG', 'AS', 'Singapur', 'Singapore'],
  ['TH', 'AS', 'Thajsko', 'Thailand'],
  ['PH', 'AS', 'Filipíny', 'Philippines'],
  ['MY', 'AS', 'Malajsie', 'Malaysia'],
  ['ID', 'AS', 'Indonésie', 'Indonesia'],
  ['VN', 'AS', 'Vietnam', 'Vietnam'],
  ['IN', 'AS', 'Indie', 'India'],
  ['AE', 'AS', 'Spojené arabské emiráty', 'United Arab Emirates'],
  ['IL', 'AS', 'Izrael', 'Israel'],
  ['TR', 'AS', 'Turecko', 'Turkey'],
  ['AU', 'OC', 'Austrálie', 'Australia'],
  ['NZ', 'OC', 'Nový Zéland', 'New Zealand'],
  ['ZA', 'AF', 'Jihoafrická republika', 'South Africa'],
  ['EG', 'AF', 'Egypt', 'Egypt'],
  ['MA', 'AF', 'Maroko', 'Morocco'],
  ['NG', 'AF', 'Nigérie', 'Nigeria'],
  ['KE', 'AF', 'Keňa', 'Kenya'],
];
export const COUNTRIES = Object.fromEntries(C.map(([code, continent, cs, en]) => [code, { continent, cs, en }]));

// Regions where we know the list; elsewhere the region is free text. CZ codes are the trading
// regions of migration 7, so old settings keep working.
const same = (list) => Object.fromEntries(list.map(([code, name]) => [code, [name, name]]));
export const AREAS = {
  CZ: {
    PHA: ['Praha', 'Prague'],
    STC: ['Středočeský kraj', 'Central Bohemia'],
    JHC: ['Jihočeský kraj', 'South Bohemia'],
    PLK: ['Plzeňský kraj', 'Plzeň Region'],
    KVK: ['Karlovarský kraj', 'Karlovy Vary Region'],
    ULK: ['Ústecký kraj', 'Ústí Region'],
    LBK: ['Liberecký kraj', 'Liberec Region'],
    HKK: ['Královéhradecký kraj', 'Hradec Králové Region'],
    PAK: ['Pardubický kraj', 'Pardubice Region'],
    VYS: ['Kraj Vysočina', 'Vysočina Region'],
    JHM: ['Jihomoravský kraj', 'South Moravia'],
    OLK: ['Olomoucký kraj', 'Olomouc Region'],
    ZLK: ['Zlínský kraj', 'Zlín Region'],
    MSK: ['Moravskoslezský kraj', 'Moravian-Silesian Region'],
  },
  SK: {
    BA: ['Bratislavský kraj', 'Bratislava Region'],
    TT: ['Trnavský kraj', 'Trnava Region'],
    TN: ['Trenčínský kraj', 'Trenčín Region'],
    NR: ['Nitranský kraj', 'Nitra Region'],
    ZA: ['Žilinský kraj', 'Žilina Region'],
    BB: ['Banskobystrický kraj', 'Banská Bystrica Region'],
    PO: ['Prešovský kraj', 'Prešov Region'],
    KE: ['Košický kraj', 'Košice Region'],
  },
  AT: same([
    ['W', 'Wien'],
    ['NO', 'Niederösterreich'],
    ['OO', 'Oberösterreich'],
    ['S', 'Salzburg'],
    ['T', 'Tirol'],
    ['V', 'Vorarlberg'],
    ['K', 'Kärnten'],
    ['ST', 'Steiermark'],
    ['B', 'Burgenland'],
  ]),
  DE: same([
    ['BW', 'Baden-Württemberg'],
    ['BY', 'Bayern'],
    ['BE', 'Berlin'],
    ['BB', 'Brandenburg'],
    ['HB', 'Bremen'],
    ['HH', 'Hamburg'],
    ['HE', 'Hessen'],
    ['MV', 'Mecklenburg-Vorpommern'],
    ['NI', 'Niedersachsen'],
    ['NW', 'Nordrhein-Westfalen'],
    ['RP', 'Rheinland-Pfalz'],
    ['SL', 'Saarland'],
    ['SN', 'Sachsen'],
    ['ST', 'Sachsen-Anhalt'],
    ['SH', 'Schleswig-Holstein'],
    ['TH', 'Thüringen'],
  ]),
  PL: same([
    ['DS', 'Dolnośląskie'],
    ['KP', 'Kujawsko-pomorskie'],
    ['LU', 'Lubelskie'],
    ['LB', 'Lubuskie'],
    ['LD', 'Łódzkie'],
    ['MA', 'Małopolskie'],
    ['MZ', 'Mazowieckie'],
    ['OP', 'Opolskie'],
    ['PK', 'Podkarpackie'],
    ['PD', 'Podlaskie'],
    ['PM', 'Pomorskie'],
    ['SL', 'Śląskie'],
    ['SK', 'Świętokrzyskie'],
    ['WN', 'Warmińsko-mazurskie'],
    ['WP', 'Wielkopolskie'],
    ['ZP', 'Zachodniopomorskie'],
  ]),
  US: same(
    'AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming'
      .split(',')
      .map((x) => [x.slice(0, 2), x.slice(3)]),
  ),
};

/** How near a collector can be, from the widest level; nearer ones are listed first. */
export const SCOPES = ['world', 'continent', 'country', 'area', 'city'];

/** City names compare without case, accents and extra spaces ("Brno " = "brno"). */
export const cityKey = (city) =>
  String(city || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim() || null;
const areaKey = (p) => (p?.area ? (AREAS[p.country]?.[p.area] ? p.area : cityKey(p.area)) : null);

/** How near two places are: the closest level they share. */
export function nearness(a, b) {
  if (!a || !b) return 'world';
  if (a.country && a.country === b.country) {
    const sameArea = areaKey(a) && areaKey(a) === areaKey(b);
    if (cityKey(a.city) && cityKey(a.city) === cityKey(b.city) && (sameArea || !areaKey(a) || !areaKey(b))) return 'city';
    if (sameArea) return 'area';
    return 'country';
  }
  if (a.continent && a.continent === b.continent) return 'continent';
  return 'world';
}

/** The place filter of the Market: '' (whole world), 'C:EU' (a continent) or 'CZ' (a country). */
export function cleanWhere(v) {
  const s = String(v || '').toUpperCase();
  return s.startsWith('C:') ? (CONTINENTS[s.slice(2)] ? s : '') : COUNTRIES[s] ? s : '';
}
export const inWhere = (where, place) => !where || (where.startsWith('C:') ? place?.continent === where.slice(2) : place?.country === where);
/**
 * Where there is something to see: { total, continents: [{ code, n, countries: [{ code, n }] }] }
 * from [{ place, n }], the fullest first. Collectors without a place count only in the total.
 */
export function placesOf(list) {
  const by = new Map();
  let total = 0;
  for (const { place, n } of list) {
    total += n;
    if (!place?.continent) continue;
    if (!by.has(place.continent)) by.set(place.continent, { n: 0, countries: new Map() });
    const c = by.get(place.continent);
    c.n += n;
    if (place.country) c.countries.set(place.country, (c.countries.get(place.country) || 0) + n);
  }
  const most = (a, b) => b.n - a.n || a.code.localeCompare(b.code);
  return {
    total,
    continents: [...by].map(([code, c]) => ({ code, n: c.n, countries: [...c.countries].map(([k, n]) => ({ code: k, n })).sort(most) })).sort(most),
  };
}
/** The flag emoji of a country (systems without flags show its two letters). */
export const flagOf = (code) => (/^[A-Z]{2}$/.test(code || '') ? String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0))) : '');

/**
 * Checks a place from a form: { country, area, city } or { continent } alone. Returns the clean
 * place with its continent and the old trading-region code, or throws Error('invalid_choice').
 */
export function cleanPlace(b) {
  if (!b || typeof b !== 'object') throw new Error('invalid_choice');
  const text = (v, max = 60) => {
    const s = String(v ?? '').replace(/\s+/g, ' ').trim();
    if (s.length > max) throw new Error('invalid_choice');
    return s || null;
  };
  const country = text(b.country, 2)?.toUpperCase() || null;
  if (country && !COUNTRIES[country]) throw new Error('invalid_choice');
  const continent = country ? COUNTRIES[country].continent : text(b.continent, 2)?.toUpperCase() || null;
  if (!continent || !CONTINENTS[continent]) throw new Error('invalid_choice');
  let area = country ? text(b.area) : null;
  if (area && AREAS[country] && !AREAS[country][area]) throw new Error('invalid_choice');
  const city = country ? text(b.city) : null;
  const region = country === 'CZ' && area ? area : country === 'SK' ? 'SK' : continent === 'EU' ? 'EU' : 'WORLD';
  return { continent, country, area, city, cityKey: cityKey(city), region };
}

/** Name of one level of a place in the language (lang 'cs' or 'en'). */
export function levelName(p, level, lang = 'cs') {
  const i = lang === 'cs' ? 0 : 1;
  if (!p) return '';
  if (level === 'continent') return CONTINENTS[p.continent]?.[i] || '';
  if (level === 'country') return localCountry(p.country, lang) || COUNTRIES[p.country]?.[lang === 'cs' ? 'cs' : 'en'] || '';
  if (level === 'area') return AREAS[p.country]?.[p.area]?.[i] || p.area || '';
  if (level === 'city') return p.city || '';
  return lang === 'cs' ? 'Celý svět' : 'Whole world';
}
/** Languages other than Czech and English name countries with the browser's (or Node's) own list. */
function localCountry(code, lang) {
  if (!code || lang === 'cs' || lang === 'en') return '';
  try {
    return new Intl.DisplayNames([lang], { type: 'region' }).of(code) || '';
  } catch {
    return '';
  }
}
/** Short label: "Brno, Jihomoravský kraj, Česko" → the two most specific known levels. */
export function placeLabel(p, lang = 'cs') {
  if (!p) return '';
  const parts = ['city', 'area', 'country', 'continent'].map((l) => levelName(p, l, lang)).filter(Boolean);
  // "Praha, Praha" → "Praha, Česko"
  const uniq = parts.filter((x, i) => parts.findIndex((y) => cityKey(y) === cityKey(x)) === i);
  return uniq.slice(0, 2).join(', ');
}
