/* Mycro offline worker (I139). Lets the Grow Log and the Culture Library open with no
   signal, which is where a grow room usually is, and where a scanned block label is read.

   NETWORK FIRST, ALWAYS. When the network answers, the page gets exactly what it would
   have got with no worker at all, and the copy kept here is refreshed. The cache is only
   ever read when the network FAILS. A cache-first worker would serve an old page after
   every deploy, and these pages carry versioned scripts (account.js?v=N) whose whole point
   is that a stale copy never runs. Nothing here may change what an online visitor sees.

   Same-origin GETs only. The API, the analytics beacon and Google sign-in are other
   origins and are never touched: a backup push that fails must fail loudly to the page
   (it marks the device unsynced, I132), never be answered from a cache.

   Pages are kept under their path WITHOUT the query string, so every scanned label
   (grow-log.html?log=..&b=..) does not add its own copy, and an offline scan still opens
   the log. The page's own restore code then fails its fetch quietly and keeps the device's
   copy, which is the right answer with no signal.

   WEAK SIGNAL (I225). "Fails" used to mean the browser gave up, which on one bar takes a
   minute or more: a phone holding a full copy showed a blank page the whole time. So for
   the two tool pages only, a network that has not answered in WAIT_MS loses to the copy.
   A page opened that way gets its scripts from the same copy (weak, below), because the
   page and its scripts must be from the same visit. When the late answer does arrive the
   whole copy is renewed together, so a phone that is always slow still moves on. */
var CACHE = 'mycro-offline-v1';
var SHELL = ['/grow-log.html', '/culture-library.html'];
var WAIT_MS = 4000;
var weak = {};   // ids of open pages that were served from the copy because the network was slow

function pageKey(url){ var u = new URL(url); return u.origin + u.pathname; }

/* One copy per script: when account.js?v=15 arrives, v=14 goes. */
function prune(c, urls){
  var now = {}; urls.forEach(function(u){ now[new URL(u).pathname] = u; });
  return c.keys().then(function(ks){ return Promise.all(ks.map(function(k){
    var u = now[new URL(k.url).pathname]; if(u && u !== k.url) return c.delete(k);
  })); });
}

/* Fetch one tool page and every same-origin script and stylesheet it loads, read off the
   page itself, so the list can never fall behind a version bump. All or nothing: rejects,
   and stores nothing, if any of it could not be read. A file that is really gone (404) is
   skipped, or one dead tag would keep every phone without a copy. */
function keepPage(p){
  return fetch(p, {cache:'no-cache'}).then(function(r){
    if(!r.ok) throw new Error(p + ' ' + r.status);
    return r.clone().text().then(function(html){
      var urls = [], re = /<(?:script[^>]+src|link[^>]+href)="([^"]+)"/g, m;
      while((m = re.exec(html))){
        var u = new URL(m[1], self.location.origin + p);
        if(u.origin === self.location.origin && /\.(js|css)$/.test(u.pathname)) urls.push(u.href);
      }
      return Promise.all(urls.map(function(u){
        return fetch(u).then(function(x){
          if(x.status === 404) return null;
          if(!x.ok) throw new Error(u + ' ' + x.status);
          return x.blob().then(function(b){ return [u, new Response(b, {status:200, headers:x.headers})]; });
        });
      })).then(function(files){
        return caches.open(CACHE).then(function(c){
          return Promise.all([c.put(self.location.origin + p, r)].concat(files.filter(Boolean).map(function(f){ return c.put(f[0], f[1]); }))).then(function(){ return prune(c, urls); });
        });
      });
    });
  });
}

/* Install. This used to swallow a failed fetch, so a first visit on a bad connection
   installed an EMPTY copy for good: the browser only installs a worker once. Now it tries
   three times and then fails the install, and the browser tries again on the next visit. */
function install(tries){
  return Promise.all(SHELL.map(keepPage)).catch(function(err){
    if(tries <= 1) throw err;
    return new Promise(function(ok){ setTimeout(ok, 1500); }).then(function(){ return install(tries - 1); });
  });
}
self.addEventListener('install', function(e){
  e.waitUntil(install(3).then(function(){ return self.skipWaiting(); }));
});

self.addEventListener('activate', function(e){
  e.waitUntil(caches.keys().then(function(ks){
    return Promise.all(ks.filter(function(k){ return k.indexOf('mycro-offline-') === 0 && k !== CACHE; })
      .map(function(k){ return caches.delete(k); }));
  }).then(function(){ return self.clients.claim(); }));
});

self.addEventListener('fetch', function(e){
  var req = e.request;
  if(req.method !== 'GET') return;
  var url = new URL(req.url);
  if(url.origin !== self.location.origin) return;
  var nav = req.mode === 'navigate';
  var key = nav ? pageKey(req.url) : req.url;
  /* A page opened from the copy: its scripts come from the copy too, without waiting. */
  if(!nav && e.clientId && weak[e.clientId]){
    e.respondWith(caches.match(req).then(function(hit){ return hit || caches.match(req, {ignoreSearch:true}); }).then(function(hit){ return hit || fetch(req); }));
    return;
  }
  var late = false;
  var net = fetch(req).then(function(res){
    if(late){ e.waitUntil(keepPage(url.pathname).catch(function(){})); return res; }
    if(res.ok && res.type === 'basic'){
      var copy = res.clone();
      caches.open(CACHE).then(function(c){
        c.put(key, copy);
        if(!nav && url.search) prune(c, [req.url]);
      });
    }
    return res;
  }).catch(function(err){
    return caches.match(key).then(function(hit){
      if(hit) return hit;
      if(!nav) return caches.match(req, {ignoreSearch:true}).then(function(h){ if(h) return h; throw err; });
      throw err;
    });
  });
  if(!nav || SHELL.indexOf(url.pathname) < 0){ e.respondWith(net); return; }
  e.waitUntil(net.catch(function(){}));       // stay alive for the late answer
  e.respondWith(Promise.race([net, new Promise(function(ok){ setTimeout(ok, WAIT_MS); })]).then(function(res){
    if(res) return res;
    return caches.match(key).then(function(hit){
      if(!hit) return net;                    // nothing kept: waiting is all there is
      late = true;
      if(e.resultingClientId) weak[e.resultingClientId] = 1;
      return hit;
    });
  }));
});
