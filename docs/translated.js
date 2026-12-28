/* A log kept on a translated COPY of this site (I227). Loaded by the Grow Log and the Culture Library.

   Google Translate opened on a web address serves the page from another one,
   usemycro-com.translate.goog. The tools run there, but the browser keeps that address's
   storage apart from ours: records typed on the copy are not at usemycro.com, and a grower
   who comes back the normal way finds our sample farm where their log was.

   So on that address, and only there, the page says so and offers the way out:
   - nothing of their own yet: open the same page on usemycro.com;
   - records of their own: save them to a private link, then open that link on usemycro.com.
     Nothing is removed from the copy, and nothing is sent until the button is pressed.

   A browser that translates the page in place (Chrome's own "Translate this page") keeps the
   address and the storage, so it needs none of this. */
(function(root){
  function onCopy(host){ return /(^|\.)translate\.goog$/i.test(String(host||'')); }
  function send(name, props){ if(root.track) try{ root.track(name, props||{}); }catch(_){} }

  /* cfg: own() -> how many records are theirs, backup() -> Promise of the link id,
     linkUrl(id), page: this page's path on usemycro.com */
  function init(cfg){
    if(!onCopy(location.hostname)) return null;
    var main=document.querySelector('main'); if(!main) return null;
    var home='https://usemycro.com'+cfg.page, busy=false;
    var box=document.createElement('div');
    box.id='copyNote'; box.className='note no-print'; box.setAttribute('role','note');
    box.style.cssText='margin:0;border-left:3px solid var(--brand)';
    box.innerHTML='<p id="copyText" style="margin:0 0 8px"></p>'+
      '<button type="button" class="btn" id="copyGo" style="padding:8px 14px;font-size:.92rem"></button>'+
      '<p id="copyErr" role="status" style="margin:8px 0 0;display:none"></p>';
    // Under the menu, not in <main>: on a phone the introduction above <main> is a full screen,
    // and this has to be read before the first record is typed.
    var frame=document.createElement('div'); frame.className='wrap no-print'; frame.style.paddingTop='14px';
    frame.appendChild(box);
    var nav=document.querySelector('nav');
    if(nav && nav.parentNode) nav.parentNode.insertBefore(frame, nav.nextSibling); else main.insertBefore(frame, main.firstChild);
    var text=box.querySelector('#copyText'), go=box.querySelector('#copyGo'), err=box.querySelector('#copyErr'), shown='';
    function paint(){
      var own=cfg.own()>0, k=own?'move':'open';
      if(k===shown || busy) return; shown=k;
      text.textContent = own
        ? 'You are using a translated copy of this page. Your records are saved on this copy only, and you will not see them at usemycro.com. We can save them to a private link and open it there. Your browser can translate that page too.'
        : 'You are using a translated copy of this page. Anything you add here stays on this copy, and you will not see it at usemycro.com. Open the page there before you start. Your browser can translate it too.';
      go.textContent = own ? 'Move my log to usemycro.com' : 'Open this page on usemycro.com';
    }
    go.addEventListener('click', function(){
      if(busy) return;
      if(!(cfg.own()>0)){ send('translated_copy_open'); location.href=home; return; }
      busy=true; go.disabled=true; err.style.display='none';
      cfg.backup().then(function(id){
        if(!id) throw new Error('no id');
        send('translated_copy_move');
        location.href=cfg.linkUrl(id);
        busy=false; go.disabled=false;       // Back returns to this page as it was left
      }).catch(function(){
        busy=false; go.disabled=false;
        err.textContent='That did not work just now. Your records are still here. Please try again in a moment.';
        err.style.display='block';
      });
    });
    paint();
    return {paint:paint};
  }
  root.MycroTranslated={onCopy:onCopy, init:init};
})(window);
