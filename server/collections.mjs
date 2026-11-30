// Collections beyond Pokémon (design/SBIRKY-VRSTVY.md §1, §5, §7): the collector's own
// collections, their template fields, albums and items. Mounted under /api/v2/ (v2/routes.mjs).
//
// A collection (`spaces`) has a kind (custom now; coins and stamps with F2), a name, a palette and
// a mark. An item is one record with a quantity. Common fields are columns; fields of the
// collection's template live in items.fields (JSON). Nothing here touches the Pokémon tables.
// Every change is recorded in the change history (journal.mjs TABLES), so Undo works as for cards.
import { one, all, run, str, int, fail, transaction } from './db.mjs';
import { normalizeBarcode } from '../public/barcode.js';
import { register } from './v2/routes.mjs';
import { convert } from './v2/value.mjs';
import { pragueDay } from './price-history.mjs';
import { REF as CATALOG_REF } from './coins-catalogue.mjs';

export const KINDS = ['custom', 'coins', 'stamps'];
export const PALETTES = ['emerald', 'coral', 'steel', 'indigo', 'ruby', 'forest', 'sand', 'night', 'gold', 'post'];
export const MARKS = ['box', 'star', 'tag', 'award', 'image', 'folder', 'sparkles', 'cards', 'pack', 'heart', 'coin', 'car', 'disc', 'book', 'gamepad', 'bottle', 'watch', 'film', 'camera'];
export const CURRENCIES = ['CZK', 'EUR', 'USD'];
export const ORIGINS = ['shop', 'auction', 'trade', 'gift', 'inheritance', 'pack', 'other'];
export const FIELD_TYPES = ['text', 'number', 'date', 'select', 'bool', 'dimensions', 'longtext', 'url', 'barcode'];
/** Units a dimensions field can measure in (L × W × H). */
export const LENGTH_UNITS = ['mm', 'cm', 'm', 'in'];
const MAX_SPACES = 50;
const MAX_ITEMS = 20000;
const PAGE = 60;

/**
 * Presets of a custom collection (collection modes): a few typical fields on top of the common ones.
 * group: where the "+ New collection" screen lists it (PRESET_GROUPS in collections-views.js);
 * capture: the recording that suits the items best (photo, spin = turntable from a walk-around
 * video, object = 3D from Spacesnaiper), for the later "Pořídit 3D / video" button.
 * Jewellery and clothing stay on the universal "Předměty"; drinks have their own (Lubos, 2026-11-30).
 * Sports cards and Panini stickers have no free catalogue (design §12), so they live here.
 */
/** Coin metals as [English, Czech]: the order is the same in both languages (the coin scanner relies on it). */
export const COIN_MATERIALS = [
  ['silver', 'stříbro'], ['gold', 'zlato'], ['platinum', 'platina'], ['copper', 'měď'], ['brass', 'mosaz'],
  ['bronze', 'bronz'], ['nickel', 'nikl'], ['copper-nickel', 'měďnikl'], ['steel', 'ocel'], ['aluminium', 'hliník'],
  ['bimetal', 'bimetal'], ['zinc', 'zinek'], ['other', 'jiný'],
];
/** A preset text in the collector's language: { cs, en } → Czech for Czech, English for every other language. */
const inLang = (v, lang) => (v && typeof v === 'object' && !Array.isArray(v) ? (lang === 'cs' ? v.cs : v.en) ?? v.en : v);

export const PRESETS = {
  // Coins (design §5, §8): its own kind, so the catalogue, "Chybí mi" and the coin scanner find it.
  coins: {
    kind: 'coins',
    name: ['Mince', 'Coins'],
    palette: 'gold',
    mark: 'coin',
    noun: { cs: ['mince', 'mince', 'mincí'], en: ['coin', 'coins'] },
    // Labels and options in the collector's language when the collection is made (Czech, else
    // English); the Czech grading scale is the Czech one, everyone else gets the international one.
    fields: [
      ['quality', { cs: 'Kvalita ražby', en: 'Strike' }, 'select', null, { cs: ['oběžná', 'běžná (b.k.)', 'špičková (proof)'], en: ['Circulation', 'Brilliant uncirculated (BU)', 'Proof'] }],
      ['grade', { cs: 'Zachovalost', en: 'Grade' }, 'select', null, {
        cs: ['0 (UNC)', '0/1', '1 (aUNC)', '1/2', '2 (XF)', '2/3', '3 (VF)', '3/4', '4 (F)', '5'],
        en: ['Uncirculated (UNC / MS)', 'About uncirculated (AU)', 'Extremely fine (XF)', 'Very fine (VF)', 'Fine (F)', 'Very good (VG)', 'Good (G)', 'About good (AG)', 'Fair (FR)', 'Poor (PO)'],
      }],
      ['mint', { cs: 'Mincovna / značka', en: 'Mint / mint mark' }, 'text'],
      ['material', { cs: 'Materiál', en: 'Material' }, 'select', null, { cs: COIN_MATERIALS.map((m) => m[1]), en: COIN_MATERIALS.map((m) => m[0]) }],
      ['diameter', { cs: 'Průměr', en: 'Diameter' }, 'number', 'mm'],
      ['weight', { cs: 'Hmotnost', en: 'Weight' }, 'number', 'g'],
      ['mintage', { cs: 'Náklad', en: 'Mintage' }, 'number', { cs: 'ks', en: 'pcs' }],
    ],
  },
  blank: { group: 'other', capture: 'photo', name: ['Moje sbírka', 'My collection'], palette: 'indigo', mark: 'box', noun: null, fields: [] },
  // Anything that can be photographed, filmed or scanned (3D comes with item captures).
  objects: {
    group: 'other',
    capture: 'object',
    name: ['Předměty', 'Objects'],
    palette: 'sand',
    mark: 'box',
    noun: { cs: ['předmět', 'předměty', 'předmětů'], en: ['object', 'objects'] },
    fields: [
      ['dimensions', { cs: 'Rozměry', en: 'Dimensions' }, 'dimensions', 'cm'],
      ['weight', { cs: 'Hmotnost', en: 'Weight' }, 'number', 'g'],
      ['material', { cs: 'Materiál', en: 'Material' }, 'text'],
      ['maker', { cs: 'Výrobce / autor', en: 'Maker / author' }, 'text'],
      ['description', { cs: 'Popis', en: 'Description' }, 'longtext'],
      ['link', { cs: 'Odkaz', en: 'Link' }, 'url'],
    ],
  },
  lego: {
    group: 'toys',
    capture: 'object',
    name: ['LEGO sety', 'LEGO sets'],
    palette: 'ruby',
    mark: 'box',
    noun: { cs: ['set', 'sety', 'setů'], en: ['set', 'sets'] },
    fields: [
      ['set_number', { cs: 'Číslo setu', en: 'Set number' }, 'text'],
      ['theme', { cs: 'Série / téma', en: 'Theme' }, 'text'],
      ['pieces', { cs: 'Počet dílků', en: 'Pieces' }, 'number', { cs: 'ks', en: 'pcs' }],
      ['minifigs', { cs: 'Minifigurky', en: 'Minifigures' }, 'number', { cs: 'ks', en: 'pcs' }],
      ['build', { cs: 'Stav', en: 'Condition' }, 'select', null, { cs: ['postaveno', 'rozložené', 'v krabici', 'zapečetěno'], en: ['Built', 'Disassembled', 'In the box', 'Sealed'] }],
      ['box', { cs: 'Krabice', en: 'Box' }, 'bool'],
      ['instructions', { cs: 'Návod', en: 'Instructions' }, 'bool'],
      ['complete', { cs: 'Kompletní', en: 'Complete' }, 'bool'],
      ['dimensions', { cs: 'Rozměry', en: 'Dimensions' }, 'dimensions', 'cm'],
      ['weight', { cs: 'Hmotnost', en: 'Weight' }, 'number', 'g'],
      ['link', { cs: 'Odkaz (BrickLink, Brickset)', en: 'Link (BrickLink, Brickset)' }, 'url'],
    ],
  },
  pins: {
    group: 'other',
    capture: 'photo',
    name: ['Odznaky', 'Pins'],
    palette: 'ruby',
    mark: 'award',
    noun: { cs: ['odznak', 'odznaky', 'odznaků'], en: ['pin', 'pins'] },
    fields: [
      ['material', { cs: 'Materiál', en: 'Material' }, 'select', null, { cs: ['kov', 'smalt', 'plast', 'látka', 'jiný'], en: ['Metal', 'Enamel', 'Plastic', 'Fabric', 'Other'] }],
      ['fastening', { cs: 'Uchycení', en: 'Fastening' }, 'select', null, { cs: ['špendlík', 'šroubek', 'magnet', 'jiné'], en: ['Pin', 'Screw back', 'Magnet', 'Other'] }],
      ['size', { cs: 'Velikost', en: 'Size' }, 'number', 'mm'],
      ['theme', { cs: 'Téma', en: 'Theme' }, 'text'],
    ],
  },
  postcards: {
    group: 'paper',
    capture: 'photo',
    name: ['Pohlednice', 'Postcards'],
    palette: 'post',
    mark: 'image',
    noun: { cs: ['pohlednice', 'pohlednice', 'pohlednic'], en: ['postcard', 'postcards'] },
    fields: [
      ['place', { cs: 'Místo', en: 'Place' }, 'text'],
      ['publisher', { cs: 'Vydavatel', en: 'Publisher' }, 'text'],
      ['sent', { cs: 'Prošlá poštou', en: 'Postally used' }, 'bool'],
      ['postmark', { cs: 'Razítko', en: 'Postmark' }, 'text'],
    ],
  },
  figures: {
    group: 'toys',
    capture: 'object',
    name: ['Hračky a figurky', 'Toys and figures'],
    palette: 'coral',
    mark: 'star',
    noun: { cs: ['figurka', 'figurky', 'figurek'], en: ['figure', 'figures'] },
    fields: [
      ['series', { cs: 'Série', en: 'Series' }, 'text'],
      ['character', { cs: 'Postava', en: 'Character' }, 'text'],
      ['maker', { cs: 'Výrobce', en: 'Maker' }, 'text'],
      ['height', { cs: 'Výška', en: 'Height' }, 'number', 'cm'],
      ['edition', { cs: 'Edice / limitace', en: 'Edition / limited' }, 'text'],
      ['boxed', { cs: 'V krabici', en: 'Boxed' }, 'bool'],
      ['box_state', { cs: 'Stav krabice', en: 'Box condition' }, 'select', null, { cs: ['neotevřená', 'otevřená', 'poškozená', 'bez krabice'], en: ['Unopened', 'Opened', 'Damaged', 'No box'] }],
      ['code', { cs: 'EAN / kód', en: 'EAN / code' }, 'barcode'],
    ],
  },
  cars: {
    group: 'toys',
    capture: 'spin',
    name: ['Modely aut', 'Model cars'],
    palette: 'steel',
    mark: 'car',
    noun: { cs: ['model', 'modely', 'modelů'], en: ['model', 'models'] },
    fields: [
      ['brand', { cs: 'Značka modelu', en: 'Brand' }, 'select', null, { cs: ['Hot Wheels', 'Matchbox', 'Majorette', 'Siku', 'Bburago', 'Maisto', 'Minichamps', 'Kaden', 'Igra', 'jiná'], en: ['Hot Wheels', 'Matchbox', 'Majorette', 'Siku', 'Bburago', 'Maisto', 'Minichamps', 'Kaden', 'Igra', 'Other'] }],
      ['car', { cs: 'Vůz', en: 'Car' }, 'text'],
      ['scale', { cs: 'Měřítko', en: 'Scale' }, 'select', null, { cs: ['1:64', '1:43', '1:24', '1:18', '1:12', 'jiné'], en: ['1:64', '1:43', '1:24', '1:18', '1:12', 'Other'] }],
      ['model_year', { cs: 'Rok modelu', en: 'Model year' }, 'number'],
      ['colour', { cs: 'Barva', en: 'Colour' }, 'text'],
      ['series', { cs: 'Série', en: 'Series' }, 'text'],
      ['sealed', { cs: 'Neotevřený blistr / krabice', en: 'Sealed blister / box' }, 'bool'],
      ['chase', { cs: 'Chase / Treasure Hunt', en: 'Chase / Treasure Hunt' }, 'bool'],
    ],
  },
  plush: {
    group: 'toys',
    capture: 'spin',
    name: ['Plyšáci a designer toys', 'Plush and designer toys'],
    palette: 'emerald',
    mark: 'heart',
    noun: { cs: ['kousek', 'kousky', 'kousků'], en: ['piece', 'pieces'] },
    fields: [
      ['maker', { cs: 'Značka', en: 'Brand' }, 'text'],
      ['series', { cs: 'Série', en: 'Series' }, 'text'],
      ['variant', { cs: 'Varianta', en: 'Variant' }, 'text'],
      ['secret', { cs: 'Secret / chase', en: 'Secret / chase' }, 'bool'],
      ['blind_box', { cs: 'Z blind boxu', en: 'From a blind box' }, 'bool'],
      ['hang_tag', { cs: 'Visačka / karta', en: 'Hang tag / card' }, 'bool'],
      ['height', { cs: 'Výška', en: 'Height' }, 'number', 'cm'],
    ],
  },
  music: {
    group: 'media',
    capture: 'photo',
    name: ['Hudba (LP, CD, kazety)', 'Music (LP, CD, tapes)'],
    palette: 'night',
    mark: 'disc',
    noun: { cs: ['nosič', 'nosiče', 'nosičů'], en: ['record', 'records'] },
    fields: [
      ['artist', { cs: 'Interpret', en: 'Artist' }, 'text'],
      ['album', { cs: 'Album', en: 'Album' }, 'text'],
      ['format', { cs: 'Formát', en: 'Format' }, 'select', null, { cs: ['LP 12"', 'EP / SP 7"', '10"', 'CD', 'kazeta', 'box set', 'jiný'], en: ['LP 12"', 'EP / SP 7"', '10"', 'CD', 'Cassette', 'Box set', 'Other'] }],
      ['label', { cs: 'Label', en: 'Label' }, 'text'],
      ['catno', { cs: 'Katalogové číslo', en: 'Catalogue number' }, 'text'],
      ['pressing', { cs: 'Vydání / země', en: 'Pressing / country' }, 'text'],
      ['media_grade', { cs: 'Stav nosiče', en: 'Media grade' }, 'select', null, ['M', 'NM', 'VG+', 'VG', 'G+', 'G', 'F', 'P']],
      ['sleeve_grade', { cs: 'Stav obalu', en: 'Sleeve grade' }, 'select', null, ['M', 'NM', 'VG+', 'VG', 'G+', 'G', 'F', 'P']],
      ['code', { cs: 'Čárový kód', en: 'Barcode' }, 'barcode'],
    ],
  },
  books: {
    group: 'media',
    capture: 'photo',
    name: ['Knihy a komiksy', 'Books and comics'],
    palette: 'sand',
    mark: 'book',
    noun: { cs: ['kniha', 'knihy', 'knih'], en: ['book', 'books'] },
    fields: [
      ['author', { cs: 'Autor', en: 'Author' }, 'text'],
      ['publisher', { cs: 'Vydavatel', en: 'Publisher' }, 'text'],
      ['series', { cs: 'Série / číslo', en: 'Series / number' }, 'text'],
      ['edition', { cs: 'Vydání', en: 'Edition' }, 'text'],
      ['isbn', { cs: 'ISBN', en: 'ISBN' }, 'barcode'],
      ['binding', { cs: 'Vazba', en: 'Binding' }, 'select', null, { cs: ['vázaná', 'brožovaná', 'sešit', 'jiná'], en: ['Hardcover', 'Paperback', 'Booklet', 'Other'] }],
      ['signed', { cs: 'Podpis autora', en: 'Signed by the author' }, 'bool'],
      ['grade', { cs: 'Stav', en: 'Condition' }, 'select', null, { cs: ['jako nová', 'velmi dobrý', 'dobrý', 'opotřebovaná', 'poškozená'], en: ['Like new', 'Very good', 'Good', 'Worn', 'Damaged'] }],
    ],
  },
  games: {
    group: 'media',
    capture: 'object',
    name: ['Videohry a konzole', 'Video games and consoles'],
    palette: 'indigo',
    mark: 'gamepad',
    noun: { cs: ['hra', 'hry', 'her'], en: ['game', 'games'] },
    fields: [
      ['platform', { cs: 'Platforma', en: 'Platform' }, 'text'],
      ['region', { cs: 'Region', en: 'Region' }, 'select', null, { cs: ['PAL', 'NTSC-U', 'NTSC-J', 'bez regionu'], en: ['PAL', 'NTSC-U', 'NTSC-J', 'Region free'] }],
      ['completeness', { cs: 'Kompletnost', en: 'Completeness' }, 'select', null, { cs: ['zapečetěno', 'kompletní (CIB)', 'bez návodu', 'jen hra / konzole'], en: ['Sealed', 'Complete (CIB)', 'No manual', 'Loose (game / console only)'] }],
      ['edition', { cs: 'Edice', en: 'Edition' }, 'text'],
      ['grade', { cs: 'Stav', en: 'Condition' }, 'select', null, { cs: ['jako nová', 'velmi dobrý', 'dobrý', 'opotřebovaná', 'nefunkční'], en: ['Like new', 'Very good', 'Good', 'Worn', 'Not working'] }],
      ['code', { cs: 'EAN / kód', en: 'EAN / code' }, 'barcode'],
    ],
  },
  drinks: {
    group: 'other',
    capture: 'spin',
    name: ['Lahve a nápoje', 'Bottles and drinks'],
    palette: 'forest',
    mark: 'bottle',
    noun: { cs: ['láhev', 'láhve', 'lahví'], en: ['bottle', 'bottles'] },
    fields: [
      ['drink', { cs: 'Druh', en: 'Type' }, 'select', null, { cs: ['víno', 'šumivé víno', 'whisky', 'rum', 'koňak / brandy', 'gin', 'vodka', 'likér', 'pálenka', 'pivo', 'jiný'], en: ['Wine', 'Sparkling wine', 'Whisky', 'Rum', 'Cognac / brandy', 'Gin', 'Vodka', 'Liqueur', 'Fruit brandy', 'Beer', 'Other'] }],
      ['producer', { cs: 'Výrobce / palírna / pivovar', en: 'Producer / distillery / brewery' }, 'text'],
      ['brand', { cs: 'Značka / řada', en: 'Brand / line' }, 'text'],
      ['vintage', { cs: 'Ročník', en: 'Vintage' }, 'number'],
      ['age', { cs: 'Stáří', en: 'Age' }, 'number', { cs: 'let', en: 'years' }],
      ['volume', { cs: 'Objem', en: 'Volume' }, 'number', 'ml'],
      ['abv', { cs: 'Alkohol', en: 'Alcohol' }, 'number', '%'],
      ['bottle_no', { cs: 'Číslo lahve / náklad', en: 'Bottle number / outturn' }, 'text'],
      ['cask', { cs: 'Sud / zrání', en: 'Cask / maturation' }, 'text'],
      ['sealed', { cs: 'Neotevřená', en: 'Sealed' }, 'bool'],
      ['box', { cs: 'Krabice / tuba', en: 'Box / tube' }, 'bool'],
      ['drink_from', { cs: 'Pít od', en: 'Drink from' }, 'number'],
      ['drink_to', { cs: 'Pít do', en: 'Drink until' }, 'number'],
      ['code', { cs: 'Čárový kód', en: 'Barcode' }, 'barcode'],
    ],
  },
  coasters: {
    group: 'paper',
    capture: 'photo',
    name: ['Pivní tácky', 'Beer coasters'],
    palette: 'sand',
    mark: 'tag',
    noun: { cs: ['tácek', 'tácky', 'tácků'], en: ['coaster', 'coasters'] },
    fields: [
      ['brewery', { cs: 'Pivovar', en: 'Brewery' }, 'text'],
      ['shape', { cs: 'Tvar', en: 'Shape' }, 'select', null, { cs: ['kulatý', 'čtvercový', 'jiný'], en: ['Round', 'Square', 'Other'] }],
      ['sides', { cs: 'Potisk', en: 'Print' }, 'select', null, { cs: ['jednostranný', 'oboustranný'], en: ['Single-sided', 'Double-sided'] }],
    ],
  },
  sports: {
    group: 'paper',
    capture: 'photo',
    name: ['Sportovní karty', 'Sports cards'],
    palette: 'night',
    mark: 'cards',
    noun: { cs: ['karta', 'karty', 'karet'], en: ['card', 'cards'] },
    fields: [
      ['sport', { cs: 'Sport', en: 'Sport' }, 'select', null, { cs: ['fotbal', 'hokej', 'basketbal', 'baseball', 'F1', 'jiný'], en: ['Football', 'Ice hockey', 'Basketball', 'Baseball', 'F1', 'Other'] }],
      ['player', { cs: 'Hráč', en: 'Player' }, 'text'],
      ['team', { cs: 'Tým', en: 'Team' }, 'text'],
      ['set', { cs: 'Sada / série', en: 'Set / series' }, 'text'],
      ['number', { cs: 'Číslo karty', en: 'Card number' }, 'text'],
      ['parallel', { cs: 'Paralela / číslování', en: 'Parallel / numbering' }, 'text'],
      ['autograph', { cs: 'Podpis', en: 'Autograph' }, 'bool'],
      ['relic', { cs: 'Kus dresu', en: 'Relic (jersey piece)' }, 'bool'],
    ],
  },
  stickers: {
    group: 'paper',
    capture: 'photo',
    name: ['Samolepky do alba', 'Album stickers'],
    palette: 'forest',
    mark: 'pack',
    noun: { cs: ['samolepka', 'samolepky', 'samolepek'], en: ['sticker', 'stickers'] },
    fields: [
      ['album', { cs: 'Album', en: 'Album' }, 'text'],
      ['number', { cs: 'Číslo', en: 'Number' }, 'text'],
      ['special', { cs: 'Speciální (lesklá, legenda…)', en: 'Special (shiny, legend…)' }, 'bool'],
    ],
  },
  watches: {
    group: 'other',
    capture: 'spin',
    name: ['Hodinky', 'Watches'],
    palette: 'steel',
    mark: 'watch',
    noun: { cs: ['hodinky', 'hodinky', 'hodinek'], en: ['watch', 'watches'] },
    fields: [
      ['brand', { cs: 'Značka', en: 'Brand' }, 'text'],
      ['model', { cs: 'Model', en: 'Model' }, 'text'],
      ['reference', { cs: 'Reference', en: 'Reference' }, 'text'],
      ['serial', { cs: 'Sériové číslo', en: 'Serial number' }, 'text', null, null, 'private'],
      ['movement', { cs: 'Strojek', en: 'Movement' }, 'select', null, { cs: ['automatický', 'ruční nátah', 'quartz', 'jiný'], en: ['Automatic', 'Manual wind', 'Quartz', 'Other'] }],
      ['case_size', { cs: 'Průměr pouzdra', en: 'Case diameter' }, 'number', 'mm'],
      ['material', { cs: 'Materiál pouzdra', en: 'Case material' }, 'text'],
      ['box_papers', { cs: 'Krabička a papíry', en: 'Box and papers' }, 'bool'],
      ['service', { cs: 'Poslední servis', en: 'Last service' }, 'date'],
    ],
  },
  art: {
    group: 'other',
    capture: 'object',
    name: ['Umění a starožitnosti', 'Art and antiques'],
    palette: 'coral',
    mark: 'image',
    noun: { cs: ['dílo', 'díla', 'děl'], en: ['piece', 'pieces'] },
    fields: [
      ['artist', { cs: 'Autor / dílna', en: 'Artist / maker' }, 'text'],
      ['period', { cs: 'Datace / období', en: 'Date / period' }, 'text'],
      ['technique', { cs: 'Technika / materiál', en: 'Technique / medium' }, 'text'],
      ['dimensions', { cs: 'Rozměry', en: 'Dimensions' }, 'dimensions', 'cm'],
      ['signed', { cs: 'Signováno', en: 'Signed' }, 'bool'],
      ['certificate', { cs: 'Certifikát / posudek', en: 'Certificate / appraisal' }, 'bool'],
      ['provenance', { cs: 'Provenience', en: 'Provenance' }, 'longtext'],
    ],
  },
  cameras: {
    group: 'other',
    capture: 'object',
    name: ['Fotoaparáty a objektivy', 'Cameras and lenses'],
    palette: 'night',
    mark: 'camera',
    noun: { cs: ['kus', 'kusy', 'kusů'], en: ['item', 'items'] },
    fields: [
      ['brand', { cs: 'Značka', en: 'Brand' }, 'text'],
      ['model', { cs: 'Model', en: 'Model' }, 'text'],
      ['type', { cs: 'Typ', en: 'Type' }, 'select', null, { cs: ['tělo', 'objektiv', 'blesk', 'příslušenství'], en: ['Body', 'Lens', 'Flash', 'Accessory'] }],
      ['format', { cs: 'Formát', en: 'Format' }, 'select', null, { cs: ['kinofilm 35 mm', 'střední formát', 'velký formát', 'digitální', 'jiný'], en: ['35 mm film', 'Medium format', 'Large format', 'Digital', 'Other'] }],
      ['mount', { cs: 'Bajonet / závit', en: 'Mount' }, 'text'],
      ['serial', { cs: 'Sériové číslo', en: 'Serial number' }, 'text', null, null, 'private'],
      ['working', { cs: 'Funkčnost', en: 'Working' }, 'select', null, { cs: ['funkční', 'částečně', 'nefunkční'], en: ['Working', 'Partly', 'Not working'] }],
      ['box', { cs: 'Krabice', en: 'Box' }, 'bool'],
    ],
  },
  memorabilia: {
    group: 'paper',
    capture: 'photo',
    name: ['Memorabilie a autogramy', 'Memorabilia and autographs'],
    palette: 'ruby',
    mark: 'award',
    noun: { cs: ['kus', 'kusy', 'kusů'], en: ['item', 'items'] },
    fields: [
      ['person', { cs: 'Osobnost / tým', en: 'Person / team' }, 'text'],
      ['event', { cs: 'Událost', en: 'Event' }, 'text'],
      ['autograph', { cs: 'Podpis', en: 'Autograph' }, 'bool'],
      ['coa', { cs: 'Certifikát pravosti', en: 'Certificate of authenticity' }, 'bool'],
      ['coa_no', { cs: 'Číslo certifikátu', en: 'Certificate number' }, 'text', null, null, 'private'],
      ['provenance', { cs: 'Původ', en: 'Provenance' }, 'longtext'],
    ],
  },
  films: {
    group: 'media',
    capture: 'photo',
    name: ['Filmy', 'Films'],
    palette: 'indigo',
    mark: 'film',
    noun: { cs: ['film', 'filmy', 'filmů'], en: ['film', 'films'] },
    fields: [
      ['format', { cs: 'Nosič', en: 'Format' }, 'select', null, { cs: ['VHS', 'DVD', 'Blu-ray', '4K UHD', 'LaserDisc', 'filmový pás', 'jiný'], en: ['VHS', 'DVD', 'Blu-ray', '4K UHD', 'LaserDisc', 'Film reel', 'Other'] }],
      ['director', { cs: 'Režie', en: 'Director' }, 'text'],
      ['edition', { cs: 'Edice / vydání', en: 'Edition' }, 'text'],
      ['region', { cs: 'Region', en: 'Region' }, 'text'],
      ['sealed', { cs: 'Zabaleno', en: 'Sealed' }, 'bool'],
      ['code', { cs: 'Čárový kód', en: 'Barcode' }, 'barcode'],
    ],
  },
};

/* ---------------- Validation helpers ---------------- */
const id = (v) => int(Number(v), 1, Number.MAX_SAFE_INTEGER);
const opt = (v, max = 250) => (v == null || v === '' ? null : str(String(v), max));
const num = (v, min = -1e12, max = 1e12) => {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) fail('invalid_number');
  return n;
};
const year = (v) => (v == null || v === '' ? null : int(Number(v), -3000, 2100));
const pick = (v, list) => (v == null || v === '' ? null : list.includes(v) ? v : fail('invalid_choice'));
const day = (v) => (v == null || v === '' ? null : /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : fail('invalid_date'));

function nounOf(b) {
  if (b.noun == null || b.noun === '') return null;
  const n = typeof b.noun === 'string' ? JSON.parse(b.noun) : b.noun;
  const cs = Array.isArray(n.cs) ? n.cs.slice(0, 3).map((w) => str(String(w), 30)) : null;
  const en = Array.isArray(n.en) ? n.en.slice(0, 2).map((w) => str(String(w), 30)) : null;
  if (!cs || cs.length !== 3) fail('invalid_noun');
  return JSON.stringify({ cs, en: en?.length === 2 ? en : null });
}

/* ---------------- Collections ---------------- */
export function ownSpace(u, sp) {
  const s = one('SELECT * FROM spaces WHERE id=? AND user_id=?', id(sp), u);
  if (!s) fail('collection_not_found', 404);
  return s;
}
const fieldsOf = (spaceId, retired = false) => {
  const preset = PRESETS[one('SELECT preset FROM spaces WHERE id=?', spaceId)?.preset];
  return all(
    `SELECT key,label,type,unit,options,position,retired,private FROM space_fields WHERE space_id=?${retired ? '' : ' AND retired IS NULL'} ORDER BY position,key`,
    spaceId,
  ).map((f) => {
    const out = { ...f, options: f.options ? JSON.parse(f.options) : null, private: !!f.private };
    const i18n = presetTexts(preset, out);
    return i18n ? { ...out, i18n } : out;
  });
};
/** Both languages of a preset text: { cs, en } → [cs, en]; a plain text has one language only. */
const both = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? [v.cs, v.en] : null);
/**
 * A field still as its preset made it keeps the preset's Czech and English texts, so the app shows
 * it in the viewer's language and not in the language the collection was made in (a coin
 * collection made in Czech showed "Kvalita ražby" to an English collector). Stored values do not
 * change; options are paired by position. A label or options the collector changed are their own.
 */
export function presetTexts(preset, f) {
  const def = preset?.fields.find((x) => x[0] === f.key && x[2] === f.type);
  if (!def) return null;
  const out = {};
  const label = both(def[1]);
  if (label && label.includes(f.label)) out.label = label;
  const unit = both(def[3]);
  if (unit && unit.includes(f.unit)) out.unit = unit;
  const opts = both(def[4]);
  if (opts && f.options && opts.some((list) => list.length === f.options.length && list.every((o, i) => o === f.options[i])))
    out.options = opts[0].map((cs, i) => [cs, opts[1][i]]);
  return Object.keys(out).length ? out : null;
}

function summary(u, s) {
  const c = one(
    `SELECT coalesce(sum(CASE WHEN state='owned' THEN qty END),0) pieces,
       count(CASE WHEN state='owned' THEN 1 END) owned,
       count(CASE WHEN state='wanted' THEN 1 END) wanted
     FROM items WHERE space_id=? AND user_id=? AND removed IS NULL`,
    s.id,
    u,
  );
  return {
    id: s.id,
    key: String(s.id),
    kind: s.kind,
    name: s.name,
    palette: s.palette,
    mark: s.mark,
    noun: s.noun ? JSON.parse(s.noun) : null,
    preset: s.preset,
    position: s.position,
    archived: s.archived,
    ...c,
  };
}

export function listSpaces(u, { archived = false } = {}) {
  const rows = all(
    `SELECT * FROM spaces WHERE user_id=?${archived ? '' : ' AND archived IS NULL'} ORDER BY position,id`,
    u,
  );
  const order = one('SELECT space_order FROM users WHERE id=?', u)?.space_order;
  return { spaces: rows.map((s) => summary(u, s)), order: order ? JSON.parse(order) : null };
}

export function saveSpace(u, b) {
  return transaction(() => {
    const name = str(String(b.name ?? ''), 40);
    const palette = pick(b.palette, PALETTES) || 'indigo';
    const mark = pick(b.mark, MARKS) || 'box';
    if (b.id) {
      const s = ownSpace(u, b.id);
      run(
        'UPDATE spaces SET name=?,palette=?,mark=?,noun=coalesce(?,noun) WHERE id=?',
        name,
        palette,
        mark,
        b.noun !== undefined ? nounOf(b) : null,
        s.id,
      );
      return summary(u, ownSpace(u, s.id));
    }
    const preset = b.preset ? (PRESETS[b.preset] ? b.preset : fail('invalid_choice')) : 'blank';
    // A preset of its own kind (coins) decides the kind; the other presets are custom collections.
    const kind = PRESETS[preset].kind || pick(b.kind, KINDS) || 'custom';
    if (one('SELECT count(*) n FROM spaces WHERE user_id=? AND archived IS NULL', u).n >= MAX_SPACES)
      fail('too_many_collections', 409);
    const p = PRESETS[preset];
    const noun = b.noun !== undefined && b.noun !== '' ? nounOf(b) : p.noun ? JSON.stringify(p.noun) : null;
    const position = (one('SELECT max(position) m FROM spaces WHERE user_id=?', u).m ?? -1) + 1;
    const sid = Number(
      run(
        'INSERT INTO spaces(user_id,kind,name,palette,mark,noun,preset,position) VALUES(?,?,?,?,?,?,?,?)',
        u,
        kind,
        name,
        palette,
        mark,
        noun,
        preset,
        position,
      ).lastInsertRowid,
    );
    const lang = b.lang === 'cs' ? 'cs' : 'en';
    p.fields.forEach(([key, label, type, unit, options, flag], i) =>
      run(
        'INSERT INTO space_fields(space_id,key,label,type,unit,options,position,private) VALUES(?,?,?,?,?,?,?,?)',
        sid,
        key,
        inLang(label, lang),
        type,
        inLang(unit, lang) || null,
        options ? JSON.stringify(inLang(options, lang)) : null,
        i,
        flag === 'private' ? 1 : 0,
      ),
    );
    return summary(u, ownSpace(u, sid));
  });
}

/** Hide keeps everything (archived); delete removes the collection with its items for good. */
export function removeSpace(u, b) {
  const s = ownSpace(u, b.id);
  if (b.mode === 'hide') {
    run('UPDATE spaces SET archived=CURRENT_TIMESTAMP WHERE id=?', s.id);
    return { ok: true, archived: true };
  }
  if (b.mode === 'restore') {
    run('UPDATE spaces SET archived=NULL WHERE id=?', s.id);
    return { ok: true };
  }
  if (b.confirm !== s.name) fail('confirm_name');
  transaction(() => {
    run('DELETE FROM item_tags WHERE item_id IN (SELECT id FROM items WHERE space_id=?)', s.id);
    run('DELETE FROM item_photos WHERE item_id IN (SELECT id FROM items WHERE space_id=?)', s.id);
    run('DELETE FROM item_capture_files WHERE capture_id IN (SELECT c.id FROM item_captures c JOIN items i ON i.id=c.item_id WHERE i.space_id=?)', s.id);
    run('DELETE FROM item_captures WHERE item_id IN (SELECT id FROM items WHERE space_id=?)', s.id);
    run('DELETE FROM items WHERE space_id=?', s.id);
    run('DELETE FROM space_albums WHERE space_id=?', s.id);
    run('DELETE FROM space_fields WHERE space_id=?', s.id);
    run('DELETE FROM space_snapshots WHERE space_id=?', s.id);
    run('DELETE FROM spaces WHERE id=?', s.id);
  });
  return { ok: true, deleted: true };
}

/** The order of all collections in the switcher, built-in ones included ('pokemon', 'mtg', '12'). */
export function saveOrder(u, b) {
  const list = (Array.isArray(b.order) ? b.order : []).slice(0, 100).map((k) => str(String(k), 20));
  const hidden = (Array.isArray(b.hidden) ? b.hidden : []).slice(0, 100).map((k) => str(String(k), 20));
  const own = new Set(all('SELECT id FROM spaces WHERE user_id=?', u).map((r) => String(r.id)));
  const ok = (k) => /^[a-z]+$/.test(k) || own.has(k);
  const value = { order: [...new Set(list.filter(ok))], hidden: [...new Set(hidden.filter(ok))] };
  run('UPDATE users SET space_order=? WHERE id=?', JSON.stringify(value), u);
  list
    .filter((k) => own.has(k))
    .forEach((k, i) => run('UPDATE spaces SET position=? WHERE id=? AND user_id=?', i, Number(k), u));
  return value;
}

/* ---------------- Template fields ---------------- */
const slug = (label) =>
  label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+|_+$/g, '')
    .slice(0, 30) || 'pole';

/**
 * Adds or changes one field. The label and the options can change; the type of a field that
 * holds data cannot (a new field takes its place and the old one is retired, the data stays).
 */
export function saveField(u, b) {
  const s = ownSpace(u, b.space);
  const label = str(String(b.label ?? ''), 40);
  const type = pick(b.type, FIELD_TYPES) || 'text';
  const unit = type === 'dimensions' ? pick(b.unit || 'cm', LENGTH_UNITS) : opt(b.unit, 12);
  let options = null;
  if (type === 'select') {
    const raw = Array.isArray(b.options) ? b.options : String(b.options || '').split(/[\n,]/);
    options = [...new Set(raw.map((o) => String(o).trim()).filter(Boolean))].slice(0, 50).map((o) => str(o, 60));
    if (!options.length) fail('options_required');
  }
  // Unchecked checkboxes are not sent: a missing flag on an edit keeps the field as it was.
  const flag = (f) => (b.private == null ? (f?.private ?? 0) : b.private === true || b.private === 1 || b.private === '1' || b.private === 'on' ? 1 : 0);
  return transaction(() => {
    if (b.key) {
      const f = one('SELECT * FROM space_fields WHERE space_id=? AND key=?', s.id, str(b.key, 40));
      if (!f) fail('field_not_found', 404);
      if (f.type !== type) {
        const used = one(
          `SELECT count(*) n FROM items WHERE space_id=? AND json_extract(fields,'$.' || ?) IS NOT NULL`,
          s.id,
          f.key,
        ).n;
        if (used) fail('field_type_locked', 409);
      }
      run(
        'UPDATE space_fields SET label=?,type=?,unit=?,options=?,private=? WHERE space_id=? AND key=?',
        label,
        type,
        unit,
        options ? JSON.stringify(options) : null,
        flag(f),
        s.id,
        f.key,
      );
      return { fields: fieldsOf(s.id) };
    }
    const taken = new Set(all('SELECT key FROM space_fields WHERE space_id=?', s.id).map((r) => r.key));
    // Offer the similar existing field instead of a second "Rok" (design §5).
    const same = fieldsOf(s.id).find((f) => slug(f.label) === slug(label));
    if (same && !b.force) fail('field_exists', 409);
    if (taken.size >= 40) fail('too_many_fields', 409);
    let key = slug(label);
    for (let i = 2; taken.has(key) || COMMON.has(key); i++) key = slug(label).slice(0, 26) + '_' + i;
    const position = (one('SELECT max(position) m FROM space_fields WHERE space_id=?', s.id).m ?? -1) + 1;
    run(
      'INSERT INTO space_fields(space_id,key,label,type,unit,options,position,private) VALUES(?,?,?,?,?,?,?,?)',
      s.id,
      key,
      label,
      type,
      unit,
      options ? JSON.stringify(options) : null,
      position,
      flag(null),
    );
    return { key, fields: fieldsOf(s.id) };
  });
}
export function retireField(u, b) {
  const s = ownSpace(u, b.space);
  run(
    'UPDATE space_fields SET retired=CASE WHEN ? THEN NULL ELSE CURRENT_TIMESTAMP END WHERE space_id=? AND key=?',
    b.restore ? 1 : 0,
    s.id,
    str(String(b.key), 40),
  );
  return { fields: fieldsOf(s.id, true) };
}

/* ---------------- Albums ---------------- */
const albumsOf = (u, spaceId) =>
  all(
    `SELECT a.id,a.name,a.position,
       (SELECT count(*) FROM items i WHERE i.album_id=a.id AND i.removed IS NULL AND i.user_id=?) items
     FROM space_albums a WHERE a.space_id=? ORDER BY a.position,a.name`,
    u,
    spaceId,
  );
export function saveAlbum(u, b) {
  const s = ownSpace(u, b.space);
  const name = str(String(b.name ?? ''), 60);
  if (b.id) {
    const a = one('SELECT id FROM space_albums WHERE id=? AND space_id=?', id(b.id), s.id) || fail('album_not_found', 404);
    if (one('SELECT 1 FROM space_albums WHERE space_id=? AND name=? AND id<>?', s.id, name, a.id)) fail('album_exists', 409);
    run('UPDATE space_albums SET name=? WHERE id=?', name, a.id);
  } else {
    if (one('SELECT 1 FROM space_albums WHERE space_id=? AND name=?', s.id, name)) fail('album_exists', 409);
    const position = (one('SELECT max(position) m FROM space_albums WHERE space_id=?', s.id).m ?? -1) + 1;
    run('INSERT INTO space_albums(space_id,name,position) VALUES(?,?,?)', s.id, name, position);
  }
  return { albums: albumsOf(u, s.id) };
}
export function removeAlbum(u, b) {
  const s = ownSpace(u, b.space);
  const a = one('SELECT id FROM space_albums WHERE id=? AND space_id=?', id(b.id), s.id) || fail('album_not_found', 404);
  // The items stay, only without an album.
  transaction(() => {
    run('UPDATE items SET album_id=NULL WHERE album_id=? AND user_id=?', a.id, u);
    run('DELETE FROM space_albums WHERE id=?', a.id);
  });
  return { albums: albumsOf(u, s.id) };
}

/* ---------------- Items ---------------- */
const COMMON = new Set([
  'title', 'qty', 'state', 'album', 'year_from', 'year_to', 'country', 'condition', 'face_value', 'face_unit',
  'est_amount', 'est_currency', 'est_source', 'est_date', 'paid_amount', 'paid_currency', 'acquired', 'origin',
  'location', 'note', 'tags', 'ident',
]);

/**
 * A dimensions value: {l, w, h} in the field's unit, from an object, from the form's
 * f_<key>__l / __w / __h inputs or from text like "38 x 26 x 19". Missing sides stay out;
 * an all-empty value clears the field. Returns undefined when the input does not mention it.
 */
function dimensionsOf(key, input) {
  let v = input['f_' + key] ?? input.fields?.[key];
  const parts = ['l', 'w', 'h'].map((k) => input['f_' + key + '__' + k]);
  if (v === undefined && parts.every((p) => p === undefined)) return undefined;
  if (v === undefined || v === '') v = { l: parts[0], w: parts[1], h: parts[2] };
  else if (typeof v === 'string') {
    const n = v.split(/\s*[x×*]\s*/i);
    if (n.length > 3) fail('invalid_dimensions');
    v = { l: n[0], w: n[1], h: n[2] };
  } else if (typeof v !== 'object' || v === null || Array.isArray(v)) fail('invalid_dimensions');
  const out = {};
  for (const k of ['l', 'w', 'h']) {
    const n = num(v[k], 0, 1e6);
    if (n != null) out[k] = n;
  }
  return Object.keys(out).length ? out : null;
}
/** "38 × 26 × 19" (sides that are missing show as "?"); empty for no value. */
export const dimensionsText = (d) =>
  d && typeof d === 'object' ? ['l', 'w', 'h'].map((k) => (d[k] == null ? '?' : String(d[k]))).join(' × ') : d ?? null;
/** http(s) links only, so a stored value can never become a javascript: link. */
function urlOf(v) {
  const text = str(String(v).trim(), 500);
  let u;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : 'https://' + text);
  } catch {
    fail('invalid_url');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') fail('invalid_url');
  return u.href;
}

function templateValues(s, input, before = {}) {
  const out = { ...before };
  for (const f of fieldsOf(s.id)) {
    if (f.type === 'dimensions') {
      const d = dimensionsOf(f.key, input);
      if (d === undefined) continue;
      if (d === null) delete out[f.key];
      else out[f.key] = d;
      continue;
    }
    const v = input['f_' + f.key] ?? input.fields?.[f.key];
    if (v === undefined) continue;
    if (v === '' || v == null) {
      delete out[f.key];
      continue;
    }
    if (f.type === 'number') out[f.key] = num(v);
    else if (f.type === 'bool') out[f.key] = v === true || v === 'on' || v === '1' || v === 'true';
    else if (f.type === 'date') out[f.key] = day(v);
    else if (f.type === 'select') out[f.key] = f.options.includes(v) ? v : fail('invalid_choice');
    else if (f.type === 'url') out[f.key] = urlOf(v);
    else if (f.type === 'barcode') out[f.key] = (normalizeBarcode(v) || fail('invalid_barcode')).code;
    else if (f.type === 'longtext') out[f.key] = str(String(v), 4000);
    else out[f.key] = str(String(v), 500);
  }
  return out;
}
function tagsOf(v) {
  if (v == null) return null;
  const raw = Array.isArray(v) ? v : String(v).split(',');
  return [...new Set(raw.map((x) => String(x).trim().toLowerCase()).filter(Boolean))].slice(0, 20).map((x) => str(x, 40));
}
const itemRow = (u, iid) => one('SELECT * FROM items WHERE id=? AND user_id=? AND removed IS NULL', id(iid), u);
export function ownItem(u, iid) {
  return itemRow(u, iid) || fail('item_not_found', 404);
}

/** Creates or updates an item (POST v2/items). Only the fields present in the body change. */
export function saveItem(u, b) {
  const before = b.id ? ownItem(u, b.id) : null;
  const s = ownSpace(u, before ? before.space_id : b.space);
  if (!before && one('SELECT count(*) n FROM items WHERE user_id=? AND removed IS NULL', u).n >= MAX_ITEMS)
    fail('too_many_items', 409);
  const has = (k) => Object.hasOwn(b, k);
  const v = (k, parse, fallback) => (has(k) ? parse(b[k]) : before ? before[k] : fallback);
  const estAmount = v('est_amount', (x) => num(x, 0), null);
  const paidAmount = v('paid_amount', (x) => num(x, 0), null);
  const row = {
    title: has('title') || !before ? str(String(b.title ?? ''), 200) : before.title,
    qty: has('qty') ? int(Number(b.qty || 1), 1, 999999) : before?.qty ?? 1,
    state: v('state', (x) => pick(x, ['owned', 'wanted']) || 'owned', 'owned'),
    album_id: has('album')
      ? b.album
        ? (one('SELECT id FROM space_albums WHERE id=? AND space_id=?', id(b.album), s.id) || fail('album_not_found', 404)).id
        : null
      : before?.album_id ?? null,
    year_from: v('year_from', year, null),
    year_to: v('year_to', year, null),
    country: v('country', (x) => opt(x, 60), null),
    condition: v('condition', (x) => opt(x, 40), null),
    face_value: v('face_value', (x) => num(x, 0), null),
    face_unit: v('face_unit', (x) => opt(x, 12), null),
    est_amount: estAmount,
    est_currency: estAmount == null ? null : v('est_currency', (x) => pick(x, CURRENCIES), null) || 'CZK',
    est_source: estAmount == null ? null : v('est_source', (x) => opt(x, 120), null),
    est_date: estAmount == null ? null : v('est_date', day, null),
    paid_amount: paidAmount,
    paid_currency: paidAmount == null ? null : v('paid_currency', (x) => pick(x, CURRENCIES), null) || 'CZK',
    acquired: v('acquired', day, null),
    origin: v('origin', (x) => pick(x, ORIGINS), null),
    location: v('location', (x) => opt(x, 120), null),
    note: v('note', (x) => opt(x, 4000), null),
    catalog_ref: v('catalog_ref', (x) => (x == null || x === '' ? null : CATALOG_REF.test(String(x)) ? String(x) : fail('invalid_catalog_ref')), null),
    ident: has('ident') && b.ident ? pick(b.ident, ['unknown', 'identified', 'verified']) : before?.ident ?? 'unknown',
  };
  if (row.year_from != null && row.year_to != null && row.year_to < row.year_from) fail('invalid_years');
  // "Určeno" once country and year are filled, unless the collector chose otherwise.
  if (!b.ident && row.ident === 'unknown' && row.country && row.year_from != null) row.ident = 'identified';
  const fields = JSON.stringify(templateValues(s, b, before ? JSON.parse(before.fields) : {}));
  const tags = tagsOf(b.tags);
  const cols = Object.keys(row);
  return transaction(() => {
    let iid;
    if (before) {
      run(
        `UPDATE items SET ${cols.map((c) => c + '=?').join(',')},fields=?,updated=CURRENT_TIMESTAMP WHERE id=?`,
        ...cols.map((c) => row[c]),
        fields,
        before.id,
      );
      iid = before.id;
    } else {
      iid = Number(
        run(
          `INSERT INTO items(user_id,space_id,${cols.join(',')},fields) VALUES(?,?,${cols.map(() => '?').join(',')},?)`,
          u,
          s.id,
          ...cols.map((c) => row[c]),
          fields,
        ).lastInsertRowid,
      );
    }
    if (tags) {
      run('DELETE FROM item_tags WHERE item_id=?', iid);
      for (const tag of tags) run('INSERT INTO item_tags(item_id,tag) VALUES(?,?)', iid, tag);
    }
    return itemView(u, iid);
  });
}

/** Set by server/collections-captures.mjs, which imports this module (no import cycle). */
export const captureHook = { list: () => [] };
export function itemView(u, iid) {
  const i = ownItem(u, iid);
  return {
    ...i,
    fields: JSON.parse(i.fields),
    ai_fields: JSON.parse(i.ai_fields),
    tags: all('SELECT tag FROM item_tags WHERE item_id=? ORDER BY tag', i.id).map((r) => r.tag),
    album: i.album_id ? one('SELECT name FROM space_albums WHERE id=?', i.album_id)?.name : null,
    photos: all('SELECT id,role,position,width,height FROM item_photos WHERE item_id=? ORDER BY position,id', i.id),
    // Spacesnaiper records with their previews (server/collections-captures.mjs fills the hook).
    captures: captureHook.list(i.id),
  };
}

export function removeItem(u, b) {
  const i = ownItem(u, b.id);
  run('UPDATE items SET removed=CURRENT_TIMESTAMP WHERE id=?', i.id);
  return { ok: true, space: i.space_id };
}
/** Splits n pieces off into a new item with the same data (its own photos or condition follow). */
export function splitItem(u, b) {
  const i = ownItem(u, b.id);
  const n = int(Number(b.qty || 1), 1, i.qty - 1 || fail('nothing_to_split'));
  return transaction(() => {
    run('UPDATE items SET qty=qty-?,updated=CURRENT_TIMESTAMP WHERE id=?', n, i.id);
    const cols = all('PRAGMA table_info(items)')
      .map((c) => c.name)
      .filter((c) => !['id', 'qty', 'created', 'updated'].includes(c));
    const nid = Number(
      run(`INSERT INTO items(${cols.join(',')},qty) SELECT ${cols.join(',')},? FROM items WHERE id=?`, n, i.id).lastInsertRowid,
    );
    run('INSERT INTO item_tags(item_id,tag) SELECT ?,tag FROM item_tags WHERE item_id=?', nid, i.id);
    return { from: itemView(u, i.id), item: itemView(u, nid) };
  });
}

const SORTS = {
  new: 'i.created DESC,i.id DESC',
  title: 'i.title COLLATE NOCASE,i.id',
  year: 'i.year_from IS NULL,i.year_from,i.title COLLATE NOCASE',
  value: 'i.est_amount IS NULL,i.est_amount*i.qty DESC,i.id DESC',
};

/** GET v2/items?sp=&q=&state=&album=&tag=&country=&ident=&decade=&face=&sort=&page= */
export function listItems(u, q) {
  const s = ownSpace(u, q.sp);
  const where = ['i.user_id=?', 'i.space_id=?', 'i.removed IS NULL'],
    args = [u, s.id];
  where.push('i.state=?');
  args.push(q.state === 'wanted' ? 'wanted' : 'owned');
  if (q.album === 'none') where.push('i.album_id IS NULL');
  else if (q.album) (where.push('i.album_id=?'), args.push(id(q.album)));
  if (q.tag) (where.push('EXISTS(SELECT 1 FROM item_tags t WHERE t.item_id=i.id AND t.tag=?)'), args.push(str(q.tag, 40)));
  if (q.country) (where.push('i.country=?'), args.push(str(q.country, 60)));
  if (q.ident) (where.push('i.ident=?'), args.push(pick(q.ident, ['unknown', 'identified', 'verified'])));
  if (q.unpriced) where.push('i.est_amount IS NULL');
  // ?decade=1990 is the ten years from it; ?face=200 Kč is a face value with its unit.
  const decade = Number(q.decade);
  if (q.decade != null && q.decade !== '') {
    if (Number.isInteger(decade) && decade % 10 === 0) (where.push('i.year_from>=? AND i.year_from<?'), args.push(decade, decade + 10));
    else where.push('0');
  }
  if (q.face) {
    const [, value, unit] = /^(-?\d+(?:\.\d+)?)\s*(.*)$/.exec(String(q.face).trim()) || [];
    if (value == null) where.push('0');
    else (where.push("i.face_value=? AND coalesce(i.face_unit,'')=?"), args.push(Number(value), str(unit, 20) || ''));
  }
  if (q.q) {
    // Plain text: LIKE wildcards in the query are escaped (same rule as the card search).
    const like = '%' + String(q.q).slice(0, 80).replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    where.push(
      `(i.title LIKE ? ESCAPE '\\' OR i.note LIKE ? ESCAPE '\\' OR i.country LIKE ? ESCAPE '\\' OR i.location LIKE ? ESCAPE '\\'
        OR i.fields LIKE ? ESCAPE '\\' OR EXISTS(SELECT 1 FROM item_tags t WHERE t.item_id=i.id AND t.tag LIKE ? ESCAPE '\\'))`,
    );
    args.push(like, like, like, like, like, like);
  }
  // Template fields of type select / bool filter as f_<key>=value.
  for (const f of fieldsOf(s.id)) {
    const val = q['f_' + f.key];
    if (val == null || val === '' || !['select', 'bool'].includes(f.type)) continue;
    where.push(`json_extract(i.fields,'$.' || ?) = ?`);
    args.push(f.key, f.type === 'bool' ? (val === '1' || val === 'true' ? 1 : 0) : str(val, 60));
  }
  const page = Math.max(1, Math.min(10000, Number(q.page) || 1));
  const total = one(`SELECT count(*) n FROM items i WHERE ${where.join(' AND ')}`, ...args).n;
  const rows = all(
    `SELECT i.id,i.title,i.qty,i.state,i.year_from,i.year_to,i.country,i.condition,i.est_amount,i.est_currency,
       i.face_value,i.face_unit,i.ident,i.album_id,i.location,
       (SELECT id FROM item_photos p WHERE p.item_id=i.id ORDER BY p.role<>'front',p.position,p.id LIMIT 1) photo
     FROM items i WHERE ${where.join(' AND ')} ORDER BY ${SORTS[q.sort] || SORTS.new} LIMIT ? OFFSET ?`,
    ...args,
    PAGE,
    (page - 1) * PAGE,
  );
  return { space: summary(u, s), items: rows, total, page, pages: Math.max(1, Math.ceil(total / PAGE)) };
}

/** Everything the screens of one collection need besides its items: template, albums, filters. */
export function spaceDetail(u, sp) {
  const s = ownSpace(u, sp);
  return {
    space: summary(u, s),
    fields: fieldsOf(s.id),
    retired: fieldsOf(s.id, true).filter((f) => f.retired),
    albums: albumsOf(u, s.id),
    tags: all(
      `SELECT t.tag,count(*) n FROM item_tags t JOIN items i ON i.id=t.item_id
       WHERE i.space_id=? AND i.user_id=? AND i.removed IS NULL GROUP BY t.tag ORDER BY n DESC,t.tag LIMIT 50`,
      s.id,
      u,
    ),
    countries: all(
      `SELECT country,count(*) n FROM items WHERE space_id=? AND user_id=? AND removed IS NULL AND country IS NOT NULL
       GROUP BY country ORDER BY n DESC LIMIT 50`,
      s.id,
      u,
    ),
    // Values the template's select and yes/no fields really hold: a filter offers only those.
    field_values: Object.fromEntries(
      fieldsOf(s.id)
        .filter((f) => ['select', 'bool'].includes(f.type))
        .map((f) => [
          f.key,
          all(
            `SELECT DISTINCT json_extract(fields,'$.' || ?) v FROM items WHERE space_id=? AND user_id=? AND removed IS NULL
             AND json_extract(fields,'$.' || ?) IS NOT NULL AND json_extract(fields,'$.' || ?)<>'' LIMIT 60`,
            f.key,
            s.id,
            u,
            f.key,
            f.key,
          ).map((r) => r.v),
        ]),
    ),
    // Face values and decades the collection really has: the list filters by them.
    faces: all(
      `SELECT face_value,face_unit,count(*) n FROM items WHERE space_id=? AND user_id=? AND removed IS NULL AND face_value IS NOT NULL
       GROUP BY face_value,face_unit ORDER BY face_unit,face_value LIMIT 60`,
      s.id,
      u,
    ),
    decades: all(
      `SELECT (year_from/10)*10 decade,count(*) n FROM items WHERE space_id=? AND user_id=? AND removed IS NULL AND year_from IS NOT NULL
       GROUP BY decade ORDER BY decade`,
      s.id,
      u,
    ),
  };
}

/** Estimates × pieces of the owned items of collection `s`, in `cur`. */
function valueIn(u, s, cur) {
  const rows = all(
    `SELECT id,title,qty,est_amount,est_currency,paid_amount,paid_currency,album_id FROM items
     WHERE space_id=? AND user_id=? AND removed IS NULL AND state='owned'`,
    s.id,
    u,
  );
  let amount = 0,
    paid = 0,
    priced = 0,
    unconverted = 0;
  const top = [];
  for (const r of rows) {
    if (r.paid_amount != null) paid += (convert(r.paid_amount, r.paid_currency, cur) ?? 0) * r.qty;
    if (r.est_amount == null) continue;
    const one_ = convert(r.est_amount, r.est_currency, cur);
    if (one_ == null) {
      unconverted++;
      continue;
    }
    priced++;
    amount += one_ * r.qty;
    top.push({ id: r.id, title: r.title, qty: r.qty, amount: round2(one_ * r.qty) });
  }
  top.sort((a, b) => b.amount - a.amount);
  return { amount: round2(amount), paid: round2(paid), priced, items: rows.length, unconverted, top };
}
const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Stores the day's value point of a collection (space_snapshots, in CZK, Prague day like the
 * Pokémon portfolio). Only for registered accounts, and only once the collection holds something
 * or already has a history (a collection emptied later still records its zero). Without a fresh
 * ČNB rate an estimate in € or $ cannot be counted, so the day keeps its last full point instead
 * of a partial sum.
 */
function recordPoint(s, czk, day = pragueDay()) {
  if (czk.unconverted) return;
  if (!one('SELECT 1 FROM users WHERE id=? AND password IS NOT NULL', s.user_id)) return;
  if (!czk.items && !one('SELECT 1 FROM space_snapshots WHERE space_id=?', s.id)) return;
  run(
    `INSERT INTO space_snapshots(space_id,day,amount,currency,priced,items) VALUES(?,?,?,?,?,?)
     ON CONFLICT(space_id,day) DO UPDATE SET amount=excluded.amount,priced=excluded.priced,items=excluded.items`,
    s.id,
    day,
    czk.amount,
    'CZK',
    czk.priced,
    czk.items,
  );
}

/**
 * Value of a collection: estimates × pieces converted to the shown currency. An item without an
 * estimate does not count as zero; "priced 34 of 120" says how many are valued. Opening it stores
 * today's point, so the history grows with use and not only with the daily job; the history is
 * shown in the chosen currency at today's rate.
 */
export function spaceValue(u, sp, currency = 'CZK') {
  const s = ownSpace(u, sp);
  const cur = CURRENCIES.includes(currency) ? currency : 'CZK';
  const v = valueIn(u, s, cur);
  recordPoint(s, cur === 'CZK' ? v : valueIn(u, s, 'CZK'));
  const history = all('SELECT day,amount,currency,priced,items FROM space_snapshots WHERE space_id=? ORDER BY day', s.id)
    .map((h) => ({ ...h, amount: h.currency === cur ? h.amount : convert(h.amount, h.currency, cur), currency: cur }))
    .filter((h) => h.amount != null)
    .map((h) => ({ ...h, amount: round2(h.amount) }));
  return { space: summary(u, s), currency: cur, ...v, top: v.top.slice(0, 10), history };
}

/** One value point per collection and day, for every registered account (the daily job in main.mjs). */
export function snapshotSpaces(day = pragueDay()) {
  let n = 0;
  for (const s of all(
    'SELECT s.id,s.user_id FROM spaces s JOIN users u ON u.id=s.user_id WHERE s.archived IS NULL AND u.password IS NOT NULL',
  )) {
    recordPoint(s, valueIn(s.user_id, s, 'CZK'), day);
    n++;
  }
  return n;
}

/** Overview of a collection: totals, newest items, by album / tag / country / period. */
export function spaceOverview(u, sp) {
  const s = ownSpace(u, sp);
  const base = 'FROM items WHERE space_id=? AND user_id=? AND removed IS NULL';
  const value = spaceValue(u, s.id);
  return {
    space: summary(u, s),
    value: { amount: value.amount, currency: value.currency, priced: value.priced, items: value.items },
    unidentified: one(`SELECT count(*) n ${base} AND state='owned' AND ident='unknown'`, s.id, u).n,
    newest: all(
      `SELECT i.id,i.title,i.qty,i.year_from,i.country,i.est_amount,i.est_currency,
         (SELECT id FROM item_photos p WHERE p.item_id=i.id ORDER BY p.role<>'front',p.position,p.id LIMIT 1) photo
       FROM items i WHERE i.space_id=? AND i.user_id=? AND i.removed IS NULL AND i.state='owned' ORDER BY i.created DESC,i.id DESC LIMIT 8`,
      s.id,
      u,
    ),
    albums: albumsOf(u, s.id),
    countries: all(`SELECT country,count(*) n ${base} AND state='owned' AND country IS NOT NULL GROUP BY country ORDER BY n DESC LIMIT 8`, s.id, u),
    decades: all(
      `SELECT (year_from/10)*10 decade,count(*) n ${base} AND state='owned' AND year_from IS NOT NULL GROUP BY decade ORDER BY decade`,
      s.id,
      u,
    ),
  };
}

/* ---------------- CSV export ---------------- */
const csvCell = (v) => {
  if (v == null) return '';
  let s = typeof v === 'boolean' ? (v ? 'ano' : 'ne') : String(v);
  // Formula injection: a cell starting with = + - @ is read as text by spreadsheets.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
/** The collection as CSV; `withPrivate: false` leaves out private fields (a list to hand to someone). */
export function exportCsv(u, sp, { withPrivate = true } = {}) {
  const s = ownSpace(u, sp);
  const fields = fieldsOf(s.id, true).filter((x) => withPrivate || !x.private);
  const head = [
    'id', 'stav', 'název', 'počet', 'rok od', 'rok do', 'země', 'kondice', 'nominál', 'jednotka', 'odhad', 'měna odhadu',
    'zdroj odhadu', 'datum odhadu', 'cena pořízení', 'měna pořízení', 'pořízeno', 'odkud', 'album', 'umístění', 'štítky',
    'určení', 'poznámka', ...fields.map((f) => f.label + (f.unit ? ' (' + f.unit + ')' : '')),
  ];
  const rows = all(
    `SELECT i.*,a.name album_name,(SELECT group_concat(tag,', ') FROM item_tags t WHERE t.item_id=i.id) tag_list
     FROM items i LEFT JOIN space_albums a ON a.id=i.album_id
     WHERE i.space_id=? AND i.user_id=? AND i.removed IS NULL ORDER BY i.id`,
    s.id,
    u,
  );
  const lines = [head.map(csvCell).join(',')];
  for (const r of rows) {
    const f = JSON.parse(r.fields);
    lines.push(
      [
        r.id, r.state === 'wanted' ? 'hledám' : 'vlastním', r.title, r.qty, r.year_from, r.year_to, r.country, r.condition,
        r.face_value, r.face_unit, r.est_amount, r.est_currency, r.est_source, r.est_date, r.paid_amount, r.paid_currency,
        r.acquired, r.origin, r.album_name, r.location, r.tag_list, r.ident, r.note,
        ...fields.map((x) => (x.type === 'dimensions' ? dimensionsText(f[x.key]) : f[x.key])),
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return { name: s.name, csv: '﻿' + lines.join('\r\n') + '\r\n' };
}

/* ---------------- Routes ---------------- */
register({
  'GET collections': { auth: 'user', fn: ({ u, q }) => ({ ...listSpaces(u, { archived: q.archived === '1' }), presets: presetList(q.lang === 'cs' ? 'cs' : 'en') }) },
  'POST collections': { auth: 'user', fn: ({ u, b }) => saveSpace(u, b) },
  'POST collections/remove': { auth: 'user', fn: ({ u, b }) => removeSpace(u, b) },
  'POST collections/order': { auth: 'user', fn: ({ u, b }) => saveOrder(u, b) },
  'GET collection': { auth: 'user', fn: ({ u, q }) => spaceDetail(u, q.sp) },
  'GET collection/overview': { auth: 'user', fn: ({ u, q }) => spaceOverview(u, q.sp) },
  'GET collection/value': { auth: 'user', fn: ({ u, q }) => spaceValue(u, q.sp, q.currency) },
  'POST collection/field': { auth: 'user', fn: ({ u, b }) => saveField(u, b) },
  'POST collection/field-retire': { auth: 'user', fn: ({ u, b }) => retireField(u, b) },
  'POST collection/album': { auth: 'user', fn: ({ u, b }) => saveAlbum(u, b) },
  'POST collection/album-remove': { auth: 'user', fn: ({ u, b }) => removeAlbum(u, b) },
  'GET items': { auth: 'user', fn: ({ u, q }) => listItems(u, q) },
  'GET item': { auth: 'user', fn: ({ u, q }) => itemView(u, q.id) },
  'POST items': { auth: 'user', fn: ({ u, b }) => saveItem(u, b) },
  'POST items/remove': { auth: 'user', fn: ({ u, b }) => removeItem(u, b) },
  'POST items/split': { auth: 'user', fn: ({ u, b }) => splitItem(u, b) },
  'GET collection/export': {
    auth: 'user',
    fn: ({ u, q, res }) => {
      const { name, csv } = exportCsv(u, q.sp, { withPrivate: q.private !== '0' });
      const file = (name.normalize('NFD').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'sbirka') + '.csv';
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${file}"`,
        'Cache-Control': 'no-store',
      });
      res.end(csv);
    },
  },
});

function presetList(lang) {
  return Object.entries(PRESETS).map(([key, p]) => ({
    key, kind: p.kind || 'custom', group: p.group || 'other', capture: p.capture || 'photo',
    name: p.name, palette: p.palette, mark: p.mark, noun: p.noun, fields: p.fields.map((f) => inLang(f[1], lang)),
  }));
}
