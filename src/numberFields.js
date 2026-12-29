import { METERS_PER_FOOT } from './geo.js';

const number = (n) => n.toLocaleString('en-US', { maximumSignificantDigits: 12 });

// The field displays rounded feet. Retain the actual distance if that value
// hasn't changed, including exactly 10 km converted to feet.
export function searchState({ searchMeters, units }, value) {
  const ft = units === 'imperial';
  const factor = ft ? METERS_PER_FOOT : 1;
  const unit = ft ? 'ft' : 'm';
  const applied = +(searchMeters / factor).toFixed(2) || searchMeters / factor;
  const pending = value !== applied;
  const meters = pending ? value * factor : searchMeters;
  const valid = Number.isFinite(meters) && meters >= 0 && meters <= 10000;
  const scope = searchMeters ? `overlaps and features within ${number(applied)} ${unit}` : 'overlaps only';
  const error = valid ? '' : `Enter a distance from 0 to ${ft ? '32,808.39 ft' : '10,000 m'}.`;
  return { applied, pending, meters, scope, error, unit };
}

export function searchControls(project) {
  const { applied, unit } = searchState(project);
  return `<div class="line searchDistance">
    <label>Nearby search (${unit})<input id="searchDistance" type="number" min="0" step="any" required
      data-unit="${unit}" aria-describedby="searchHelp searchStatus" value="${applied}"></label>
    <button data-act="distance" class="outline" disabled>Apply</button>
    <span id="searchHelp">Use 0 for overlaps only. This is a search aid, not a regulatory buffer.</span>
  </div>
  <div class="searchFeedback"><span role="status" id="searchStatus"></span>
    <button data-act="resetDistance" hidden>Reset</button>
  </div>`;
}

export function updateSearch(root, project) {
  const input = root.querySelector('#searchDistance');
  const state = searchState(project, input.valueAsNumber);
  const { pending, error, scope, unit, applied } = state;
  input.setAttribute('aria-invalid', String(!!error));
  const apply = root.querySelector('[data-act=distance]');
  apply.disabled = !pending || !!error;
  apply.className = apply.disabled ? 'outline' : 'primary';
  const reset = root.querySelector('[data-act=resetDistance]');
  reset.hidden = !pending;
  reset.textContent = `Reset to ${number(applied)} ${unit}`;
  const feedback = pending ? error || 'Apply or reset before exporting CSV.' : '';
  root.querySelector('#searchStatus').textContent = `Current search includes ${scope}. ${feedback}`.trim();
  root.querySelector('.searchFeedback').classList.toggle('pending', pending);
  root.querySelector('[data-act=screenCSV]').disabled = pending || !project.layers.length;
  const add = root.querySelector('[data-add-layer]');
  if (add) add.className = pending ? 'outline' : 'primary';
  return state;
}

export function validateBoundary(input) {
  const key = input.dataset.setting;
  const message = document.getElementById(key + 'Error');
  const valid = input.value !== '' && input.validity.valid;
  input.setAttribute('aria-invalid', String(!valid));
  const unit = input.dataset.unit;
  if (key === 'hollowMin') {
    message.textContent = valid ? '' : `Enter a size above 0 ${unit}. The map still uses ${input.defaultValue} ${unit}.`;
    return valid;
  }
  const range = key === 'vertices'
    ? `Enter a whole number from 3 to ${number(+input.max)} for Max vertices.`
    : `Enter a buffer from 0 to ${number(+input.max)} ${unit}.`;
  const applied = key === 'vertices' ? `a limit of ${input.defaultValue}` : `${input.defaultValue} ${unit}`;
  message.textContent = valid ? '' : `${range} The map still uses ${applied}.`;
  return valid;
}
