"""Download the site's fonts from Google, cut down to what is used.

    python tools/fonts/fetch-fonts.py

Writes apps/web/public/fonts/*.woff2 and apps/web/app/fonts.css. The fonts are
under the SIL Open Font License. The full variable files were 716 KB for
Vietnamese and Latin; pinning the axes the design never moves leaves 270.
The names are served as immutable: change a name if its file changes.
"""
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / 'apps/web'
QUERY = '&'.join([
    'family=Be+Vietnam+Pro:wght@400;500;600',
    'family=Fraunces:ital,opsz,wght,SOFT,WONK@0,48,500,36,1;1,144,500,100,1',
    'family=Newsreader:ital,opsz,wght@0,18,400..600;1,18,400',
])
AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'


def get(url):
    return subprocess.check_output(['curl', '-sf', '--ssl-no-revoke', '-A', AGENT, url])


css = get(f'https://fonts.googleapis.com/css2?{QUERY}&display=swap').decode()
out = ['/* Made by tools/fonts/fetch-fonts.py. */']
(ROOT / 'public/fonts').mkdir(parents=True, exist_ok=True)
for subset, body in re.findall(r'/\* (\S+) \*/\s*@font-face \{(.*?)\}', css, re.S):
    # latin-ext repeats the Vietnamese letters and would be downloaded as well.
    if subset not in ('vietnamese', 'latin'):
        continue
    field = lambda k: re.search(k + r': ([^;]*);', body).group(1)
    family, style, weight = field('font-family').strip("'"), field('font-style'), field('font-weight')
    name = '-'.join([family.lower().replace(' ', '-'), weight.replace(' ', '-')] + (['italic'] if style == 'italic' else []) + [subset])
    url = re.search(r'https[^)]*', body).group()
    (ROOT / f'public/fonts/{name}.woff2').write_bytes(get(url))
    # The one display weight stands in for the few headings set bolder or lighter.
    shown = '400 700' if family == 'Fraunces' else weight
    out.append(
        '@font-face {\n'
        f"  font-family: '{family}';\n  font-style: {style};\n  font-weight: {shown};\n  font-display: swap;\n"
        f"  src: url('/fonts/{name}.woff2') format('woff2');\n  unicode-range: {field('unicode-range')};\n}}"
    )
(ROOT / 'app/fonts.css').write_text('\n'.join(out) + '\n', encoding='utf8', newline='\n')
print(len(out) - 1, 'faces')
