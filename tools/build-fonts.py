# python3 build-fonts.py <node_modules with the @fontsource packages> ../app/src/main/assets/www/fonts
# copy latin + latin-ext woff2 for the font pairs and write fonts.css
import re, os, shutil, sys
NM = sys.argv[1]; OUT = sys.argv[2]
want = {  # package: (family, weights)
 'playfair-display': ('Playfair Display', [700, 800]), 'source-sans-3': ('Source Sans 3', [500, 600, 700, 800]),
 'fredoka': ('Fredoka', [600, 700]), 'nunito': ('Nunito', [500, 600, 700, 800]),
 'bebas-neue': ('Bebas Neue', [400]), 'work-sans': ('Work Sans', [500, 600, 700, 800]),
 'montserrat': ('Montserrat', [700, 800]), 'inter': ('Inter', [500, 600, 700, 800]),
 'space-grotesk': ('Space Grotesk', [600, 700]), 'space-mono': ('Space Mono', [400, 700]),
}
os.makedirs(OUT, exist_ok=True); css = ['/* Bundled font pairs (SIL Open Font License), from the @fontsource packages. Latin + Latin Extended only. */']
for pkg, (fam, ws) in want.items():
    for w in ws:
        src = open(f'{NM}/@fontsource/{pkg}/{w}.css').read()
        for name, body in re.findall(r'/\* ([\w-]+) \*/\s*@font-face \{(.*?)\}', src, re.S):
            sub = name[len(pkg) + 1:].rsplit('-', 2)[0]   # e.g. fredoka-latin-ext-600-normal -> latin-ext
            if sub not in ('latin', 'latin-ext'): continue
            f = re.search(r"url\(\./files/([^)]+\.woff2)\)", body).group(1)
            shutil.copy(f'{NM}/@fontsource/{pkg}/files/{f}', f'{OUT}/{f}')
            ur = re.search(r'unicode-range:([^;]+);', body).group(1).strip()
            css.append(f"@font-face {{ font-family: '{fam}'; font-style: normal; font-weight: {w}; font-display: swap; src: url(../fonts/{f}) format('woff2'); unicode-range: {ur}; }}")
open(f'{OUT}/../css/fonts.css', 'w').write('\n'.join(css) + '\n')
print(len(css) - 1, 'faces')
