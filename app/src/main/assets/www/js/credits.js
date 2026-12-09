/* Credits & licenses screen: everything the app bundles, with its license.
 * Full license texts live in www/licenses/ and load when an entry is opened. */
(function () {
  'use strict';
  const CREDITS = [
    { group: 'Map & terrain', items: [
      { name: 'Natural Earth', what: 'Country shapes, coastlines, borders, lakes, rivers, shaded relief, and the major roads used for driving routes',
        by: 'naturalearthdata.com', url: 'https://www.naturalearthdata.com', lic: 'Public domain' },
      { name: 'Natural Earth II', what: 'The colorful land and ocean terrain', by: 'Tom Patterson, naturalearthdata.com',
        url: 'https://www.naturalearthdata.com/downloads/50m-raster-data/50m-natural-earth-2/', lic: 'Public domain' },
      { name: 'sane-topojson', what: 'Lakes, rivers and state and province lines (made from Natural Earth)',
        by: 'Étienne Tétreault-Pinard', url: 'https://github.com/etpinard/sane-topojson', lic: 'MIT License', file: 'sane-topojson' },
      { name: 'three-globe', what: 'The elevation image used for terrain shading (from NASA data)', by: 'Vasco Asturiano',
        url: 'https://github.com/vasturiano/three-globe', lic: 'MIT License', file: 'three-globe' },
    ] },
    { group: 'Places & routes', items: [
      { name: 'OpenFlights airport database', what: 'The built-in list of airports. The app’s copy (data/airports.js) is a derived database and is also made available under the ODbL.',
        by: 'OpenFlights.org', url: 'https://openflights.org/data.html', lic: 'Open Database License (ODbL) 1.0', file: 'ODbL-1.0' },
      { name: 'GeoNames', what: 'The built-in list of towns and cities (every place of about 1,000 people or more). The app’s copy (data/places.json) is a trimmed and reformatted extract of the GeoNames cities1000, country and state/province files.',
        by: 'geonames.org', url: 'https://www.geonames.org', lic: 'CC BY 4.0', file: 'CC-BY-4.0' },
    ] },
    { group: 'Fonts', items: [
      ['Playfair Display', 'The Playfair Display Project Authors', 'playfair-display'], ['Source Sans 3', 'Adobe', 'source-sans-3'],
      ['Fredoka', 'The Fredoka Project Authors', 'fredoka'], ['Nunito', 'The Nunito Project Authors', 'nunito'],
      ['Bebas Neue', 'The Bebas Neue Project Authors', 'bebas-neue'], ['Work Sans', 'The Work Sans Project Authors', 'work-sans'],
      ['Montserrat', 'The Montserrat Project Authors', 'montserrat'], ['Inter', 'The Inter Project Authors', 'inter'],
      ['Space Grotesk', 'The Space Grotesk Project Authors', 'space-grotesk'], ['Space Mono', 'The Space Mono Project Authors', 'space-mono'],
    ].map(([name, by, f]) => ({ name, by, what: 'Font', url: `https://fonts.google.com/specimen/${name.replace(/ /g, '+')}`,
      lic: 'SIL Open Font License 1.1', file: 'OFL-' + f })) },
    { group: 'Code', items: [
      { name: 'd3-geo', what: 'Globe projection and map drawing', by: 'Mike Bostock and contributors', url: 'https://d3js.org/d3-geo', lic: 'ISC License', file: 'd3-geo' },
      { name: 'd3-array', what: 'Helpers used by d3-geo', by: 'Mike Bostock', url: 'https://d3js.org/d3-array', lic: 'ISC License', file: 'd3-array' },
      { name: 'topojson-client', what: 'Reads the compact map files', by: 'Mike Bostock', url: 'https://github.com/topojson/topojson-client', lic: 'ISC License', file: 'topojson-client' },
      { name: 'mp4-muxer', what: 'Packs the frames into an MP4 video', by: 'Vanilagy', url: 'https://github.com/Vanilagy/mp4-muxer', lic: 'MIT License', file: 'mp4-muxer' },
    ] },
  ];

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function render(box) {
    if (box.dataset.ready) return;
    box.dataset.ready = '1';
    box.innerHTML = CREDITS.map(g => `<div class="set-label">${esc(g.group)}</div><div class="credits-group">` + g.items.map(it => `
      <div class="credit">
        <div class="credit-top"><a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.name)}</a><span class="lic">${esc(it.lic)}</span></div>
        <div class="credit-what">${esc(it.what)}</div>
        <div class="credit-by">${esc(it.by)}</div>
        ${it.file ? `<details data-file="${esc(it.file)}"><summary>License text</summary><pre>Loading…</pre></details>` : ''}
      </div>`).join('') + '</div>').join('') +
      '<p class="credits-foot">Trip Reel’s own planes, cars, styles and code are original. Thanks to everyone who shares their work openly. 💛</p>';
    box.querySelectorAll('details').forEach(d => d.addEventListener('toggle', async () => {
      const pre = d.querySelector('pre');
      if (!d.open || pre.dataset.done) return;
      try { const r = await fetch(`licenses/${d.dataset.file}.txt`); pre.textContent = await r.text(); pre.dataset.done = '1'; }
      catch (e) { pre.textContent = 'Couldn’t load the license text.'; }
    }));
  }

  window.Credits = { CREDITS, render };
})();
