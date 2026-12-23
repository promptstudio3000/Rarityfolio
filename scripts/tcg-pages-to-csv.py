"""Convert TCG Collector collection pages, saved by the collector in their own browser, to the CSV
that Rarityfolio's Import screen reads. Works offline: never contacts TCG Collector.

  python3 -I scripts/tcg-pages-to-csv.py FOLDER_WITH_HTML PROFILE_ID out.csv [--partial]

Pages are recognised by content, so file names do not matter and a page saved twice counts once.
"""
import csv
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

VOID = {'img', 'br', 'input', 'meta', 'link', 'hr', 'source', 'wbr'}
# Only the language ID seen on real pages is known. Others stop the conversion instead of guessing.
LANGUAGES = {1: 'English'}
HEADER = ['TCG region', 'Expansion', 'Card number', 'Card name', 'Card variant', 'Card language', 'Quantity']


class Labels(HTMLParser):
    def __init__(self):
        super().__init__()
        self.cards, self.current, self.number = {}, None, False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        cs = (a.get('class') or '').split()
        if 'card-image-grid-item' in cs and a.get('data-card-id'):
            self.current = self.cards.setdefault(a['data-card-id'], {})
        if self.current is None:
            return
        if 'card-image-grid-item-link' in cs:
            self.current['title'] = a.get('title') or ''
        if 'card-image-grid-item-info-overlay-expansion-symbol' in cs:
            self.current['set'] = a.get('alt') or ''
        if 'card-image-grid-item-info-overlay-number' in cs:
            self.number = True

    def handle_endtag(self, tag):
        if tag == 'div':
            self.number = False

    def handle_data(self, value):
        if self.number and value.strip():
            self.current['number'] = value.strip()


def read_page(text, where):
    start = re.search(r'\bappState:\s*(?=\{)', text)
    if not start:
        raise ValueError(f'{where}: no collection data (save it as "HTML only" / page source)')
    data, _ = json.JSONDecoder().raw_decode(text[start.end():])
    # The key was renamed after the first conversion in November 2026.
    variants = data.get('idToCardVariantTypeDtoMapOfCards') or data.get('idToCardVariantTypeDtoMap')
    if variants is None or 'cardIdToCardCollectionCardDtoMap' not in data:
        raise ValueError(f'{where}: not a collection card list, or its format changed')
    labels = Labels()
    labels.feed(text)
    cards = {}
    for cid, entry in data['cardIdToCardCollectionCardDtoMap'].items():
        label = labels.cards.get(cid)
        if not label or not label.get('title'):
            raise ValueError(f'{where}: card {cid} has no label (use the image view)')
        # "Pikachu (30th Celebration 040/128)": the last bracket holds set and number.
        name, _, tail = label['title'].rpartition(' (')
        number, set_name = label.get('number', ''), label.get('set', '')
        tail = tail[:-1] if tail.endswith(')') else tail
        if not set_name and number and tail.endswith(' ' + number):
            set_name = tail[:-len(number) - 1]
        rows = {}
        for e in entry['entries']:
            qty, lang = e['cardCount'], e['cardLanguageId']
            if type(qty) is not int or qty < 1:
                raise ValueError(f'{where}: invalid quantity on card {cid}')
            if lang not in LANGUAGES:
                raise ValueError(f'{where}: unknown language ID {lang} on card {cid}')
            key = (variants[str(e['cardVariantTypeId'])]['name'], LANGUAGES[lang])
            rows[key] = rows.get(key, 0) + qty
        cards[cid] = (set_name, number, name or label['title'], rows)
    return str(data['publicCardCollectionUserDto']['id']), data['totalCardCount'], cards


def convert(folder, profile):
    total, cards = None, {}
    files = sorted(p for p in Path(folder).rglob('*') if p.suffix.lower() in ('.html', '.htm'))
    for f in files:
        owner, count, page = read_page(f.read_text(encoding='utf-8'), f.name)
        if owner != str(profile):
            raise ValueError(f'{f.name}: page of another profile')
        if total is not None and total != count:
            raise ValueError(f'{f.name}: the collection changed while pages were being saved')
        total = count
        for cid, card in page.items():
            if cid in cards and cards[cid] != card:
                raise ValueError(f'{f.name}: card {cid} differs between pages')
            cards[cid] = card
    if total is None:
        raise ValueError('No HTML pages found')
    return total, cards


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if a != '--partial']
    if len(args) != 3:
        raise SystemExit(__doc__)
    try:
        total, cards = convert(args[0], args[1])
    except ValueError as error:
        raise SystemExit(str(error))
    if len(cards) != total and '--partial' not in sys.argv:
        raise SystemExit(f'Pages hold {len(cards)} of {total} cards; some pages are missing')
    copies = 0
    with open(args[2], 'w', newline='', encoding='utf-8') as out:
        w = csv.writer(out)
        w.writerow(HEADER)
        for set_name, number, name, rows in cards.values():
            for (variant, lang), qty in rows.items():
                w.writerow(['Intl', set_name, number, name, variant, lang, qty])
                copies += qty
    print(f'{len(cards)} of {total} cards, {copies} copies')
