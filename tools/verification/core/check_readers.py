"""Optional offline checks of the reader versions displayed in the format menu."""
import csv
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

here = Path(__file__).resolve().parent
out = here.parents[2] / 'verification-out'
channels = json.loads((here / 'fixture-channels.json').read_text(encoding='utf-8'))
urls = [c['channel_url'] for c in channels]


def run(*args):
    return subprocess.check_output(args, cwd=out, encoding='utf-8', timeout=60).strip()


# Use the real batch reader offline. No extraction, network, or downloads.
print('yt-dlp', run(os.getenv('YTDLP_PYTHON', sys.executable), '-c', """
import json, sys
from yt_dlp.utils import read_batch_urls
from yt_dlp.version import __version__
from pathlib import Path
expected = [c['channel_url'] for c in json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))]
for name in ['subscription-urls.txt', 'yt-dlp-batch.txt']:
    with Path(name).open(encoding='utf-8') as stream:
        assert list(read_batch_urls(stream)) == expected, name
print(__version__)
""", here / 'fixture-channels.json'))

for suffix, query in [('json', '.channels[].channelUrl'), ('jsonl', '.channelUrl')]:
    assert run('jq', '-r', query, 'youtube-subscriptions.' + suffix).splitlines() == urls
print(run('jq', '--version'))

def collect_links(node):
    if node.get('t') == 'Link':
        links.append(node['c'][-1][0])
    return node


for suffix, block in [('', 'BulletList'), ('-table', 'Table')]:
    links = []
    document = run('pandoc', '-f', 'gfm', '-t', 'json', f'youtube-subscriptions{suffix}.md')
    assert json.loads(document, object_hook=collect_links)['blocks'][0]['t'] == block
    if suffix:
        assert links[1::2] == ['https://www.youtube.com/feeds/videos.xml?channel_id=' + c['id'] for c in channels]
        links = links[::2]
    assert links == urls, suffix
print(run('pandoc', '-v').splitlines()[0])

# Import the synthetic files with the appropriate delimiters. Use an isolated
# profile, then compare Calc's CSV output without opening any user documents.
calc = os.getenv('SOFFICE', 'soffice')
with tempfile.TemporaryDirectory() as temp:
    profile = '-env:UserInstallation=' + (Path(temp) / 'profile').as_uri()
    for name, sep, cols in [('subscriptions.tsv', 9, 2), ('subscriptions-extended.csv', 44, 5)]:
        run(calc, profile, '--headless', f'--infilter=Text - txt - csv (StarCalc):{sep},34,76,1',
            '--convert-to', 'csv:Text - txt - csv (StarCalc):44,34,76', '--outdir', temp, name)
        with (Path(temp) / Path(name).with_suffix('.csv')).open(encoding='utf-8-sig', newline='') as f:
            rows = list(csv.reader(f))
        if sep == 44:
            rows = rows[1:]
        assert all(len(row) == cols for row in rows), name
        assert [row[1] for row in rows] == urls, name
    print(run(calc, profile, '--version'))
