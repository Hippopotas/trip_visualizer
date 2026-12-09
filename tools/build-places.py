"""Build the offline town and city list for place search from GeoNames (CC BY 4.0, geonames.org).

    # from https://download.geonames.org/export/dump/
    #   cities1000.zip (unzipped), countryInfo.txt, admin1CodesASCII.txt
    python3 build-places.py cities1000.txt countryInfo.txt admin1CodesASCII.txt ../app/src/main/assets/www/data/places.json

Keeps every populated place with about 1,000+ people (~170,000 places) with its name, country,
state or province, position and population. Bigger cities (250,000+) also keep a few other
spellings in Latin letters (Cologne for Köln, Lisboa for Lisbon) so searches in those find them.
Output (JSON):
  { "c": [country names], "a": [[state/province name, code], ...],
    "p": [[name, country index, state index or -1, lat*1e3, lon*1e3, population/100, "alt|alt"?], ...] }
"""
import sys, json, unicodedata, re, os

cities, countries_f, admin_f, out = sys.argv[1:5]

country = {}
for line in open(countries_f, encoding='utf-8'):
    if line.startswith('#') or not line.strip(): continue
    f = line.rstrip('\n').split('\t')
    country[f[0]] = f[4]

admin = {}
for line in open(admin_f, encoding='utf-8'):
    f = line.rstrip('\n').split('\t')
    admin[f[0]] = f[1]

def fold(s):
    return ''.join(ch for ch in unicodedata.normalize('NFD', s) if unicodedata.category(ch) != 'Mn').lower()
latin = re.compile(r"^[A-Za-zÀ-ɏ' .\-]+$")

ci, ai, C, A, P = {}, {}, [], [], []
for line in open(cities, encoding='utf-8'):
    f = line.rstrip('\n').split('\t')
    name, alts, lat, lon, cc, a1, pop = f[1], f[3], float(f[4]), float(f[5]), f[8], f[10], int(f[14] or 0)
    if f[6] != 'P' or cc not in country: continue
    if re.match(r'^\D+ \d{1,2}e?( |$)', name): continue    # numbered city districts ("Paris 15 Vaugirard", "Lyon 03")
    if cc not in ci: ci[cc] = len(C); C.append(country[cc])
    akey = cc + '.' + a1
    a = -1
    if akey in admin:
        if akey not in ai: ai[akey] = len(A); A.append([admin[akey], a1 if cc in ('US', 'CA', 'AU', 'BR', 'MX') and not a1.isdigit() else ''])
        a = ai[akey]
    row = [name, ci[cc], a, round(lat * 1e3), round(lon * 1e3), round(pop / 100)]
    if pop >= 250000 and alts:
        base, seen, keep = fold(name), set(), []
        words = len(name.split())
        for alt in alts.split(','):
            alt = alt.strip()
            k = fold(alt)
            if len(alt) < 3 or not alt[0].isupper() or not latin.match(alt) or "'" in alt or k == base or k in seen: continue
            if alt.isupper() and len(alt) <= 4: continue            # airport and other codes
            if len(alt.split()) > words: continue                    # "Lungsod ng ...", "Cidade de ..."
            seen.add(k); keep.append(alt)
        keep.sort(key=lambda s: (fold(s)[:1] != base[:1], len(s)))  # likely spellings first
        if keep: row.append('|'.join(keep[:30]))
    P.append(row)

P.sort(key=lambda r: -r[5])          # biggest first: search can stop early
with open(out, 'w', encoding='utf-8') as fh:
    json.dump({'c': C, 'a': A, 'p': P}, fh, ensure_ascii=False, separators=(',', ':'))
print(len(P), 'places,', len(C), 'countries,', len(A), 'states/provinces,', os.path.getsize(out) // 1024, 'KB')
