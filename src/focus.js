// Describe a control so that its replacement can be found after a redraw.
export function remember(root, el) {
  const query =
    el.localName +
    [...el.attributes]
      .filter(({ name }) => name === 'id' || name.startsWith('data-'))
      .map(({ name, value }) => `[${name}="${CSS.escape(value)}"]`)
      .join('');
  const index = [...root.querySelectorAll(query)].indexOf(el);
  return () => [...root.querySelectorAll(query)][index];
}
// Panels are rebuilt from project state. Put keyboard focus, and any value the
// user is still typing, back on the matching control afterward.
export function keepFocus(root, rebuild) {
  const el = document.activeElement;
  if (!el || el === root || !root.contains(el)) return rebuild();
  const find = remember(root, el);
  const typing = el.matches('textarea,input:not([type=checkbox])') && el.value !== el.defaultValue;
  const range = typing && el.selectionStart !== null ? [el.selectionStart, el.selectionEnd] : null;
  rebuild();
  if (el.isConnected) return;
  const next = find();
  if (!next || next.disabled) return;
  if (typing) next.value = el.value;
  next.focus({ preventScroll: true });
  if (range) next.setSelectionRange(...range);
}
