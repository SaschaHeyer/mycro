/* NEW SPECIES IN THE LIST, AND THE RECORDS THAT WERE WAITING FOR THEM (I191).
   A real farm grows Italian oyster and wood ear. Neither was in the species list, so 33 of its 85
   runs, 23 of its cultures and 2 of its sources were filed as "Other" with the name typed in, and
   every one of them got the general colonisation window and no published BE range. Both are in
   the list now. This module answers one question for both tools: which of the grower's own
   "Other" records carry a name that IS one of those species, so the page can offer to move them.

   Rules (pinned in tests/new-species.spec.js):
   (a) positive identification only: a name matches a species rule or it is left alone. "Snow
       oyster" is not Italian oyster, "Enoki" is not wood ear;
   (b) a culture has no name of its own: it moves when the source at the root of its line moves,
       and never on its own guess;
   (c) seeded examples are never offered or touched;
   (d) nothing is written until the grower presses the button (never on load), and the typed
       name stays on the record, so the move loses nothing;
   (e) hasOwnProperty on every map (the "constructor" trap, I91/I115). */
(function () {
  var RULES = [
    { key: 'italian', re: /^(italian|phoenix)( oyster)?( mushrooms?)?s?$|pulmonarius/ },
    { key: 'woodear', re: /^(black |cloud |jelly )?wood ?ears?( mushrooms?)?$|auricularia/ }
  ];
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function norm(s) { return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase(); }
  function speciesForName(name) {
    var n = norm(name); if (!n) return null;
    for (var i = 0; i < RULES.length; i++) if (RULES[i].re.test(n)) return RULES[i].key;
    return null;
  }
  function arr(x) { return Array.isArray(x) ? x : []; }

  // isSeeded(kind, id) -> true for our examples. known = the page's SPECIES map (a key we do not
  // carry is never offered, so an older page with a newer module stays quiet).
  function plan(doc, isSeeded, known) {
    doc = doc || {};
    var seeded = typeof isSeeded === 'function' ? isSeeded : function () { return false; };
    var ok = function (k) { return !known || has(known, k); };
    var out = { batches: [], sources: [], cultures: [], names: {}, total: 0 };
    var srcTo = {}, batchTo = {};
    arr(doc.sources).forEach(function (s) {
      if (!s || s.species !== 'other' || seeded('sources', s.id)) return;
      var k = speciesForName(s.sci); if (!k || !ok(k)) return;
      srcTo[s.id] = k; out.sources.push({ id: s.id, to: k }); out.names[String(s.sci).trim()] = k;
    });
    arr(doc.batches).forEach(function (b) {
      if (!b || b.species !== 'other' || seeded('batches', b.id)) return;
      var k = speciesForName(b.speciesName); if (!k || !ok(k)) return;
      batchTo[b.id] = k; out.batches.push({ id: b.id, to: k }); out.names[String(b.speciesName).trim()] = k;
    });
    var byId = {};
    arr(doc.cultures).forEach(function (c) { if (c && c.id) byId[c.id] = c; });
    arr(doc.cultures).forEach(function (c) {
      if (!c || (c.species && c.species !== 'other') || seeded('cultures', c.id)) return;
      var cur = c.parentId, guard = 0, k = null;
      while (cur && guard++ < 200) {
        if (has(byId, cur)) { cur = byId[cur].parentId; continue; }
        if (has(srcTo, cur)) k = srcTo[cur]; else if (has(batchTo, cur)) k = batchTo[cur];
        break;
      }
      if (k) out.cultures.push({ id: c.id, to: k });
    });
    out.total = out.batches.length + out.sources.length + out.cultures.length;
    return out;
  }

  function apply(doc, p) {
    var n = 0;
    [['batches', p.batches], ['sources', p.sources], ['cultures', p.cultures]].forEach(function (pair) {
      var to = {}; pair[1].forEach(function (x) { to[x.id] = x.to; });
      arr(doc[pair[0]]).forEach(function (r) { if (r && has(to, r.id)) { r.species = to[r.id]; n++; } });
    });
    return n;
  }

  window.MycroNewSpecies = { speciesForName: speciesForName, plan: plan, apply: apply };
})();
