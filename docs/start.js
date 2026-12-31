/* The way into the tool, on the first screen (I230).

   In December 2026 the three warmest visitors we had (one of them had just pressed the $99
   button) each loaded the Grow Log five or six times within minutes, always from our own site:
   they kept pressing "Grow Log" while they were already in it. None of them added a batch.
   Measured: the add form sat 3163px down on a laptop and 4699px on a phone, below the
   introduction, three "New" notes, ten buttons and four panels of example numbers, and nothing
   on the first screen led to it. The Culture Library had the same shape.

   (a) A bar right under the title leads to the form and to the list, on both tools.
   (b) Pressing the tab of the tool you are already in goes to the form, for somebody with
       nothing logged yet. Somebody with their own work keeps the reload: it re-reads the link.
   (c) Once a device holds the grower's own work, the introduction is folded away on the NEXT
       load (never mid-visit: the page would jump under their thumb). One button brings it back.
   The bar is plain HTML in the page, so it is there before this file runs. */
(function(){
  var OWN_KEY = 'mycro_growlog_own';     // "this device holds own work", for the first paint only
  function send(props){ if (window.track) try{ track('start_bar', props); }catch(_){} }
  window.MycroStart = {
    init: function(cfg){
      var bar = document.getElementById('startBar');
      if (!bar) return null;
      var own = 0;
      function go(el, focusEl){
        if (!el) return;
        if (window.mycroScanFocus) mycroScanFocus(function(){ return el; });
        else el.scrollIntoView();
        if (focusEl) try{ focusEl.focus({ preventScroll: true }); }catch(_){}
      }
      function act(to){
        if (to === 'add') go(cfg.form(), cfg.field());
        else if (to === 'list') go(cfg.list());
        else if (to === 'round') cfg.round();
        else if (to === 'about') document.documentElement.classList.remove('has-own');
        send({ to: to, own: own ? 1 : 0, page: cfg.page });
      }
      bar.addEventListener('click', function(e){
        var b = e.target.closest && e.target.closest('[data-start]');   // closest: a translated page wraps button text in <font> (I227)
        if (b) act(b.getAttribute('data-start'));
      });
      var tab = document.querySelector('.toolswitch a[aria-current="page"]');
      if (tab) tab.addEventListener('click', function(e){
        if (own || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
        e.preventDefault();
        go(cfg.form());
        send({ to: 'tab', own: 0, page: cfg.page });
      });
      return {
        paint: function(){
          own = cfg.own();
          try{
            if (own) localStorage.setItem(OWN_KEY, '1'); else localStorage.removeItem(OWN_KEY);
          }catch(_){}
          bar.classList.toggle('own', !!own);
          var r = bar.querySelector('[data-start="round"]');
          if (r) r.style.display = own && cfg.canRound && cfg.canRound() ? '' : 'none';
        }
      };
    }
  };
})();
