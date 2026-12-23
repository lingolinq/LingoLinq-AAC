/* Stops a click on an <a href="#"> from following "#". {{action}} did this for every link until #625 (2026-07-17)
   replaced it with ctrlAction helpers, some of which do not. Following "#" fires a popstate (or a hashchange in the
   installed app), and Ember's router answers it with handleURL, which can cancel the page change the click started.
   Only a click on the link itself is touched: other events (a key press, a select) and other elements keep their
   default. */
export function stopHashLinkNavigation(evt) {
  if(!evt || evt.type !== 'click' || typeof evt.preventDefault !== 'function') { return; }
  var link = evt.currentTarget;
  if(link && link.tagName === 'A' && link.getAttribute('href') === '#') {
    evt.preventDefault();
  }
}
