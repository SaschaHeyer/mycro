/* Mycro waitlist capture -> API (Cloud Run + Firestore).
   Shared by every page. `source` is the page path so leads are segmented by which
   asset converted them. Message colour is left to CSS (.cta-band p is light on the
   dark bands; .muted is dark on light blocks) so this works on every page. */
window.MYCRO_API = window.MYCRO_API || "https://mycro-806349486128.us-central1.run.app";

/* Same email rule as the server: ":" is excluded so a pasted "mailto:you@farm.com" can't be
   accepted as an address, and paste artifacts are absorbed rather than bounced back at the
   grower. Apostrophes stay legal. */
var MYCRO_EMAIL_RE=/^[^@\s:,;<>\\]+@[^@\s:,;<>\\]+\.[^@\s:,;<>\\]+$/;
function mycroCleanEmail(v){
  var s=String(v==null?'':v).slice(0,200).trim();
  var a=s.match(/<([^<>]+)>\s*$/); if(a) s=a[1].trim();
  return s.replace(/^mailto:\s*/i,'').replace(/^["'<]+|["'>]+$/g,'').trim().toLowerCase();
}

/* ---------------------------------------------------------------------------
   ONE MEMORY PER BROWSER, NOT ONE PER PAGE.
   26 email inputs live across 19 pages of this site and, until now, 25 of them
   started blank on every visit. The only capture that ever remembered anything
   wrote 'mycro_waitlist_email' and NOTHING read it back — a field stored and
   never read is a rule somebody meant to enforce (I99).
   Why this needs its OWN key rather than reusing one that already exists, which
   is the obvious move and the wrong one:
     - 'mycro_email' is account.js's identity slot. wantsSignin() treats it as
       "this browser has an account", so writing a calculator address into it
       re-opens the sign-in bar above the free tool — the exact I97 bug that
       cost a whole loop to undo.
     - 'mycro_signin_email' is a Firebase credential slot: completeFirebaseLink()
       redeems a one-time code AGAINST it. A wrong value there locks a paying
       customer out of the account they bought.
   So both are READ (they are more authoritative than anything typed here) and
   neither is ever written. Only an ACCEPTED capture is remembered (I85/I93/I109):
   an address the server refused must not be spread to every other form.  */
var MYCRO_LEAD_EMAIL_KEY = 'mycro_lead_email';
/* Most authoritative first. The last entry is the retired key, read once so a
   browser that signed up before today is not asked again. */
var MYCRO_EMAIL_KEYS = ['mycro_email', MYCRO_LEAD_EMAIL_KEY, 'mycro_signin_email', 'mycro_waitlist_email'];

function mycroKnownEmail(){
  for(var i=0;i<MYCRO_EMAIL_KEYS.length;i++){
    var v='';
    try{ v=mycroCleanEmail(localStorage.getItem(MYCRO_EMAIL_KEYS[i])||''); }catch(_){ return ''; }
    if(v && MYCRO_EMAIL_RE.test(v)) return v;
  }
  return '';
}
function mycroRememberEmail(email){
  var e=mycroCleanEmail(email);
  if(!MYCRO_EMAIL_RE.test(e)) return false;
  try{ localStorage.setItem(MYCRO_LEAD_EMAIL_KEY, e); }catch(_){ return false; }
  return true;
}
/* Fills every EMPTY email input in scope. Never overwrites what is already there
   (a restored plan link or a half-typed address belongs to the visitor), and
   never touches #acctBar: that bar's fields are sign-in credentials with their
   own chain, and putting a lead address in them would say "you are signed in as"
   to someone who is not. */
function mycroFillKnownEmail(root){
  var e=mycroKnownEmail(); if(!e) return 0;
  var list=(root||document).querySelectorAll('input[type=email]'), n=0;
  for(var i=0;i<list.length;i++){
    var el=list[i];
    if(el.value) continue;
    if(el.closest && el.closest('#acctBar')) continue;
    el.value=e; n++;
  }
  return n;
}
window.mycroKnownEmail=mycroKnownEmail;
window.mycroRememberEmail=mycroRememberEmail;
window.mycroFillKnownEmail=mycroFillKnownEmail;
if(document.readyState==='loading'){
  document.addEventListener('DOMContentLoaded',function(){ mycroFillKnownEmail(); });
}else{ mycroFillKnownEmail(); }

/* The channel a lead ACTUALLY arrived from, captured by track.js on their first ever page
   view and carried here unchanged. Sending document.referrer at submit time credited
   usemycro.com for anyone who browsed before signing up, which was most of them. */
function mycroFirst(){
  try{ return (window.mycroFirstTouch && window.mycroFirstTouch()) || null; }catch(_){ return null; }
}

function mycroWaitlist(e){
  e.preventDefault();
  var f=e.target, msg=document.getElementById('wl-msg');
  var input=f.querySelector('input[type=email]');
  var btn=f.querySelector('button');
  var email=mycroCleanEmail(input.value);
  msg.style.display='block';
  if(!MYCRO_EMAIL_RE.test(email)){
    msg.textContent="Please enter a valid email address."; return false;
  }
  var orig=btn.textContent; btn.disabled=true; btn.textContent="Joining…";
  fetch(window.MYCRO_API+"/api/waitlist",{
    method:"POST", headers:{"Content-Type":"application/json"},
    body: JSON.stringify({ email: email, source: location.pathname, ref: document.referrer||"", first: mycroFirst() })
  }).then(function(r){ return r.ok ? r.json().catch(function(){return {ok:true};}) : {ok:false}; })
    .then(function(d){
      if(d && d.ok){
        mycroRememberEmail(email);
        if(window.track) try{ track('waitlist_signup', {src: location.pathname}); }catch(_){}
        f.style.display='none';
        msg.textContent="You're on the list 🍄 Check your inbox — we just sent you a quick welcome with all the free tools. (Peek in spam if it's not there in a minute.)";
      } else { throw new Error("bad"); }
    }).catch(function(){
      btn.disabled=false; btn.textContent=orig;
      msg.textContent="Couldn't reach the server just now — please try again in a moment.";
    });
  return false;
}

/* Founding Grower presale -> Stripe Checkout (live).
   We capture the email as a waitlist lead first (so an abandoned checkout still
   becomes a lead, tagged source=founding-intent), then hand off to Stripe with the
   email pre-filled. Stripe handles the actual payment; on success the buyer lands
   on /success.html. */
window.MYCRO_FOUNDING_LINK = window.MYCRO_FOUNDING_LINK || "https://buy.stripe.com/9B66oJ4Bp1iV5BBfVHe7m01";
function mycroFounding(e){
  e.preventDefault();
  var f=e.target, msg=document.getElementById('fnd-msg');
  var input=f.querySelector('input[type=email]');
  var btn=f.querySelector('button');
  var email=mycroCleanEmail(input.value);
  if(msg) msg.style.display='block';
  if(!MYCRO_EMAIL_RE.test(email)){
    if(msg) msg.textContent="Please enter a valid email address."; return false;
  }
  var orig=btn.textContent; btn.disabled=true; btn.textContent="Taking you to checkout…";
  if(window.track) try{ track('founding_click', {src: location.pathname}); }catch(_){}
  mycroRememberEmail(email);
  // The server opens a checkout that says Mycro. Any failure, or 7 seconds without an answer, uses the
  // plain payment link instead, so a slow server never blocks the sale.
  var left=false, leave=function(url, via){
    if(left) return; left=true;
    if(window.track) try{ track('founding_checkout', {via: via}); }catch(_){}
    location.href = url;
  };
  var viaLink=function(){ leave(window.MYCRO_FOUNDING_LINK + "?prefilled_email=" + encodeURIComponent(email), 'link'); };
  try{
    fetch(window.MYCRO_API+"/api/waitlist",{   // keepalive: the lead is saved even as the page leaves
      method:"POST", headers:{"Content-Type":"application/json"}, keepalive:true,
      body: JSON.stringify({ email: email, source: location.pathname, ref: document.referrer||"", note:"founding-intent", first: mycroFirst() })
    }).catch(function(){});
    fetch(window.MYCRO_API+"/api/founding/checkout",{
      method:"POST", headers:{"Content-Type":"text/plain"}, body: JSON.stringify({ email: email })
    }).then(function(r){
      if(r.status===409){
        left=true; btn.disabled=false; btn.textContent=orig;
        if(msg) msg.textContent="All the Founding Grower spots are taken. You have not been charged, and we will write to you when the monthly plans open.";
        return null;
      }
      return r.json();
    }).then(function(d){
      if(left) return;
      if(d && /^https:\/\/checkout\.stripe\.com\//.test(d.url||"")) leave(d.url, 'session'); else viaLink();
    }).catch(viaLink);
  }catch(_){ viaLink(); }
  setTimeout(viaLink, 7000);
  // Back from Stripe: the browser restores this page as it was, with the button still disabled.
  window.addEventListener('pageshow', function(ev){
    if(ev.persisted){ btn.disabled=false; btn.textContent=orig; }
  });
  return false;
}
