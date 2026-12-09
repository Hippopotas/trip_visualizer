/* Trip Reel – app UI */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const KEY = 'tripreel.v1';
  const YEAR = new Date().getFullYear();
  const DEFAULTS = { title: 'My Trip',
    subtitle: `${YEAR} · Year in Review`, style: 'midnight', accent: '#ffb547', accent2: '#4fd1c5', fonts: 'classic',
    aspect: '9:16', speed: 1, units: 'km', quality: 1080, terrain: 'color', tilt: true };
  const ACCENTS = ['#ffb547', '#ff6b6b', '#ff7ad9', '#b388ff', '#7c9cff', '#4fd1c5', '#9be15d', '#ffe066', '#ffffff'];

  let state = load();
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.trips) {
        const settings = Object.assign({}, DEFAULTS, s.settings);
        if (settings.terrain === true) settings.terrain = 'color'; // older saves: on/off
        if (!settings.title || settings.title === 'My Year in Travel') settings.title = 'My Trip'; // older default titles
        return { trips: s.trips, settings, listId: s.listId };
      }
    } catch (e) { }
    return { trips: [], settings: Object.assign({}, DEFAULTS) };
  }
  const save = () => localStorage.setItem(KEY, JSON.stringify(state));
  const uid = () => Math.random().toString(36).slice(2, 10);
  const sorted = () => state.trips.slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const fmtInt = n => Math.round(n).toLocaleString('en-US');
  const unitF = () => (state.settings.units === 'mi' ? 0.621371 : 1);
  const tripKm = t => t.km || TripReel.haversineKm(t.from, t.to) * (t.mode === 'car' ? 1.25 : 1);

  function toast(msg, ms = 2600) {
    const el = $('toast'); el.textContent = msg; el.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => (el.hidden = true), ms);
  }
  const pick = a => a[Math.floor(Math.random() * a.length)];
  function funFact(km, n, countries) {
    if (!n) return 'Every great reel starts with one trip. ✈️';
    const around = km / 40075, moon = km / 384400;
    const lines = [];
    if (around >= 0.25) lines.push(`🌍 That's ${around.toFixed(around < 10 ? 2 : 1)}× around the Earth`);
    if (moon >= 0.02) lines.push(`🌙 ${(moon * 100).toFixed(1)}% of the way to the Moon`);
    if (countries >= 3) lines.push(`🧳 ${countries} countries. Passport's getting busy!`);
    if (n >= 10) lines.push(`🔥 ${n} trips. You barely unpacked this year`);
    if (!lines.length) lines.push(n === 1 ? '🛫 Off to a good start. Where next?' : `🗺️ ${n} trips and counting`);
    return lines[Math.floor(Date.now() / 8000) % lines.length];
  }
  function show(id) { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id)); }

  /* ================= editor ================= */
  // cards already on screen don't replay their pop-in when the list is redrawn (a road route
  // arriving, a deletion, a settings change), so only new trips animate
  let shown = new Set();
  function renderEditor() {
    if (document.activeElement !== $('title')) $('title').value = state.settings.title;
    sizeTitle();
    $('btnClear').hidden = !state.trips.length;
    const list = $('trips'); list.innerHTML = '';
    let fresh = 0;
    const now = new Set();
    for (const t of sorted()) {
      const li = document.createElement('li'); li.className = 'trip';
      const pending = t.mode === 'car' && t.route === undefined;
      now.add(t.id);
      if (shown.has(t.id)) li.classList.add('settled'); else li.style.animationDelay = (fresh++ * 0.04) + 's';
      li.classList.add(t.mode === 'car' ? 'is-car' : 'is-plane');
      li.innerHTML = `<div class="mode">${t.mode === 'car' ? '🚗' : '✈️'}<i>${list.children.length + 1}</i></div>
        <div class="body"><div class="route"></div><div class="meta"></div></div>
        <button class="del" aria-label="Delete">✕</button>`;
      li.querySelector('.route').textContent = `${t.from.name} → ${t.to.name}`;
      li.querySelector('.meta').textContent = `${t.name ? `“${t.name}” · ` : ''}${TripReel.fmtDate(t.date) || 'No date'} · ${fmtInt(tripKm(t) * unitF())} ${state.settings.units}${pending ? ' · finding the road route…' : ''}`;
      li.querySelector('.body').onclick = () => openTrip(t);
      li.querySelector('.mode').onclick = () => openTrip(t);
      li.querySelector('.del').onclick = () => {
        state.trips = state.trips.filter(x => x.id !== t.id); save(); renderEditor();
        toast(pick(['Trip deleted. Poof! 💨', 'Trip removed 🗑️', 'That trip never happened 🤫']));
      };
      list.appendChild(li);
    }
    const km = state.trips.reduce((s, t) => s + tripKm(t), 0);
    const places = new Set(state.trips.flatMap(t => [t.from, t.to].map(p => p.lat.toFixed(2) + ',' + p.lon.toFixed(2))));
    const countries = new Set(state.trips.flatMap(t => [t.from.country, t.to.country]).filter(Boolean));
    $('stats').innerHTML = [[state.trips.length, 'trips'], [fmtInt(km * unitF()), state.settings.units], [places.size, 'places'], [countries.size, 'countries']]
      .map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join('');
    $('funFact').textContent = funFact(km, state.trips.length, countries.size);
    $('btnGenerate').disabled = !state.trips.length;
    shown = now;
  }
  // the title box is only as wide as its text, so the pencil sits right after it
  const titleMeasure = document.createElement('canvas').getContext('2d');
  function sizeTitle() {
    const i = $('title'), cs = getComputedStyle(i);
    titleMeasure.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    let txt = i.value || i.placeholder;
    if (cs.textTransform === 'uppercase') txt = txt.toUpperCase();
    i.style.width = Math.ceil(titleMeasure.measureText(txt).width + 6) + 'px';
  }
  window.addEventListener('resize', sizeTitle);
  if (document.fonts) document.fonts.ready.then(sizeTitle);
  $('title').oninput = e => { state.settings.title = e.target.value; save(); sizeTitle(); };
  // an emptied title goes back to the default; the pencil starts editing with the text selected
  $('title').onblur = () => { if (!$('title').value.trim()) { state.settings.title = TripReel.defaultTitle(); $('title').value = state.settings.title; save(); sizeTitle(); } };
  $('title').onkeydown = e => { if (e.key === 'Enter') $('title').blur(); };
  $('btnTitleEdit').onclick = () => { const i = $('title'); i.focus(); i.select(); };

  /* ---- trip sheet ---- */
  let editing = null, sel = { from: null, to: null }, mode = 'plane';
  function setMode(m) { mode = m; document.querySelectorAll('#modeSeg button').forEach(b => b.classList.toggle('on', b.dataset.mode === m)); namePlaceholder(); }
  // the name field shows the automatic name the trip gets if it's left empty
  function namePlaceholder() {
    let auto = mode === 'car' ? 'Road Trip' : 'Flight', sure = false;
    if (sel.from && sel.to) {
      const same = editing && editing.km && editing.from === sel.from && editing.to === sel.to && editing.mode === mode;
      auto = TripReel.autoTripName(mode, same ? editing.km : TripReel.haversineKm(sel.from, sel.to) * (mode === 'car' ? 1.25 : 1)); sure = true;
    }
    $('fName').placeholder = sure ? `${auto} (automatic)` : `Automatic, e.g. ${auto}`;
  }
  document.querySelectorAll('#modeSeg button').forEach(b => (b.onclick = () => setMode(b.dataset.mode)));
  function openTrip(t) {
    editing = t || null;
    $('sheetTitle').textContent = t ? 'Edit trip' : 'Add trip';
    const last = sorted().slice(-1)[0];
    sel.from = t ? t.from : (last ? last.to : null);
    sel.to = t ? t.to : null;
    $('fFrom').value = sel.from ? label(sel.from) : '';
    $('fTo').value = sel.to ? label(sel.to) : '';
    $('fDate').value = t ? t.date : (last ? last.date : `${YEAR}-01-01`);
    $('fName').value = (t && t.name) || '';
    setMode(t ? t.mode : (last ? last.mode : 'plane'));
    $('tripErr').textContent = '';
    $('btnSaveReturn').hidden = !!t;
    $('tripSheet').hidden = false;
    if (!t) setTimeout(() => (sel.from ? $('fTo') : $('fFrom')).focus(), 250);
  }
  const label = p => p.code ? `${p.name} (${p.code})` : p.name;
  function closeSheet(id) { $(id).hidden = true; }
  $('btnAdd').onclick = () => openTrip(null);
  $('btnCancel').onclick = () => closeSheet('tripSheet');
  $('tripSheet').onclick = e => { if (e.target.id === 'tripSheet') closeSheet('tripSheet'); };
  $('btnSwap').onclick = () => { [sel.from, sel.to] = [sel.to, sel.from]; const a = $('fFrom').value; $('fFrom').value = $('fTo').value; $('fTo').value = a; namePlaceholder(); };

  function saveTrip(withReturn) {
    if (!sel.from || !sel.to) { $('tripErr').textContent = 'Pick both places from the suggestions.'; return; }
    if (!$('fDate').value) { $('tripErr').textContent = 'Add a date.'; return; }
    const base = { mode, from: sel.from, to: sel.to, date: $('fDate').value };
    const name = $('fName').value.trim().replace(/\s+/g, ' ');
    if (name) base.name = name;
    if (editing) {
      const changed = editing.mode !== mode || editing.from !== sel.from || editing.to !== sel.to;
      if (!name) delete editing.name;
      Object.assign(editing, base);
      if (changed) { delete editing.route; delete editing.km; }
    } else {
      state.trips.push(Object.assign({ id: uid() }, base));
      if (withReturn) {
        const d = new Date(base.date + 'T12:00:00'); d.setDate(d.getDate() + 7);
        state.trips.push({ id: uid(), mode, from: sel.to, to: sel.from, date: d.toISOString().slice(0, 10) });
        toast('Round trip! 🔁 The return is a week later. Tap it to change the date.');
      }
    }
    save(); renderEditor(); closeSheet('tripSheet');
    if (mode === 'car') fetchRoutesQuietly();
  }
  // look up road routes in the background right away, so "Make my reel" rarely has to wait
  let routing = false;
  async function fetchRoutesQuietly() {
    if (routing) return; routing = true;
    try {
      for (const t of state.trips.filter(t => t.mode === 'car' && t.route === undefined)) {
        try {
          const r = await Places.roadRoute(t.from, t.to);
          if (!t.route) { if (r) { t.route = r.route; t.km = r.km; } else t.route = null; save(); renderEditor(); }
        } catch (e) { /* retried on generate */ }
      }
    } finally { routing = false; }
  }
  $('btnSaveTrip').onclick = () => saveTrip(false);
  $('btnSaveReturn').onclick = () => saveTrip(true);

  /* ---- autocomplete ---- */
  function autocomplete(input, list, key) {
    let items = [];
    const draw = () => {
      list.innerHTML = '';
      items.forEach(p => {
        const li = document.createElement('li');
        li.innerHTML = `<div class="n">${p.code ? `<span class="code">${p.code}</span>` : ''}<span></span></div><div class="d"></div>`;
        li.querySelector('.n span:not(.code)').textContent = p.name;
        li.querySelector('.d').textContent = p.sub || p.country || '';
        li.onpointerdown = e => { e.preventDefault(); sel[key] = p; input.value = label(p); items = []; draw(); namePlaceholder(); };
        list.appendChild(li);
      });
    };
    input.addEventListener('input', () => {
      sel[key] = null; namePlaceholder();
      const q = input.value.trim();
      items = Places.searchLocal(q);
      draw();
      // the town list loads in the background at start; show its results once it's there
      Places.ready().then(() => { if (input.value.trim() === q) { items = Places.searchLocal(q); draw(); } }, () => {});
    });
    input.addEventListener('blur', () => setTimeout(() => { list.innerHTML = ''; }, 150));
    input.addEventListener('focus', () => input.select());
  }
  autocomplete($('fFrom'), $('sFrom'), 'from');
  autocomplete($('fTo'), $('sTo'), 'to');

  /* ---- paste list ---- */
  $('btnPaste').onclick = () => { $('pasteErr').textContent = ''; $('pasteSheet').hidden = false; setTimeout(() => $('pasteText').focus(), 200); };
  $('btnPasteCancel').onclick = () => closeSheet('pasteSheet');
  $('btnPasteAdd').onclick = async () => {
    const lines = $('pasteText').value.split('\n').map(s => s.trim()).filter(Boolean);
    const errs = [], added = [];
    $('btnPasteAdd').disabled = true; $('pasteErr').textContent = 'Looking up places…';
    for (const line of lines) {
      const date = (line.match(/\d{4}-\d{1,2}-\d{1,2}/) || [])[0];
      let rest = line.replace(date || '', '');
      let m = /\b(car|drive|road|driving)\b/i.test(rest) ? 'car' : 'plane';
      rest = rest.replace(/\b(car|drive|road|driving|plane|flight|fly)\b/ig, '');
      const parts = rest.split(/\s*(?:,|->|→|–|—|\bto\b|\t|;|\s-\s)\s*/i).map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) { errs.push(`“${line}”: need a from and a to`); continue; }
      const [a, b] = await Promise.all([Places.resolve(parts[0]), Places.resolve(parts[1])]);
      if (!a || !b) { errs.push(`“${line}”: couldn't find ${!a ? parts[0] : parts[1]}`); continue; }
      const d = date ? date.split('-').map((x, i) => (i ? x.padStart(2, '0') : x)).join('-') : `${YEAR}-01-01`;
      added.push({ id: uid(), mode: m, from: a, to: b, date: d });
    }
    $('btnPasteAdd').disabled = false;
    state.trips.push(...added); save(); renderEditor();
    if (errs.length) $('pasteErr').textContent = `Added ${added.length}. Not added: ` + errs.join('; ');
    else { closeSheet('pasteSheet'); $('pasteText').value = ''; toast(`Added ${added.length} trips. Nice! 🎉`); }
  };

  /* ---- clear all ---- */
  $('btnClear').onclick = () => {
    const n = state.trips.length;
    if (!n || !confirm(`Delete all ${n} trip${n > 1 ? 's' : ''}? This can't be undone.`)) return;
    state.trips = []; delete state.listId; save(); renderEditor(); toast('All clear! ✨ Ready for a fresh year of trips.');
  };

  /* ---- saved trip lists ---- */
  // Named copies of the trip list (and its title), kept on the phone next to the working list.
  // state.listId remembers which saved list is on screen, so saving again updates it.
  const LISTS_KEY = 'tripreel.lists.v1';
  const loadLists = () => { try { const l = JSON.parse(localStorage.getItem(LISTS_KEY)); return Array.isArray(l) ? l : []; } catch (e) { return []; } };
  const storeLists = l => localStorage.setItem(LISTS_KEY, JSON.stringify(l));
  // what a list holds: everything about each trip except the road route, which is worked out again on the phone
  const packTrips = trips => trips.map(t => {
    const o = { mode: t.mode, date: t.date, from: t.from, to: t.to };
    if (t.name) o.name = t.name;
    return o;
  });
  const sameTrips = (a, b) => JSON.stringify(packTrips(a)) === JSON.stringify(packTrips(b));
  const fmtSaved = ms => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

  function renderLists() {
    const lists = loadLists(), ul = $('savedLists'); ul.innerHTML = '';
    if (!lists.length) { ul.innerHTML = '<li class="none">No saved lists yet. Name the trips on screen and tap Save.</li>'; return; }
    for (const L of lists.slice().sort((a, b) => b.saved - a.saved)) {
      const cur = L.id === state.listId, edited = cur && !sameTrips(L.trips, state.trips);
      const li = document.createElement('li'); li.className = 'saved-list' + (cur ? ' current' : '');
      li.innerHTML = '<button class="body"><div class="name"></div><div class="meta"></div></button><button class="del" aria-label="Delete list">🗑</button>';
      li.querySelector('.name').textContent = L.name;
      if (cur) li.querySelector('.name').insertAdjacentHTML('beforeend', `<span class="tag">${edited ? 'On screen · edited' : 'On screen'}</span>`);
      li.querySelector('.meta').textContent = `${L.trips.length} trip${L.trips.length === 1 ? '' : 's'} · saved ${fmtSaved(L.saved)}`;
      li.querySelector('.body').onclick = () => openList(L.id);
      li.querySelector('.del').onclick = () => {
        if (!confirm(`Delete the saved list “${L.name}”? The trips on screen stay as they are.`)) return;
        storeLists(loadLists().filter(x => x.id !== L.id));
        if (state.listId === L.id) { delete state.listId; save(); }
        renderLists();
      };
      ul.appendChild(li);
    }
  }
  function openListsSheet() {
    $('listsErr').textContent = '';
    const cur = loadLists().find(l => l.id === state.listId);
    $('listName').value = cur ? cur.name : (state.settings.title !== DEFAULTS.title ? state.settings.title : '');
    renderLists(); $('listsSheet').hidden = false;
  }
  /** would replacing the screen lose trips that aren't saved anywhere? */
  function unsavedWork() {
    if (!state.trips.length) return false;
    return !loadLists().some(l => sameTrips(l.trips, state.trips));
  }
  function showList(L) {
    state.trips = L.trips.map(t => Object.assign({ id: uid() }, JSON.parse(JSON.stringify(t))));
    if (L.title) state.settings.title = L.title;
    state.listId = L.id;
    shown = new Set();
    save(); renderEditor(); fetchRoutesQuietly();
  }
  function openList(id) {
    const L = loadLists().find(l => l.id === id); if (!L) return;
    if (L.id === state.listId && sameTrips(L.trips, state.trips)) { closeSheet('listsSheet'); return; }
    if (unsavedWork() && !confirm(`Open “${L.name}”? The trips on screen aren't saved as a list and will be replaced.`)) return;
    showList(L); closeSheet('listsSheet'); toast(`Opened “${L.name}” 📂`);
  }
  function saveList() {
    const name = $('listName').value.trim();
    if (!name) { $('listsErr').textContent = 'Give the list a name first.'; $('listName').focus(); return; }
    if (!state.trips.length) { $('listsErr').textContent = 'There are no trips on screen to save yet.'; return; }
    const lists = loadLists();
    let L = lists.find(l => l.name.toLowerCase() === name.toLowerCase());
    if (L && L.id !== state.listId && !confirm(`Replace the saved list “${L.name}” with the trips on screen?`)) return;
    if (!L) { L = { id: uid() }; lists.push(L); }
    Object.assign(L, { name, title: state.settings.title, trips: packTrips(state.trips), saved: Date.now() });
    try { storeLists(lists); } catch (e) { $('listsErr').textContent = 'Couldn’t save: the phone’s storage for this app is full.'; return; }
    state.listId = L.id; save();
    $('listsErr').textContent = ''; renderLists(); toast(`Saved “${name}” ✅`);
  }

  // files: a small JSON document anyone can open; the trips are the same as in a saved list
  function exportList() {
    if (!state.trips.length) { $('listsErr').textContent = 'There are no trips on screen to export.'; return; }
    const cur = loadLists().find(l => l.id === state.listId);
    const name = ($('listName').value.trim() || (cur && cur.name) || state.settings.title || 'My trips').replace(/[\\/:*?"<>|]+/g, ' ').trim();
    const doc = { app: 'Trip Reel', kind: 'trip-list', version: 1, name, title: state.settings.title, exported: new Date().toISOString(), trips: packTrips(sorted()) };
    const text = JSON.stringify(doc, null, 1), file = name + '.json';
    const N = window.TripReelNative;
    if (N && N.saveText) {
      const where = N.saveText(file, 'application/json', text);
      if (where) toast(`Exported to ${where} 📤`, 3500); else $('listsErr').textContent = 'Couldn’t save the file. Is the phone’s storage full?';
    } else { // in a browser
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = file;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast('Exported 📤');
    }
  }
  const validPlace = p => p && typeof p.name === 'string' && p.name && isFinite(p.lat) && isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
  function readListFile(text, fileName) {
    let doc; try { doc = JSON.parse(text); } catch (e) { throw new Error('That file isn’t a Trip Reel list.'); }
    const raw = Array.isArray(doc) ? doc : doc && doc.trips;
    if (!Array.isArray(raw)) throw new Error('That file isn’t a Trip Reel list.');
    const trips = [];
    for (const t of raw) {
      if (!t || !validPlace(t.from) || !validPlace(t.to)) continue;
      const pl = p => { const o = { name: String(p.name).slice(0, 80), lat: +p.lat, lon: +p.lon };
        for (const k of ['country', 'sub', 'code']) if (typeof p[k] === 'string') o[k] = p[k].slice(0, 120); return o; };
      const o = { mode: t.mode === 'car' ? 'car' : 'plane', from: pl(t.from), to: pl(t.to),
        date: /^\d{4}-\d{2}-\d{2}$/.test(t.date) ? t.date : `${YEAR}-01-01` };
      if (typeof t.name === 'string' && t.name.trim()) o.name = t.name.trim().slice(0, 28);
      trips.push(o);
    }
    if (!trips.length) throw new Error('No trips found in that file.');
    const base = (typeof doc.name === 'string' && doc.name.trim()) || fileName.replace(/\.[^.]*$/, '') || 'Imported trips';
    return { name: base.slice(0, 40), title: typeof doc.title === 'string' ? doc.title.slice(0, 40) : '', trips, skipped: raw.length - trips.length };
  }
  async function importListFile(file) {
    $('listsErr').textContent = '';
    if (file.size > 5e6) { $('listsErr').textContent = 'That file is too big to be a trip list.'; return; }
    let got; try { got = readListFile(await file.text(), file.name); } catch (e) { $('listsErr').textContent = e.message; return; }
    const lists = loadLists();
    // the same trips saved already: just open that list
    let L = lists.find(l => sameTrips(l.trips, got.trips));
    if (!L) {
      let name = got.name, n = 2;
      while (lists.some(l => l.name.toLowerCase() === name.toLowerCase())) name = `${got.name} (${n++})`;
      L = { id: uid(), name, title: got.title, trips: got.trips, saved: Date.now() };
      lists.push(L);
      try { storeLists(lists); } catch (e) { $('listsErr').textContent = 'Couldn’t save: the phone’s storage for this app is full.'; return; }
    }
    if (unsavedWork() && !confirm(`Open “${L.name}” (${L.trips.length} trips)? The trips on screen aren't saved as a list and will be replaced.`)) { renderLists(); return; }
    showList(L); closeSheet('listsSheet');
    toast(`Opened “${L.name}”: ${L.trips.length} trip${L.trips.length === 1 ? '' : 's'}${got.skipped ? ` (${got.skipped} unreadable skipped)` : ''} 📂`, 3500);
  }
  $('btnLists').onclick = openListsSheet;
  $('btnListsDone').onclick = () => closeSheet('listsSheet');
  $('btnListSave').onclick = saveList;
  $('listName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveList(); } });
  $('btnListExport').onclick = exportList;
  $('btnListImport').onclick = () => { $('listFile').value = ''; $('listFile').click(); };
  $('listFile').onchange = () => { const f = $('listFile').files[0]; if (f) importListFile(f); };

  /* ---- sample ---- */
  $('btnSample').onclick = async () => {
    if (state.trips.length && !confirm('Replace your trips with the example year?')) return;
    await Places.ready().catch(() => {});
    const L = q => Places.searchLocal(q, 1)[0];
    const rows = [['2026-01-14', 'SFO', 'JFK', 'plane'], ['2026-01-18', 'JFK', 'Boston', 'car'], ['2026-03-02', 'BOS', 'LHR', 'plane'],
      ['2026-03-09', 'LHR', 'CDG', 'plane'], ['2026-03-12', 'Paris', 'Brussels', 'car'], ['2026-06-20', 'BRU', 'HND', 'plane'],
      ['2026-07-01', 'HND', 'SYD', 'plane'], ['2026-07-15', 'SYD', 'SFO', 'plane']];
    delete state.listId;
    state.trips = rows.map(([d, a, b, m]) => ({ id: uid(), date: d, from: L(a), to: L(b), mode: m })).filter(t => t.from && t.to);
    save(); renderEditor(); toast('Here’s a sample year. Tap ✨ Make my reel to see it.'); fetchRoutesQuietly();
  };

  /** the home screen's title previews the chosen heading font */
  function applyFonts() {
    const P = TripReel.FONT_PAIRS[state.settings.fonts] || TripReel.FONT_PAIRS.classic;
    $('title').style.fontFamily = P.h; $('title').style.fontWeight = P.hw || 900;
    $('title').style.textTransform = P.caps ? 'uppercase' : '';
    sizeTitle();
    TripReel.loadFonts(state.settings.fonts).then(sizeTitle); // re-measure once the font has arrived
  }
  applyFonts();

  /* ================= settings ================= */
  function renderSettings() {
    const s = state.settings;
    $('styleOpts').innerHTML = '';
    for (const [k, st] of Object.entries(TripReel.STYLES)) {
      const b = document.createElement('button'); b.className = 'style-opt' + (s.style === k ? ' on' : '');
      b.innerHTML = `<div class="globe" style="background: radial-gradient(circle at 35% 30%, ${st.landHi} 0 18%, ${st.ocean[0]} 19% 45%, ${st.ocean[1]} 80%); box-shadow: 0 0 0 6px ${st.space[1]} inset"></div>${st.name}`;
      b.onclick = () => { s.style = k; save(); renderSettings(); };
      $('styleOpts').appendChild(b);
    }
    // route colors: a palette plus a custom color picker (the rainbow swatch)
    const swatches = (id, key) => {
      const box = $(id); box.innerHTML = '';
      for (const c of ACCENTS) {
        const b = document.createElement('button'); b.className = 'swatch' + (s[key] === c ? ' on' : ''); b.style.background = c;
        b.setAttribute('aria-label', c); b.onclick = () => { s[key] = c; save(); renderSettings(); };
        box.appendChild(b);
      }
      const custom = !ACCENTS.includes(s[key]);
      const lab = document.createElement('label'); lab.className = 'swatch custom' + (custom ? ' on' : '');
      if (custom) lab.style.background = s[key];
      lab.innerHTML = '<input type="color" aria-label="Custom color">';
      const inp = lab.querySelector('input'); inp.value = s[key];
      inp.oninput = () => { s[key] = inp.value; lab.style.background = inp.value; lab.classList.add('on'); box.querySelectorAll('button.on').forEach(x => x.classList.remove('on')); save(); };
      box.appendChild(lab);
    };
    swatches('accentOpts', 'accent'); swatches('accent2Opts', 'accent2');
    // font pairs: each button is set in its own heading + body fonts
    $('fontOpts').innerHTML = '';
    for (const [k, P] of Object.entries(TripReel.FONT_PAIRS)) {
      const b = document.createElement('button'); b.className = 'font-opt' + (s.fonts === k ? ' on' : '');
      b.innerHTML = '<span class="fh"></span><span class="fb"></span>';
      const fh = b.querySelector('.fh'), fb = b.querySelector('.fb');
      fh.textContent = P.caps ? P.name.toUpperCase() : P.name; fh.style.fontFamily = P.h; fh.style.fontWeight = P.hw || 800;
      if (P.hs) fh.style.fontSize = (17 * P.hs) + 'px';
      fb.textContent = 'Paris → Tokyo'; fb.style.fontFamily = P.b; fb.style.fontWeight = 500;
      b.onclick = () => { s.fonts = k; save(); TripReel.loadFonts(k); renderSettings(); applyFonts(); };
      $('fontOpts').appendChild(b);
    }
    const seg = (id, key, conv) => document.querySelectorAll(`#${id} button`).forEach(b => {
      b.classList.toggle('on', String(s[key]) === b.dataset.v);
      b.onclick = () => { s[key] = conv ? conv(b.dataset.v) : b.dataset.v; save(); renderSettings(); renderEditor(); };
    });
    seg('aspectSeg', 'aspect'); seg('speedSeg', 'speed', Number); seg('unitSeg', 'units'); seg('qualSeg', 'quality', Number);
    seg('terrainSeg', 'terrain', v => (v === 'false' ? false : v)); seg('tiltSeg', 'tilt', v => v === 'true');
  }
  $('btnSettings').onclick = () => { renderSettings(); $('setSheet').hidden = false; };
  $('btnSetDone').onclick = () => closeSheet('setSheet');
  $('btnCredits').onclick = () => { Credits.render($('creditsList')); closeSheet('setSheet'); $('creditsSheet').hidden = false; $('creditsSheet').querySelector('.sheet').scrollTop = 0; };
  $('btnCreditsDone').onclick = () => { closeSheet('creditsSheet'); renderSettings(); $('setSheet').hidden = false; };
  $('creditsSheet').onclick = e => { if (e.target.id === 'creditsSheet') closeSheet('creditsSheet'); };
  $('setSheet').onclick = e => { if (e.target.id === 'setSheet') closeSheet('setSheet'); };

  /* ================= player ================= */
  const canvas = $('preview');
  const R = new TripReel.Renderer(canvas);
  let playing = false, t = 0, last = 0, raf = 0;
  const dims = (q) => {
    const a = state.settings.aspect, s = q || 540;
    if (a === '1:1') return [s, s];
    if (a === '16:9') return [Math.round(s * 16 / 9 / 2) * 2, s];
    return [s, Math.round(s * 16 / 9 / 2) * 2];
  };
  function fitCanvas() {
    const st = $('stage'), [w, h] = dims();
    const sc = Math.min((st.clientWidth - 20) / w, (st.clientHeight - 12) / h);
    canvas.style.width = Math.floor(w * sc) + 'px'; canvas.style.height = Math.floor(h * sc) + 'px';
  }
  window.addEventListener('resize', () => { if ($('player').classList.contains('active')) fitCanvas(); });
  const fmtT = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  async function ensureRoutes() {
    const need = state.trips.filter(t => t.mode === 'car' && t.route === undefined);
    let none = 0;
    for (const t of need) {
      let r = null;
      try { r = await Places.roadRoute(t.from, t.to); } catch (e) { /* treated as no road */ }
      if (r) { t.route = r.route; t.km = r.km; } else { t.route = null; none++; }
    }
    if (need.length) save();
    if (none) toast(`No main-road route found for ${none} drive${none > 1 ? 's' : ''}, so ${none > 1 ? 'those show' : 'it shows'} as a smooth line.`, 4000);
  }

  $('btnGenerate').onclick = async () => {
    if (!state.trips.length) return;
    $('btnGenerate').disabled = true; $('btnGenerate').textContent = pick(['Packing bags…', 'Checking maps…', 'Fueling up…']);
    await ensureRoutes();
    $('btnGenerate').disabled = false; $('btnGenerate').textContent = '✨ Make my reel';
    previewStep = 0; sizePreview();
    show('player'); fitCanvas();
    $('playerInfo').textContent = `${state.trips.length} trips · ${fmtT(R.duration)}`;
    t = 0; play();
  };
  // The preview is drawn smaller than the video (the saved video always uses the chosen quality).
  // If frames still take too long on this phone, it steps down once or twice more.
  const PREVIEW_SIZES = [540, 432, 360];
  let previewStep = 0, slow = [], warm = 0;
  function sizePreview() {
    const [w, h] = dims(PREVIEW_SIZES[previewStep]);
    R.setSize(w, h); R.build(sorted(), state.settings); slow = []; warm = 0;
  }
  function frame(now) {
    if (playing) {
      t += (now - last) / 1000; last = now;
      if (t >= R.duration) { t = R.duration; pause(); }
    }
    const t0 = performance.now();
    R.draw(t);
    if (playing && ++warm > 45) { // the first frames are always slow (map data and terrain warming up): don't judge them
      slow.push(performance.now() - t0);
      if (slow.length >= 30) {
        slow.sort((a, b) => a - b);
        const typical = slow[slow.length >> 1]; slow = []; // the median, so one hiccup doesn't count
        if (typical > 34 && previewStep < PREVIEW_SIZES.length - 1) {
          previewStep++; sizePreview();
          R.draw(t); // resizing wipes the canvas: redraw now, or it shows black until the next frame
        }
      }
    }
    $('scrub').value = Math.round((t / R.duration) * 1000);
    $('time').textContent = `${fmtT(t)} / ${fmtT(R.duration)}`;
    if (playing) raf = requestAnimationFrame(frame);
  }
  function play() { if (t >= R.duration) t = 0; playing = true; last = performance.now(); $('btnPlay').textContent = '❚❚'; cancelAnimationFrame(raf); raf = requestAnimationFrame(frame); }
  function pause() { playing = false; $('btnPlay').textContent = '▶'; }
  $('btnPlay').onclick = () => (playing ? pause() : play());
  $('scrub').oninput = e => { pause(); t = (e.target.value / 1000) * R.duration; requestAnimationFrame(frame); };
  $('btnBack').onclick = () => { pause(); show('editor'); renderEditor(); };

  /* ---- export ---- */
  let cancelled = false;
  const QUIPS = ['Fueling the plane…', 'Spinning the globe…', 'Drawing the routes…', 'Stamping passports…', 'Collecting souvenirs…', 'Final approach…'];
  $('btnExport').onclick = async () => {
    pause();
    cancelled = false;
    const [w, h] = dims(state.settings.quality === 720 ? 720 : 1080);
    const ov = $('exportOverlay'); ov.hidden = false;
    $('exportTitle').textContent = QUIPS[0]; $('exportBar').style.width = '0%'; $('exportPlane').style.left = '0%'; $('exportPlane').hidden = false;
    $('exportMsg').textContent = `${w}×${h} · keep the app open`; $('exportBtns').innerHTML = '<button class="btn ghost" id="btnExportCancel">Cancel</button>';
    $('btnExportCancel').onclick = () => { cancelled = true; };
    document.querySelector('.spinner').classList.remove('done');
    const N = window.TripReelNative; if (N && N.keepAwake) N.keepAwake(true);
    try {
      const res = await ReelExport.render({
        trips: sorted(), settings: state.settings, width: w, height: h, fps: 30,
        isCancelled: () => cancelled,
        onProgress: (f, msg) => {
          $('exportBar').style.width = (f * 92).toFixed(1) + '%';
          $('exportPlane').style.left = (f * 92) + '%';
          $('exportTitle').textContent = QUIPS[Math.min(QUIPS.length - 1, Math.floor(f * QUIPS.length))];
          $('exportMsg').textContent = msg;
        },
      });
      $('exportTitle').textContent = 'Landing…';
      const name = 'TripReel-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const out = await ReelExport.save(res, name, f => { $('exportBar').style.width = (92 + f * 8).toFixed(1) + '%'; });
      $('exportBar').style.width = '100%';
      document.querySelector('.spinner').classList.add('done');
      $('exportTitle').textContent = 'Your reel is ready! 🎉'; $('exportPlane').hidden = true;
      $('exportMsg').textContent = `Saved to ${out.where} · ${(res.blob.size / 1048576).toFixed(1)} MB`;
      $('exportBtns').innerHTML = `<button class="btn ghost" id="btnExportClose">Close</button>${out.share ? '<button class="btn primary" id="btnShare">Share</button>' : ''}`;
      $('btnExportClose').onclick = () => (ov.hidden = true);
      if (out.share) $('btnShare').onclick = () => out.share();
    } catch (e) {
      if (e.message === 'cancelled') { ov.hidden = true; toast('Flight cancelled. No refunds needed 😉'); return; }
      $('exportTitle').textContent = 'Turbulence! The export failed'; $('exportPlane').hidden = true;
      $('exportMsg').textContent = String(e.message || e);
      $('exportBtns').innerHTML = '<button class="btn primary" id="btnExportClose">Close</button>';
      $('btnExportClose').onclick = () => (ov.hidden = true);
    } finally { if (N && N.keepAwake) N.keepAwake(false); }
  };

  // Android back button support (called from native)
  window.TripReelBack = () => {
    for (const id of ['tripSheet', 'pasteSheet', 'listsSheet', 'setSheet', 'creditsSheet']) if (!$(id).hidden) { closeSheet(id); return true; }
    if (!$('exportOverlay').hidden) return true;
    if ($('player').classList.contains('active')) { pause(); show('editor'); renderEditor(); return true; }
    return false;
  };

  // start loading the terrain textures right away; redraw the preview once they arrive
  TripReel.loadRelief().then(() => { if ($('player').classList.contains('active') && !playing) requestAnimationFrame(frame); });
  renderEditor(); fetchRoutesQuietly();
})();
