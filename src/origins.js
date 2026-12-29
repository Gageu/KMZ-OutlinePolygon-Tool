import { originOf } from './catalog.js';

// Who publishes a download, what it holds and which server sends it.
export function originHtml(key, esc) {
  const { publisher, about, host, cloud, url, portal } = originOf(key);
  const link = (href, text) => `<a target="_blank" rel="noreferrer" href="${esc(href)}">${text} ↗</a>`;
  return `<div class="origin"><p><b>${esc(publisher)}</b></p><p>${esc(about)}</p>
    <p>Sent from <span class="host">${esc(host)}</span>${cloud ? ', which is Esri’s ArcGIS Online' : ''}.</p>
    <p class="links">${link(url, 'Service details')}${portal ? link(portal[1], 'Provider’s map') : ''}</p></div>`;
}
