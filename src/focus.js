// Panels are rebuilt from project state. Put keyboard focus, and any value the
// user is still typing, back on the matching control afterward.
export function keepFocus(root, rebuild) {
  const el = document.activeElement;
  if (!el || el === root || !root.contains(el)) return rebuild();
  const query =
    el.localName +
    [...el.attributes]
      .filter(({ name }) => name === 'id' || name.startsWith('data-'))
      .map(({ name, value }) => `[${name}="${CSS.escape(value)}"]`)
      .join('');
  const index = [...root.querySelectorAll(query)].indexOf(el);
  const typing = el.matches('textarea,input:not([type=checkbox])') && el.value !== el.defaultValue;
  const range = typing && el.selectionStart !== null ? [el.selectionStart, el.selectionEnd] : null;
  rebuild();
  if (el.isConnected) return;
  const next = [...root.querySelectorAll(query)][index];
  if (!next || next.disabled) return;
  if (typing) next.value = el.value;
  next.focus({ preventScroll: true });
  if (range) next.setSelectionRange(...range);
}
