import { icon } from '../src/icons.js';
document.querySelectorAll('[data-i]').forEach((el) => (el.outerHTML = icon(el.dataset.i)));
try {
  await import('./review.js');
  document.querySelector('#boot').hidden = true;
  document.querySelector('#start').hidden = false;
  document.querySelector('#open').disabled = false;
} catch (error) {
  document.querySelector('#boot').textContent =
    'Comment tools could not load. Refresh the page in an up-to-date desktop browser. ' +
    error.message;
}
