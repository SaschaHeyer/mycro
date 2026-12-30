/* Mycro accounts — passwordless sign-in shared by the Grow Log and the Culture Library.
   ------------------------------------------------------------------------------------
   Why it exists: a Founding Grower paid for "early access to the app", and until now the
   only thing behind that was an anonymous restore link you had to keep track of. This is
   the account: you type your email, we send a one-time link, and from then on your log
   lives against your identity and syncs on every change from any device you sign in on.

   Design rules this file keeps:
   - The device stays the source of truth. Sync is PUSH-only; the only pull is an explicit
     one at sign-in, and it asks first if there is anything on the device to lose.
   - Signing out never deletes local data. The log is still in localStorage afterwards.
   - Everything degrades: no network, no account, no problem — the tool works offline
     exactly as it did before, which is what people already rely on.
   - No passwords, anywhere. There is nothing here to leak.
*/
(function (w) {
  'use strict';
  var API = 'https://mycro-806349486128.us-central1.run.app';
  var TOKEN_KEY = 'mycro_session';
  var EMAIL_KEY = 'mycro_email';
  // "this device has a real account relationship" — set only when a sign-in actually
  // succeeds or a link is issued to someone entitled to one. Deliberately NOT set by a
  // refused ask: being told no is not a reason to greet you with the form again. Sign-out
  // never clears it, because signing out means "not now", not "I have no account".
  var SEEN_KEY = 'mycro_acct_seen';
  // Mirrors the server's rule. ":" is excluded on purpose — "mailto:you@farm.com" used to
  // pass as a valid address, and a paying grower was told he wasn't one because of it.
  // Apostrophes stay legal: o'brien@example.ie is a real address.
  var EMAIL_RE = /^[^@\s:,;<>\\]+@[^@\s:,;<>\\]+\.[^@\s:,;<>\\]+$/;
  // Absorb what people actually paste out of mail clients and contact cards.
  function cleanEmail(v) {
    var s = String(v == null ? '' : v).slice(0, 200).trim();
    var angled = s.match(/<([^<>]+)>\s*$/);        // "Michael Jones <m@farm.com>"
    if (angled) s = angled[1].trim();
    return s.replace(/^mailto:\s*/i, '').replace(/^["'<]+|["'>]+$/g, '').trim().toLowerCase();
  }

  function ls(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k) || '';
      if (v === null) { localStorage.removeItem(k); return ''; }
      localStorage.setItem(k, v); return v;
    } catch (e) { return ''; }
  }
  var token = function () { return ls(TOKEN_KEY); };

  /* All calls use a text/plain body so they stay CORS-simple (no preflight), matching the
     rest of the site's endpoints. The session rides in the body, not a header. */
  function post(path, body) {
    return fetch(API + path, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(body || {})
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var err = new Error(j.error || ('http ' + r.status)); err.body = j; err.status = r.status; throw err; }
        return j;
      });
    });
  }

  var state = { email: '', founder: false, plan: '', ready: false };
  function badge() {
    if (state.founder) return '<span class="acctBadge">★ Founding Grower</span> ';
    if (state.plan === 'comp') return '<span class="acctBadge comp">Test access</span> ';
    return '';
  }
  var hooks = { getState: null, setState: null, onChange: null };
  var syncTimer = null, syncing = false;

  function signedIn() { return !!token() && !!state.email; }

  /* ---- sync: push with a base, merge on conflict (I171) ----
     The account was one slot, the same shape I170 fixed on the private link: a device
     holding an older copy wrote it over the newer one on its next change, and opening a
     device with work on it asked "replace?" every single time, where both answers lose
     something (OK drops this device's unsent edits, Cancel overwrites the other device's
     on the next push). Now each push says which version it was based on, a stale one
     comes back as 409 with the account's copy, and the two are merged record by record
     with the same three-way rules as the link (MycroLogSync.merge). The base is the copy
     this device last agreed with the account on, kept per email. */
  var BASE_KEY = 'mycro_account_synced', DIRTY_KEY = 'mycro_account_unsynced';
  function merger() { return w.MycroLogSync && w.MycroLogSync.merge; }
  function readBase() {
    try {
      var b = JSON.parse(ls(BASE_KEY));
      return (b && b.doc && b.at && b.email === state.email) ? b : null;
    } catch (e) { return null; }
  }
  function writeBase(at, docStr) {
    if (!at || !state.email) return;
    ls(BASE_KEY, '{"email":' + JSON.stringify(state.email) + ',"at":' + JSON.stringify(at) + ',"doc":' + docStr + '}');
  }
  function isDirty() { return !!ls(DIRTY_KEY); }
  function sameDoc(a, b) {
    var M = w.MycroLogSync;
    return M ? M.same(a, b) : JSON.stringify(a) === JSON.stringify(b);
  }
  /* Adopt a merged document. Answers whether the screen changed. */
  function adopt(doc) {
    if (!hooks.setState || sameDoc(doc, hooks.getState())) return false;
    return hooks.setState(doc) !== false;
  }

  function scheduleSync() {
    if (!signedIn() || !hooks.getState) return;
    ls(DIRTY_KEY, String(Date.now()));
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(function () { syncTimer = null; pushNow(); }, 1200);
  }
  /* overwrite: this device's copy is meant to win outright (restoring a version), so a
     conflict takes the account's version number and sends again without merging. */
  var lastSent = null;
  function sendLog(tries, overwrite) {
    var b = readBase(), docStr = JSON.stringify(hooks.getState()), stamp = ls(DIRTY_KEY), before = lastSent;
    lastSent = docStr;
    var body = { token: token(), data: hooks.getState() };
    if (b) body.base = b.at;
    return post('/api/account/log', body).then(function (j) {
      writeBase(j && j.updatedAt, docStr);
      if (ls(DIRTY_KEY) === stamp) ls(DIRTY_KEY, null);
      return j;
    }, function (e) {
      if (!(e && e.status === 409 && e.body && tries > 0)) throw e;
      var theirs = e.body.data, M = merger();
      if (theirs && !overwrite && M) {
        // Our own last push, whose answer never arrived, is the base and not another device's work (I228).
        var ours = before && sameDoc(theirs, JSON.parse(before));
        adopt(M(ours ? theirs : (b ? b.doc : null), hooks.getState(), theirs, { prefer: 'local' }));
      }
      writeBase(e.body.updatedAt, JSON.stringify(theirs || {}));
      return sendLog(tries - 1, overwrite);
    });
  }
  function pushNow(overwrite) {
    if (!signedIn() || !hooks.getState || syncing) return Promise.resolve();
    syncing = true;
    setStatus('Saving to your account…');
    return sendLog(3, overwrite === true)
      .then(function () { setStatus('Saved to your account ✓'); })
      .catch(function (e) {
        // Local-first: the log is safe on the device; a failed push retries on the next change.
        if (/not signed in/i.test(e.message)) { clearSession(); setStatus(''); render(); }
        else setStatus('Saved on this device — we’ll sync when the connection is back.', true);
      })
      .then(function () { syncing = false; });
  }

  function clearSession() { ls(TOKEN_KEY, null); ls(EMAIL_KEY, null); state.email = ''; state.founder = false; state.plan = ''; }

  /* ---- UI ---- */
  function el(id) { return document.getElementById(id); }
  function setStatus(msg, isErr) {
    var s = el('acctStatus'); if (!s) return;
    s.textContent = msg || '';
    s.style.color = isErr ? '#b23b3b' : 'var(--muted)';
    s.style.display = msg ? 'block' : 'none';
  }
  function esc(v) {
    return String(v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---- the gate, answered the same way at every door (I92) ----
     There are three ways to ask for an account (the email link, Google, and redeeming a
     link that was mailed), and until now only ONE of them explained itself. The other two
     answered a bare red "not a Founding Grower yet" through setStatus, which writes
     textContent and so cannot carry a link at all: no reason, no reassurance that the free
     tools stay free, and no way to buy. A real grower hit that on 2026-08-15 — twice by
     email, then twice with Google — and the last thing he saw was the emptiest version.
     So the answer lives in one place and every door calls it.
     It REPLACES rather than appends: he asked twice in twelve minutes, and the old
     insertAdjacentHTML stacked a second identical paragraph, which reads as a broken page
     and is the most likely reason he went looking for another way in.
     It also fires the event from every door — we recorded 2 of his 4 attempts, so the one
     number that measures demand for the paid thing was counting half.

     I94 — and then the refusal DOES the thing they came for, instead of describing it.
     Three growers hit this gate in three days (2026-08-15/16/17, nine refusals between
     them) and produced zero founding clicks. One of them tried four times in six minutes,
     sixty seconds after landing from Google — which is not someone evaluating a product
     and deciding to pay, it is someone assuming a web tool needs an account before your
     work is safe. What every one of them was reaching for is the same thing: don't lose
     my log, let me open it on my phone. We give that away free and the notice merely
     MENTIONED it in prose, at the exact moment they had already typed their address into
     the box above. So the offer is now a button: one click backs the log up and emails
     the private link. The $99 stays, below it, where it can be taken by anyone who wants
     the account itself.
     `hooks.keepSafe` is what does it, so the backup chain stays in the page that owns the
     document; with no hook (or an empty log) the prose is unchanged and nothing is offered
     that cannot be delivered. */
  function gatedNotice(via, emailed, addr) {
    var box = el('acctBar'); if (!box) return;
    var old = el('acctGated'); if (old && old.parentNode) old.parentNode.removeChild(old);
    var can = !!hooks.keepSafe && !(hooks.hasWork && !hooks.hasWork());
    // They just typed it into the box above; asking for it a second line down is the kind
    // of small insult that ends a session. Fall back through everywhere we already know it.
    var em = cleanEmail(addr || (el('acctEmail') && el('acctEmail').value) ||
                        ls(EMAIL_HINT) || ls(EMAIL_KEY));
    if (el('acctNew')) el('acctNew').style.display = 'none';      // the refusal carries the same offer; say it once
    box.insertAdjacentHTML('beforeend',
      '<div class="acctHint" id="acctGated" style="color:var(--ink)">' +
      '<p style="margin:0"><b>Accounts come with a Founding Grower spot.</b> ' +
      (emailed ? 'We\'ve emailed you the details. ' : '') +
      'Everything you\'re using stays free and uncapped either way: the grow log, the culture ' +
      'library and the calculators' +
      (can ? '.' : ', and you can still back this log up to a private link and open it on ' +
             'your phone.') +
      '</p>' +
      (can
        ? '<div id="acctKeepBox" style="margin-top:10px">' +
            '<p style="margin:0 0 7px"><b>Your work is safe without an account.</b> ' +
            'We\'ll back this log up now and email you a private link that opens it on any ' +
            'device, including your phone.</p>' +
            '<span class="acctActions">' +
              '<input id="acctKeepEmail" type="email" inputmode="email" autocomplete="email" ' +
                'placeholder="you@farm.com" value="' + esc(EMAIL_RE.test(em) ? em : '') + '">' +
              '<button type="button" class="mini solid" id="acctKeepGo">Email me my log link</button>' +
            '</span>' +
            '<p class="acctKeepNote" id="acctKeepNote" style="margin:7px 0 0;color:var(--muted)">' +
            'Free, no account. We\'ll also send occasional Mycro grow tips; unsubscribe by ' +
            'replying.</p>' +
          '</div>'
        : '') +
      '<p style="margin:10px 0 0"><a href="/#founding">Become a Founding Grower · $99</a> ' +
      '<span style="color:var(--muted)">One payment, refundable any time, and it opens the ' +
      'account straight away.</span></p></div>');
    if (can) el('acctKeepGo').addEventListener('click', keepSafe);
    if (w.track) try { w.track('account_gated', { via: via, offer: can ? 1 : 0 }); } catch (e) {}
  }

  /* The free thing, delivered. Backing up and mailing the link is the page's job (it owns
     the document and the cloud id), so this only validates, reports and counts. */
  function keepSafe() {
    var inp = el('acctKeepEmail'), note = el('acctKeepNote');
    var em = cleanEmail(inp && inp.value);
    if (!EMAIL_RE.test(em)) {
      note.textContent = 'Please enter a valid email.'; note.style.color = '#b23b3b';
      if (inp) inp.focus();
      return;
    }
    var btn = el('acctKeepGo'), prev = btn.textContent;
    btn.disabled = true; btn.textContent = 'Saving…';
    note.style.color = ''; note.textContent = 'Backing up your log…';
    if (w.track) try { w.track('account_gate_keep_click', {}); } catch (e) {}
    Promise.resolve(hooks.keepSafe(em))
      .then(function () {
        var b = el('acctKeepBox');
        if (b) b.innerHTML =
          '<p style="margin:0"><b>Sent ✓</b> Your log is backed up and the private link is ' +
          'in your inbox. Every change on this device syncs to it from now on.</p>';
        if (w.track) try { w.track('account_gate_keep_sent', {}); } catch (e) {}
      })
      .catch(function () {
        note.textContent = 'Could not send just now — please try again in a moment.';
        note.style.color = '#b23b3b';
        btn.disabled = false; btn.textContent = prev;
      });
  }

  /* ---- the front door of a free tool (I97) ----
     Nine strangers asked for an account in a week and not one of them added a batch, an
     export, or anything else: every recorded ask fired 33 to 90 seconds after landing, with
     nothing on the device. The reason was on the page. Under an eyebrow reading "Free tool ·
     no sign-up", the first interactive control in <main> was a labelled "Sign in to your
     Mycro account" form with a Google button, and the tool itself sat below the fold. A
     visitor's whole first screen ended in a sign-in prompt, so they did the obvious thing,
     were refused, and left without ever using what we came here to give away.
     So the signed-out bar is now one quiet line until it is asked for. It still says the
     words "Sign in", because success.html tells a buyer to look for exactly those. */
  var expanded = false;
  function wantsSignin() {
    // EMAIL_HINT is deliberately absent: requestLink() writes it BEFORE the server answers,
    // so a refused non-payer carries it too, and they are the one group this must not greet.
    return expanded || !!ls(SEEN_KEY) || !!ls(EMAIL_KEY) ||
           // Anyone arriving ON a sign-in link is signing in, whatever this device remembers.
           // These paths write their own markup, but if one fails it must fail into the form
           // and not into a collapsed line that hides the error it just wrote.
           /[?&](signin=1|mode=signIn|oobCode=|login=)/.test(w.location.search) ||
           /^#?signin$/i.test(w.location.hash || '');
  }
  function openSignin() {
    expanded = true;
    render();
    var i = el('acctEmail'); if (i) { try { i.focus(); } catch (e) {} }
    if (w.track) try { w.track('account_open_signin', {}); } catch (e) {}
  }

  function render() {
    var box = el('acctBar'); if (!box) return;
    if (signedIn()) {
      box.innerHTML =
        '<div class="acctRow">' +
          '<span class="acctWho">' +
            badge() +
            'Signed in as <b>' + esc(state.email) + '</b>' +
          '</span>' +
          '<span class="acctActions">' +
            '<button type="button" class="mini" id="acctPull">Load from my account</button> ' +
            '<button type="button" class="mini" id="acctHist">Earlier versions</button> ' +
            '<button type="button" class="mini ghosty" id="acctOut">Sign out</button>' +
          '</span>' +
        '</div>' +
        '<p class="acctHint">Every change on this device saves to your account automatically. ' +
        'Sign in on your phone and the same log is there. Every version is kept, so a bad ' +
        'day is a step back and not an ending.</p>' +
        '<div id="acctHistBox" class="acctHist" style="display:none"></div>' +
        '<div id="acctStatus" class="acctStatus" style="display:none"></div>';
      el('acctOut').addEventListener('click', signOut);
      el('acctPull').addEventListener('click', function () { pull(true); });
      el('acctHist').addEventListener('click', showHistory);
    } else if (!wantsSignin()) {
      box.innerHTML =
        '<div class="acctRow">' +
          '<span class="acctLbl">Free to use. No account needed.</span>' +
          '<span class="acctActions">' +
            '<button type="button" class="mini" id="acctOpen">Founding Grower? Sign in</button>' +
          '</span>' +
        '</div>' +
        '<div id="acctStatus" class="acctStatus" style="display:none"></div>';
      el('acctOpen').addEventListener('click', openSignin);
    } else {
      box.innerHTML =
        '<div class="acctRow">' +
          '<label class="acctLbl" for="acctEmail">Sign in to your Mycro account</label>' +
          '<span class="acctActions">' +
            '<button type="button" class="mini gbtn" id="acctGoogle">' +
              '<svg viewBox="0 0 18 18" aria-hidden="true"><path fill="#4285F4" d="M17.6 9.2c0-.6-.1-1.2-.2-1.8H9v3.4h4.8a4.1 4.1 0 0 1-1.8 2.7v2.2h2.9c1.7-1.6 2.7-3.9 2.7-6.5z"/><path fill="#34A853" d="M9 18c2.4 0 4.5-.8 6-2.2l-2.9-2.2c-.8.5-1.8.9-3.1.9-2.4 0-4.4-1.6-5.1-3.8H.9v2.3A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.9 10.7a5.4 5.4 0 0 1 0-3.4V5H.9a9 9 0 0 0 0 8l3-2.3z"/><path fill="#EA4335" d="M9 3.6c1.3 0 2.5.5 3.4 1.3l2.6-2.6A9 9 0 0 0 .9 5l3 2.3C4.6 5.2 6.6 3.6 9 3.6z"/></svg>' +
              'Continue with Google</button>' +
            '<span class="acctOr">or</span>' +
            '<input id="acctEmail" type="email" inputmode="email" autocomplete="email" placeholder="you@farm.com">' +
            '<button type="button" class="mini solid" id="acctGo">Email me a link</button>' +
          '</span>' +
        '</div>' +
        '<p class="acctHint">No password — we email you a one-time link. Just paid? Use ' +
        '<b>the same email you paid with</b>. Accounts are opened by a <b>Founding Grower</b> spot; ' +
        'the grow log itself stays free and uncapped without one.</p>' +
        // 13 of 16 people who opened this form left without asking (I224): it named the spot and
        // gave no price and no way to it, so the only route to the offer was to be refused first.
        '<p class="acctHint" id="acctNew"><b>No account yet?</b> ' +
        '<a href="/#founding" id="acctBuy">A Founding Grower spot is $99, paid once</a>. It gives you ' +
        'this log on every device you sign in on, every earlier version, and a weekly email about your ' +
        'own grows. Staying free is fine too: a private link opens the same log on your phone.</p>' +
        '<div id="acctStatus" class="acctStatus" style="display:none"></div>';
      el('acctGo').addEventListener('click', requestLink);
      el('acctGoogle').addEventListener('click', googleSignIn);
      el('acctBuy').addEventListener('click', function () { if (window.track) try { track('account_signin_buy', {}); } catch (e) {} });
      el('acctEmail').addEventListener('keydown', function (e) { if (e.key === 'Enter') requestLink(); });
    }
    if (hooks.onChange) try { hooks.onChange(state); } catch (e) {}
  }

  function requestLink() {
    var inp = el('acctEmail'), em = cleanEmail(inp.value);
    if (!EMAIL_RE.test(em)) { setStatus('Please enter a valid email.', true); inp.focus(); return; }
    var btn = el('acctGo'), prev = btn.textContent;
    btn.disabled = true; btn.textContent = 'Sending…';
    ls(EMAIL_HINT, em);        // so opening the link on this device needs no retyping
    // Where this person first arrived, like every other capture route sends. This one did not,
    // so the gate, which produced several of our leads, recorded none of their channels (I157).
    // Resolved here, at click time: track.js is deferred and may not exist when this file runs.
    var first = null;
    try { first = (window.mycroFirstTouch && window.mycroFirstTouch()) || null; } catch (e) {}
    post('/api/auth/request', { email: em, first: first })
      .then(function (j) {
        // The server now says whether the mail actually left. Telling someone to check an
        // inbox for an email that was never sent leaves them waiting on nothing, and on this
        // screen that person may well have just paid us.
        if (j && j.sent === false) {
          setStatus('We could not send that email just now. Please tap send again in a moment.', true);
          return;
        }
        if (j && j.gated) {
          // Not a Founding Grower yet — say so here, not only in the email.
          setStatus('');
          gatedNotice('email', true, em);
          return;
        }
        // Entitled to an account, so this device gets the full bar from now on. Set here
        // and not above the gate check: a refused ask must not re-open the form next visit.
        ls(SEEN_KEY, '1');
        setStatus('Check ' + em + ' — the link works once and expires in 30 minutes.');
        if (w.track) try { w.track('account_link_requested', {}); } catch (e) {}
      })
      .catch(function () { setStatus('Could not send just now — please try again in a moment.', true); })
      .then(function () { btn.disabled = false; btn.textContent = prev; });
  }

  function signOut() {
    var t = token();
    clearSession(); render();
    setStatus('Signed out. Your log is still saved on this device.');
    if (t) post('/api/auth/logout', { token: t }).catch(function () {});
    if (w.track) try { w.track('account_signout', {}); } catch (e) {}
  }

  /* ---- version history (I79) ----
     The account keeps every distinct version that was pushed. This lists them with what was
     actually in each one — "3 batches · 13 cultures" is the number a grower recognises as
     theirs or not — and puts any of them back. Restoring pushes, and a push snapshots, so
     the state you restored over is itself still there afterwards. */
  function whenWords(iso) {
    var t = Date.parse(iso); if (isNaN(t)) return iso;
    var mins = Math.round((Date.now() - t) / 60000), d = new Date(t);
    var clock = d.toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric',
                                       hour: '2-digit', minute: '2-digit' });
    if (mins < 1) return 'just now';
    if (mins < 60) return mins + ' min ago · ' + clock;
    if (mins < 60 * 24) return Math.round(mins / 60) + 'h ago · ' + clock;
    return Math.round(mins / 1440) + ' days ago · ' + clock;
  }
  function countWords(c) {
    if (!c) return 'saved log';
    var p = [];
    if (c.batches) p.push(c.batches + ' batch' + (c.batches === 1 ? '' : 'es'));
    if (c.cultures) p.push(c.cultures + ' culture' + (c.cultures === 1 ? '' : 's'));
    if (c.sources) p.push(c.sources + ' source' + (c.sources === 1 ? '' : 's'));
    return p.length ? p.join(' · ') : 'empty';
  }
  function showHistory() {
    var box = el('acctHistBox'); if (!box) return;
    if (box.style.display !== 'none') { box.style.display = 'none'; return; }
    box.style.display = 'block';
    box.innerHTML = '<p class="acctHint">Loading your earlier versions…</p>';
    post('/api/account/revisions', { token: token() }).then(function (j) {
      var rv = (j && j.revisions) || [];
      if (!rv.length) {
        box.innerHTML = '<p class="acctHint">No earlier versions yet — the next change you make ' +
          'starts the history.</p>';
        return;
      }
      box.innerHTML = '<p class="acctHint"><b>Earlier versions of your log.</b> Restoring replaces ' +
        'what is on this device — and keeps what you replaced, so you can come back.</p>' +
        '<ul class="acctRevs">' + rv.map(function (r) {
          return '<li><span class="revWhen">' + esc(whenWords(r.savedAt)) + '</span>' +
            '<span class="revWhat">' + esc(countWords(r.counts)) + '</span>' +
            '<button type="button" class="mini" data-rev="' + esc(r.id) + '">Restore this</button></li>';
        }).join('') + '</ul>';
      box.addEventListener('click', function (e) {
        // closest: a translated page wraps the button's words in <font>, and the click lands there (I227)
        var b = e.target && e.target.closest && e.target.closest('[data-rev]');
        if (b) restore(b.getAttribute('data-rev'), b);
      });
    }).catch(function () {
      box.innerHTML = '<p class="acctHint">Could not load your history just now.</p>';
    });
  }
  function restore(id, btn) {
    if (!hooks.setState) return;
    if (!w.confirm('Put this version back on this device? What is here now is kept in your ' +
                   'history, so this can be undone.')) return;
    if (btn) { btn.disabled = true; btn.textContent = 'Restoring…'; }
    post('/api/account/revision', { token: token(), id: id }).then(function (j) {
      if (!j || !j.data) throw new Error('empty');
      var ok = hooks.setState(j.data);
      if (ok === false) throw new Error('rejected');
      el('acctHistBox').style.display = 'none';
      // Say it AFTER the push settles: pushNow() writes its own "Saved" line, and the
      // message that matters to someone who just got their work back is the restore.
      pushNow(true).then(function () {
        setStatus('Restored the version from ' + whenWords(j.savedAt) + ' ✓');
      });
      if (w.track) try { w.track('account_restore', {}); } catch (e) {}
    }).catch(function () {
      setStatus('Could not restore that version — nothing on this device was changed.', true);
      if (btn) { btn.disabled = false; btn.textContent = 'Restore this'; }
    });
  }

  /* Pull the account's copy onto this device. Always asks before replacing real work. */
  function pull(manual) {
    if (!signedIn()) return Promise.resolve();
    return post('/api/account', { token: token() }).then(function (j) {
      state.email = j.email; state.founder = !!j.founder; state.plan = j.plan || 'free';
      ls(EMAIL_KEY, j.email);
      if (!j.data) {                       // nothing stored yet → this device seeds the account
        render();
        if (hooks.getState) pushNow();
        else setStatus('Signed in.');
        return;
      }
      /* Merge, never "replace?" (I171). With a base, the three-way rules decide record by
         record, and the account's side wins a true conflict on a pull. Without one (a device
         that has never synced with this account) nothing can be called a deletion, so a
         device holding the grower's own work is a union: every record on either side
         survives. A device holding nothing of theirs (the sample seed) simply takes the
         account copy, as it always did. The counts are the grower's own records on both
         sides (I127). */
      var M = merger(), b = readBase();
      if (!hooks.setState || !hooks.getState) { render(); return; }
      if (syncTimer || syncing) { render(); return; }      // an edit is on its way; its push merges
      if (b && j.updatedAt && b.at === j.updatedAt) {
        render();
        if (isDirty()) return pushNow();
        if (manual) setStatus('This device already has your latest log ✓');
        return;
      }
      var before = hooks.getState(), merged;
      var localCount = hooks.countLocal ? hooks.countLocal() : 0;
      if (!M) {                                           // logsync.js failed to load: the old question
        var remoteCount = hooks.countOf ? hooks.countOf(j.data) : 0;
        var replace = localCount <= 0 || w.confirm(
          'Your account has a saved log (' + remoteCount + ' record' + (remoteCount === 1 ? '' : 's') +
          ' you logged yourself). This device has ' + localCount +
          '. Load the account copy and replace what is on this device?');
        render();
        if (replace) { hooks.setState(j.data); setStatus('Loaded from your account ✓'); }
        return;
      }
      if (b) merged = M(b.doc, before, j.data, { prefer: 'remote' });
      else if (localCount > 0) merged = M(null, before, j.data, { prefer: 'remote' });
      else merged = j.data;
      render();
      var changed = adopt(merged);
      writeBase(j.updatedAt, JSON.stringify(j.data));
      var msg = (changed && !b && localCount > 0) ? 'Combined this device’s log with your account ✓'
              : changed ? 'Loaded the latest from your account ✓'
              : manual ? 'This device already has your latest log ✓' : '';
      // Say it after the push settles, or "Saved" overwrites the line that explains what happened.
      if (!sameDoc(hooks.getState(), j.data)) {
        ls(DIRTY_KEY, String(Date.now()));
        return pushNow().then(function () { if (msg) setStatus(msg); });
      }
      if (msg) setStatus(msg);
    }).catch(function (e) {
      if (/not signed in/i.test(e.message)) { clearSession(); render(); }
      else setStatus('Could not reach your account just now.', true);
    });
  }

  /* ---- Firebase sign-in link ----
     Firebase issues and verifies the identity; we exchange its ID token for a Mycro
     session so everything downstream (the gate, the account, the log) is unchanged.
     Loaded from the CDN only when a sign-in link is actually being opened, so a normal
     visit to a free tool still downloads nothing extra. */
  var FB = {
    apiKey: 'AIzaSyBd3BuSaAeaUqEX-ex6VZrzcxbveLXsD3k',
    authDomain: 'niche-ceo-3.firebaseapp.com',
    projectId: 'niche-ceo-3',
    appId: '1:806349486128:web:d496c1590d712289c215f5'
  };
  var EMAIL_HINT = 'mycro_signin_email';

  /* ---- Continue with Google ----
     The SDK is loaded ONLY when someone actually clicks the button — a grower who never
     signs in downloads none of it. The popup goes through the Firebase auth domain, which
     is what makes this work without adding our own domain to an OAuth client we cannot
     edit. Popups are unreliable on phones, so a blocked popup falls back to a redirect. */
  var FB_SDK = 'https://www.gstatic.com/firebasejs/10.14.1/';
  var _fb = null;
  function loadFirebase() {
    if (_fb) return _fb;
    _fb = Promise.all([
      import(FB_SDK + 'firebase-app.js'),
      import(FB_SDK + 'firebase-auth.js')
    ]).then(function (mods) {
      var app = mods[0], auth = mods[1];
      var a = app.getApps().length ? app.getApp() : app.initializeApp(FB);
      return { app: a, auth: auth, instance: auth.getAuth(a) };
    });
    return _fb;
  }

  function exchangeIdToken(idToken, via) {
    // A refusal here is captured as a lead like the email door's (I158), so it carries the
    // same first touch, resolved now for the same reason (track.js is deferred).
    var first = null;
    try { first = (window.mycroFirstTouch && window.mycroFirstTouch()) || null; } catch (e) {}
    return post('/api/auth/firebase', { idToken: idToken, via: via, first: first }).then(function (j) {
      if (!j || !j.token || !EMAIL_RE.test(j.email || '')) throw new Error('bad session');
      ls(TOKEN_KEY, j.token); ls(EMAIL_KEY, j.email); ls(EMAIL_HINT, null); ls(SEEN_KEY, '1');
      state.email = j.email; state.founder = !!j.founder; state.plan = j.plan;
      render();
      setStatus('Signed in as ' + j.email + '.');
      if (w.track) try { w.track('account_signin', { via: via, founder: j.founder ? 1 : 0 }); } catch (e) {}
      return pull(false).then(function () { return true; });
    });
  }

  function googleSignIn() {
    setStatus('Opening Google…');
    var btn = el('acctGoogle'); if (btn) btn.disabled = true;
    return loadFirebase().then(function (fb) {
      var provider = new fb.auth.GoogleAuthProvider();
      return fb.auth.signInWithPopup(fb.instance, provider)
        .catch(function (e) {
          // phones block popups routinely; a redirect is the reliable path there
          if (/popup|not-supported|cancelled-popup/i.test(e.code || e.message || '')) {
            try { sessionStorage.setItem('mycro_google_redirect', '1'); } catch (x) {}
            return fb.auth.signInWithRedirect(fb.instance, provider).then(function () { return null; });
          }
          throw e;
        })
        .then(function (cred) {
          if (!cred) return false;                       // redirect took over
          return cred.user.getIdToken().then(function (t) { return exchangeIdToken(t, 'google'); });
        });
    }).catch(function (e) {
      if (btn) btn.disabled = false;
      if (/not a founding grower|gated/i.test(e.message)) {
        // A refusal, not a failure. Say the same thing the email door says.
        var b = e.body || {};
        setStatus('That Google account is not a Founding Grower yet.', true);
        gatedNotice('google', !!b.sent, b.email);
      } else {
        setStatus('Google sign-in did not complete. You can use the email link instead.', true);
      }
      return false;
    });
  }

  /* If we sent the browser away to Google, pick the result up when it comes back. */
  function completeGoogleRedirect() {
    var pending = false;
    try { pending = sessionStorage.getItem('mycro_google_redirect') === '1'; } catch (e) {}
    if (!pending) return Promise.resolve(false);
    try { sessionStorage.removeItem('mycro_google_redirect'); } catch (e) {}
    // We sent this browser to Google, so whatever comes back, this person is signing in.
    // The controls have to be on screen for the result — success or "try again" — to mean
    // anything. A blocked popup falling back to redirect is routine on phones.
    expanded = true; render();
    return loadFirebase()
      .then(function (fb) { return fb.auth.getRedirectResult(fb.instance); })
      .then(function (cred) {
        if (!cred || !cred.user) return false;
        return cred.user.getIdToken().then(function (t) { return exchangeIdToken(t, 'google-redirect'); });
      })
      .catch(function (e) {
        // Redirect is the routine path on phones, so a refusal lands here as often as in
        // googleSignIn. Until I158 it was told "did not complete, try again", which is false
        // and sends a refused grower round the same loop.
        if (/not a founding grower|gated/i.test((e && e.message) || '')) {
          var b = e.body || {};
          setStatus('That Google account is not a Founding Grower yet.', true);
          gatedNotice('google-redirect', !!b.sent, b.email);
        } else {
          setStatus('Google sign-in did not complete. Try again.', true);
        }
        return false;
      });
  }

  function isFirebaseLink() {
    return /[?&]mode=signIn/.test(w.location.search) && /[?&]oobCode=/.test(w.location.search);
  }

  /* Redeem the link through the Identity Toolkit REST API rather than the full SDK — one
     small request instead of ~150KB of JavaScript on a page that is mostly used offline. */
  function completeFirebaseLink() {
    var oob = (/[?&]oobCode=([^&]+)/.exec(w.location.search) || [])[1];
    if (!oob) return Promise.resolve(false);
    // Strip the code from the address bar straight away — it is a credential, and it
    // should not sit in history or get copied into a message.
    try { history.replaceState({}, '', w.location.pathname + w.location.hash); } catch (e) {}

    var email = ls(EMAIL_HINT) || ls(EMAIL_KEY);
    if (EMAIL_RE.test(email)) return redeem(oob, email);

    // Opened on a different device from the one that asked (a link requested on a laptop
    // and opened on a phone is the normal case). Firebase requires the address to be
    // confirmed; ask for it properly rather than throwing a browser prompt at someone who
    // has just paid us.
    return askForEmail(oob);
  }

  function askForEmail(oob) {
    var box = el('acctBar');
    box.innerHTML =
      '<div class="acctRow">' +
        '<label class="acctLbl" for="acctConfirm">Confirm your email to finish signing in</label>' +
        '<span class="acctActions">' +
          '<input id="acctConfirm" type="email" inputmode="email" autocomplete="email" placeholder="you@farm.com">' +
          '<button type="button" class="mini solid" id="acctConfirmGo">Sign me in</button>' +
        '</span>' +
      '</div>' +
      '<p class="acctHint">You asked for this link on another device, so we need the address it ' +
      'was sent to. Nothing else is needed — there is no password.</p>' +
      '<div id="acctStatus" class="acctStatus" style="display:none"></div>';
    var inp = el('acctConfirm');
    try { inp.focus(); } catch (e) {}
    return new Promise(function (resolve) {
      var go = function () {
        var em = cleanEmail(inp.value);
        if (!EMAIL_RE.test(em)) { setStatus('Please enter the email the link was sent to.', true); return; }
        el('acctConfirmGo').disabled = true;
        redeem(oob, em).then(resolve);
      };
      el('acctConfirmGo').addEventListener('click', go);
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
    });
  }

  function redeem(oob, email) {

    return fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithEmailLink?key=' + FB.apiKey, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, oobCode: decodeURIComponent(oob) })
    })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.idToken) throw new Error((j.error && j.error.message) || 'link failed');
        return exchangeIdToken(j.idToken, 'email-link');   // one exchange path for both routes
      })
      .catch(function (e) {
        // Re-render so the grower has the sign-in controls back and can ask for a fresh link.
        // The oobCode was stripped from the URL on arrival (line above), so say so explicitly
        // rather than relying on wantsSignin() still being able to see it.
        expanded = true;
        render();
        if (/not a founding grower|gated/i.test(e.message)) {
          setStatus('That account is not a Founding Grower yet.', true);
          gatedNotice('link', false);
        } else {
          setStatus(/EXPIRED|INVALID/i.test(e.message)
            ? 'That sign-in link has expired or was already used — ask for a new one.'
            : 'Could not complete sign-in. Ask for a fresh link and try again.', true);
        }
        return false;
      });
  }

  /* A ?login=<token> in the URL is the one-time link being opened. */
  function consumeLoginToken() {
    var m = /[?&]login=([a-f0-9]{16,64})/.exec(w.location.search);
    if (!m) return Promise.resolve(false);
    var t = m[1];
    // Strip it from the address bar immediately — a one-time token should not sit in history.
    try { history.replaceState({}, '', w.location.pathname + w.location.hash); } catch (e) {}
    return post('/api/auth/verify', { token: t }).then(function (j) {
      if (!j || !j.token || !EMAIL_RE.test(j.email || '')) throw new Error('bad session');
      ls(TOKEN_KEY, j.token); ls(EMAIL_KEY, j.email); ls(SEEN_KEY, '1');
      state.email = j.email; state.founder = !!j.founder; state.plan = j.plan;
      render();
      setStatus('Signed in as ' + j.email + '.');
      if (w.track) try { w.track('account_signin', { founder: j.founder ? 1 : 0 }); } catch (e) {}
      return pull(false).then(function () { return true; });
    }).catch(function () {
      expanded = true;                 // the token is already stripped from the URL by here
      render();
      setStatus('That sign-in link has expired or was already used — ask for a new one.', true);
      return false;
    });
  }

  /* ---- public ---- */
  w.MycroAccount = {
    /* hooks: getState() -> the document to sync; setState(doc) -> adopt a pulled document;
       countLocal() / countOf(doc) -> batch counts, used only to warn before replacing. */
    init: function (opts) {
      hooks = Object.assign(hooks, opts || {});
      /* A page that IS the sign-in page (docs/sign-in.html) opens with the form already
         showing, rather than the quiet one-line prompt the tools use (I97). It sets this
         instead of calling openSignin() so that account_open_signin does NOT fire: that
         event measures in-product demand for an account, and someone who arrived by
         searching "mycro login" is a different population. Merging the two would make
         neither readable — the same rule that keeps account-gate-link and growlog-backup
         apart. The tools never pass it, so their collapsed bar is untouched. */
      if (opts && opts.expanded) expanded = true;
      var em = ls(EMAIL_KEY);
      if (token() && em) { state.email = em; }
      render();
      var first = isFirebaseLink() ? completeFirebaseLink()
                : (/[?&]login=/.test(w.location.search) ? consumeLoginToken() : completeGoogleRedirect());
      first.then(function (didLogin) {
        if (!didLogin && signedIn()) pull(false);   // refresh badge + adopt newer server copy
        state.ready = true;
      });
      /* Coming back to the app is when another device has most likely moved on (I171, the
         same rule as the link's pull in logsync.js). Never mid-edit: a form a grower is
         typing into must not be repainted under them. */
      var lastPull = 0;
      function again() {
        if (document.visibilityState !== 'visible' || !signedIn() || !state.ready) return;
        if (hooks.busy && hooks.busy()) return;
        if (Date.now() - lastPull < 15000) return;
        lastPull = Date.now();
        pull(false);
      }
      document.addEventListener('visibilitychange', again);
      /* A laptop shut with the app open wakes still "visible": no visibilitychange fires (I173 on
         the link, ported here in I175 so a signed-in laptop does not print labels from the copy it
         had before the lid closed). Focus shares the 15 s throttle above; a bfcache return and a
         clock jump that only sleep produces are the other two ways back. */
      w.addEventListener('focus', again);
      w.addEventListener('pageshow', function (e) { if (e.persisted) again(); });
      var tick = Date.now();
      setInterval(function () {
        var n = Date.now(), slept = n - tick > 90000; tick = n;
        if (slept) again();
      }, 30000);
      w.addEventListener('online', function () { if (isDirty()) pushNow(); else again(); });
    },
    signedIn: signedIn,
    email: function () { return state.email; },
    isFounder: function () { return !!state.founder; },
    scheduleSync: scheduleSync,
    pushNow: pushNow
  };
})(window);
