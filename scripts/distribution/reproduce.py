#!/usr/bin/env python3
"""Replay a dated distribution match offline, or prepare an updated snapshot from source."""
import argparse
import gzip
import hashlib
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.request import Request, urlopen

from distribution import GROUPS

HERE = Path(__file__).resolve().parent
SOURCE_REVISION = '36e2f1af67b2b37d1bbf3d6eb8211e223caaf352'
OUTPUT_NAMES = ('distribution-prints.json', 'distribution-review.json', 'distribution-covered.json')

def encoded(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode('utf-8')

def sha(data):
    return hashlib.sha256(data).hexdigest()

def collect(raw_path, feed_dir):
    source = json.loads(raw_path.read_bytes())
    cards = []
    for group in source:
        card_set = group['set']
        rows = []
        for row in group['cards']:
            card = row['card']
            descriptors = []
            for detail in card.get('variants') or []:
                if not isinstance(detail, dict):
                    continue
                market_id = detail.get('thirdParty', {}).get('tcgplayer')
                if market_id and ('languages' not in detail or 'en' in detail['languages']):
                    descriptors.append({'type': detail['type'], 'thirdParty': {'tcgplayer': market_id}})
            rows.append({'file': row['file'], 'card': {'name': card['name'], 'variants': descriptors}})
        cards.append({'set': {'id': card_set['id'], 'cardCount': {'official': card_set['cardCount']['official']}}, 'cards':rows})

    feeds = {}
    hashes = {}
    for group, (variant, _) in GROUPS.items():
        name = f'{group}.json'
        product_bytes = (feed_dir / name).read_bytes()
        hashes[name] = sha(product_bytes)
        relevant = []
        for row in json.loads(product_bytes)['results']:
            if variant == 'Holiday Calendar' and 'holiday calendar' not in row['name'].lower():
                continue
            fields = [v for v in row.get('extendedData', []) if v['name'] == 'Number']
            if fields:
                relevant.append({'productId': row['productId'], 'name': row['name'],
                                 'extendedData': [{'name': v['name'], 'value': v['value']} for v in fields]})
        feeds[name] = {'results': relevant}
        name = f'{group}.prices.json'
        price_bytes = (feed_dir / name).read_bytes()
        hashes[name] = sha(price_bytes)
        ids = {row['productId'] for row in relevant}
        finishes = [{'productId': r['productId'], 'subTypeName': r['subTypeName']}
                    for r in json.loads(price_bytes)['results'] if r['productId'] in ids]
        feeds[name] = {'results': finishes}
    return {'source': cards, 'feeds': feeds, 'source_sha256': hashes}

def fetch(feed_dir):
    feed_dir.mkdir(exist_ok=True, parents=True)
    for group in GROUPS:
        for endpoint, filename in [('products', f'{group}.json'), ('prices', f'{group}.prices.json')]:
            url = f'https://tcgcsv.com/tcgplayer/3/{group}/{endpoint}'
            with urlopen(Request(url, headers={'User-Agent': 'Rarityfolio-catalog/1.0'}), timeout=30) as response:
                body = response.read()
            parsed = json.loads(body)
            if not isinstance(parsed.get('results'), list):
                raise ValueError(f'Unexpected data from {url}')
            (feed_dir / filename).write_bytes(body)

def replay(snapshot, reference, output):
    bundle = json.loads(gzip.decompress(snapshot.read_bytes()))
    with tempfile.TemporaryDirectory() as temp:
        temp_path = Path(temp)
        (temp_path / 'source.json').write_bytes(encoded(bundle['source']))
        feeds = temp_path / 'feeds'
        feeds.mkdir()
        for name, obj in bundle['feeds'].items():
            if Path(name).name != name:
                raise ValueError('Unexpected feed name')
            (feeds / name).write_bytes(encoded(obj))
        subprocess.run([sys.executable, str(HERE/'distribution.py'), '--source', str(temp_path/'source.json'),
                        '--catalog', str(reference), '--feeds', str(feeds), '--out', str(output)], check=True)
    report_file = output / 'distribution-report.json'
    report = json.loads(report_file.read_bytes())
    report['source_sha256'] = dict(sorted(bundle['source_sha256'].items()))
    report_file.write_text(json.dumps(report, indent=2, ensure_ascii=False)+'\n', encoding='utf-8')

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    command = parser.add_subparsers(dest='action', required=True)
    download = command.add_parser('download')
    download.add_argument('feeds', type=Path)
    prepare = command.add_parser('prepare')
    prepare.add_argument('source', type=Path)
    prepare.add_argument('feeds', type=Path)
    prepare.add_argument('snapshot', type=Path)
    run = command.add_parser('replay')
    run.add_argument('out', type=Path)
    run.add_argument('--snapshot', type=Path, default=HERE/'inputs.json.gz')
    run.add_argument('--reference', type=Path, default=HERE/'reference-prints.json.gz')
    run.add_argument('--check', action='store_true', help='Check against the dated snapshot in lock.json')
    args = parser.parse_args()
    if args.action == 'download':
        fetch(args.feeds)
    elif args.action == 'prepare':
        args.snapshot.write_bytes(gzip.compress(encoded(collect(args.source, args.feeds)), mtime=0))
    else:
        if args.check:
            lock = json.loads((HERE/'lock.json').read_bytes())
            for path, name in [(args.snapshot, 'inputs.json.gz'), (args.reference,'reference-prints.json.gz')]:
                if sha(path.read_bytes()) != lock['inputs'][name]:
                    raise ValueError(f'Checksum mismatch: {path.name}')
        replay(args.snapshot, args.reference, args.out)
        if args.check:
            for name in OUTPUT_NAMES:
                if sha((args.out/name).read_bytes()) != lock['outputs'][name]:
                    raise ValueError(f'Checksum mismatch: {name}')
            print('The three output files match the originals byte for byte.')

if __name__ == '__main__':
    main()
