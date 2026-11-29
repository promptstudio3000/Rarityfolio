"""Extract only public ownership fields from TCG Collector pages saved by the collector."""
import html
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

class CardLabels(HTMLParser):
    def __init__(self):
        super().__init__()
        self.cards = {}
        self.current = None
        self.number = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        cs = (a.get('class') or '').split()
        if 'card-image-grid-item' in cs:
            self.current = a['data-card-id']
            self.cards[self.current] = {}
        if self.current is None:
            return
        item = self.cards[self.current]
        if 'card-image-grid-item-link' in cs:
            item.update(title=a['title'], path=a['href'])
        if 'card-image-grid-item-info-overlay-expansion-symbol' in cs:
            item['set'] = a['alt']
        if 'card-image-grid-item-info-overlay-number' in cs:
            self.number = True

    def handle_endtag(self, tag):
        if tag == 'div':
            self.number = False

    def handle_data(self, value):
        if self.number and value.strip():
            self.cards[self.current]['number'] = value.strip()

def extract(directory, profile_id):
    cards = {}
    total = None
    for file in sorted(directory.glob('*.html'), key=lambda f: int(f.stem)):
        page = file.read_text()
        start = re.search(r'\bappState:\s*(?=\{)', page)
        if not start:
            raise ValueError(f'Missing collection state in {file.name}')
        data, _ = json.JSONDecoder().raw_decode(page[start.end():])
        owner = data['publicCardCollectionUserDto']
        assert str(owner['id']) == profile_id and data['totalCardCount'] > 0
        if total is not None and data['totalCardCount'] != total:
            raise ValueError('Collection size changed during export')
        total = data['totalCardCount']
        labels = CardLabels()
        labels.feed(page)
        for cid, entry in data['cardIdToCardCollectionCardDtoMap'].items():
            label = labels.cards[cid]
            name = label['title'].rsplit(' (',1)[0]
            assert label['path'].startswith('/cards/'+cid+'/')
            rows = {}
            for original in entry['entries']:
                vid, lang, qty = original['cardVariantTypeId'], original['cardLanguageId'], original['cardCount']
                if not isinstance(qty,int) or qty < 1:
                    raise ValueError('Invalid source quantity')
                variant = data['idToCardVariantTypeDtoMap'][str(vid)]['name']
                key = (vid,lang)
                if key not in rows:
                    rows[key] = dict(variant_id=vid,variant=variant,language_id=lang,qty=0)
                rows[key]['qty'] += qty
            set_name = label.get('set','')
            card_number = label.get('number','')
            suffix = label['title'][len(name)+2:-1]
            if not set_name and card_number and suffix.endswith(' '+card_number):
                set_name = suffix[:-len(card_number)-1]
            card = dict(id=cid,name=name,set=set_name,number=card_number,
                        source='https://www.tcgcollector.com'+label['path'], rows=list(rows.values()))
            if cid in cards and cards[cid]!=card:
                raise ValueError('Conflicting duplicate source card '+cid)
            cards[cid]=card
    if not total:
        raise ValueError('No collection pages')
    return dict(provider_id=profile_id,display_name=owner['displayName'],expected_cards=total,cards=list(cards.values()))

if __name__=='__main__':
    result=extract(Path(sys.argv[1]),sys.argv[2])
    if '--partial' not in sys.argv and len(result['cards'])!=result['expected_cards']:
        raise SystemExit(f"Received {len(result['cards'])} of {result['expected_cards']} cards")
    with open(sys.argv[3],'w') as out:
        json.dump(result,out,ensure_ascii=False)
    print(len(result['cards']),'source cards, expected',result['expected_cards'])
