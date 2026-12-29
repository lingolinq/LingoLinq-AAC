import { modifier } from 'ember-modifier';

/**
 * Hands an element to a callback once it is in the page, and takes it back (`callback(null)`)
 * when the element goes away. For a component that needs to tell ANOTHER component "render
 * into this element" (see user-pill-nav.hbs and account-rail.js `pillNavSlot`).
 *
 * BOTH CALLS ARE DEFERRED to a microtask, which runs once the render that installed or removed
 * the element has finished. They usually set a value another component already read in that
 * render, and setting it inside the render is a backtracking error. A microtask rather than the
 * runloop's `schedule('afterRender')`: the app lints against `@ember/runloop` (ember/no-runloop),
 * and its suggested replacement, ember-lifeline, is not a dependency here.
 *
 * Usage: <ul {{register-element this.offerSlot}}> … </ul>
 */
export default modifier(function registerElement(element, positional) {
  var callback = positional[0];
  if (typeof callback !== 'function') { return; }
  Promise.resolve().then(function() { callback(element); });
  return function() {
    Promise.resolve().then(function() { callback(null, element); });
  };
});
