#!/usr/bin/env python3
"""Add dated, identifiable TCGplayer distribution printings to a pinned TCGdex catalogue.

python3 distribution.py --source raw.json --catalog catalog.json.gz --feeds distribution --out out
Feed snapshots & SHA-256 are provided. See README.
"""
import argparse, collections, gzip, hashlib, json, re, unicodedata
from pathlib import Path

GROUPS = {
  3179: ('Trick or Trade','2022'), 23266:('Trick or Trade','2023'), 23561:('Trick or Trade','2024'),
  2374: ('Holiday Calendar',''), 2545: ('Holiday Calendar',''),
  3051: ('Battle Academy','2022'), 23520:('Battle Academy','2024'), 22880:('Prize Pack',''),
}
FINISH = {'Normal':'Normal', 'Holofoil':'Holo', 'Reverse Holofoil':'Reverse'}

def read(p):
    return json.loads(gzip.decompress(p.read_bytes()) if p.suffix=='.gz' else p.read_bytes())
def name_fold(name):
    return ' '.join(unicodedata.normalize('NFKC',name).replace('’',"'").replace('–','-').casefold().split())
def number_fold(s):
    return str(int(s)) if re.fullmatch(r'\d+',s) else s.upper()
def signature(s):
    return tuple(number_fold(x.strip()) for x in s.split('/'))
def base_name(s):
    return re.split(r'\s+-\s+|\s+\(',s,1)[0].strip()
def variant_of(p):
    stamps=p.get('stamp',[])
    if 'trick-or-trade' in stamps:return 'Trick or Trade'
    if 'player-rewards-program' in stamps:return 'Prize Pack'
    return None
def write_json(out,obj):
    out.write_text(json.dumps(obj,ensure_ascii=False,indent=2)+'\n')

def main():
    ap=argparse.ArgumentParser()
    for key in ('source','catalog','feeds','out'): ap.add_argument('--'+key,type=Path,required=True)
    args=ap.parse_args();args.out.mkdir(exist_ok=True,parents=True)
    source=read(args.source);catalog=read(args.catalog)
    exact=collections.defaultdict(set); by_market=collections.defaultdict(list); existing=collections.defaultdict(list)
    for s in source:
        for row in s['cards']:
            card=row['card']; num=row['file'][:-3]; id=s['set']['id']+'-'+num
            den=str(s['set']['cardCount']['official'])
            exact[(name_fold(card['name']),number_fold(num),number_fold(den))].add(id)
            for p in card.get('variants') or []:
                if isinstance(p,dict) and ('languages' not in p or 'en' in p['languages']):
                    market_id=p.get('thirdParty',{}).get('tcgplayer')
                    if market_id:by_market[market_id].append((id,p))
    for p in catalog['printings']:existing[(p['card_id'],p['variant'])].append(p)
    new=[];coverage=[];review=[];seen=set(); stats={}
    for g,(variant,year) in GROUPS.items():
        products=read(args.feeds/f'{g}.json')['results']; prices=read(args.feeds/f'{g}.prices.json')['results']
        finishes=collections.defaultdict(set)
        for p in prices:
            if p['subTypeName'] in FINISH:finishes[p['productId']].add(FINISH[p['subTypeName']])
        counts=collections.Counter()
        for product in sorted(products,key=lambda p:p['productId']):
            pid=product['productId']; title=product['name']
            if variant=='Holiday Calendar' and 'holiday calendar' not in title.lower():continue
            fields={i['name']:i['value'] for i in product.get('extendedData',[])}
            if 'Number' not in fields or 'Code Card' in title or fields['Number'] in ('','N/A'):continue
            number=signature(fields['Number'])
            origin='https://www.tcgplayer.com/product/'+str(pid)
            saved={'id':'tcgcsv:'+str(pid),'source':origin,'variant':variant,'edition':year,'original':{'group':g,'number':fields['Number'],'name':title,'finishes':sorted(finishes[pid])}}
            # Matching an English parent requires a unique exact (name, numerator, denominator).
            matches=exact.get((name_fold(base_name(title)),*number),set()) if len(number)==2 else set()
            nums_in_title=re.findall(r'\b([A-Z]*\d+/\d+)\b',title)
            if any(signature(n)!=number for n in nums_in_title):
                review.append({**saved,'reason':'source_number_conflict'});counts['review']+=1;continue
            market=by_market.get(pid,[])
            if market:
                matching_ids={cid for cid,detail in market}
                if len(matching_ids)!=1 or (matches and matching_ids!=matches):
                    review.append({**saved,'reason':'source_id_conflict'});counts['review']+=1;continue
                if len(number)==1 or not matches:matches=matching_ids
            if len(matches)!=1 or not finishes[pid]:
                review.append({**saved,'reason':'ambiguous_parent_or_unknown_finish','candidates':sorted(matches)});counts['review']+=1;continue
            card_id=next(iter(matches)); saved['card_id']=card_id
            extras=existing[(card_id,variant)]
            for finish in sorted(finishes[pid]):
                # Keep an already catalogued SKU, and flag unresolved overlap rather than duplicate it.
                if any(FINISH.get({'holo':'Holofoil','normal':'Normal','reverse':'Reverse Holofoil'}.get(detail['type']))==finish for cid,detail in market):
                    coverage.append({**saved,'finish':finish,'reason':'existing_tcgplayer_id'});counts['already']+=1;continue
                if any(p['source'].rstrip('/').endswith('/'+str(pid)) for p in extras):
                    coverage.append({**saved,'finish':finish,'reason':'existing_source'});counts['already']+=1;continue
                if extras:
                    review.append({**saved,'finish':finish,'reason':'existing_distribution_requires_reconciliation','candidates':[p['id'] for p in extras]});counts['review']+=1;continue
                # Product title can distinguish deck slot, logo placement, foil pattern or copyright.
                qualifiers=re.sub(r'^'+re.escape(base_name(title)), '', title).strip()
                if len(number)==2:
                    qualifiers=re.sub(r'^\s*-\s*[a-zA-Z]*\d+/\d+\s*','',qualifiers)
                qualifiers=qualifiers.strip(' -()')
                edition=' · '.join(part for part in [year,qualifiers,finish] if part)
                identity=(card_id,variant,edition)
                dedup_key=tuple(name_fold(str(i)) for i in identity)
                if dedup_key in seen:
                    review.append({**saved,'finish':finish,'reason':'colliding_distribution_identity'});counts['review']+=1;continue
                seen.add(dedup_key)
                new.append({'id':':'.join(identity),'card_id':card_id,'variant':variant,'edition':edition,'lang':'en','source':origin,'thirdParty':{'tcgplayer':pid}})
                counts['additional']+=1
        stats[str(g)]=dict(counts)
    assert len({p['id'] for p in new})==len(new)
    write_json(args.out/'distribution-prints.json',new)
    write_json(args.out/'distribution-review.json',review)
    write_json(args.out/'distribution-covered.json',coverage)
    write_json(args.out/'distribution-report.json',{'groups':stats,'additional':len(new),'review':len(review),'already_covered':len(coverage),'source_sha256':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(args.feeds.glob('*.json'))}})
    print(json.dumps(stats),len(new),len(review),len(coverage))
if __name__=='__main__':main()
