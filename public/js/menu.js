// A small context menu: right-click anything on the floor or in the panels for what you can do
// with it. Keyboard: arrows move, Enter runs, Esc closes.
const $ = (s) => document.querySelector(s);

export function createMenu() {
  const el = document.createElement('div');
  el.id = 'ctx-menu';
  el.setAttribute('role', 'menu');
  el.hidden = true;
  document.body.appendChild(el);
  let items = [];

  function close() { el.hidden = true; items = []; }
  function open(list, x, y, title) {
    items = list.filter(Boolean);
    if (!items.length) return;
    el.innerHTML = `${title ? `<div class="cm-title">${title}</div>` : ''}${items.map((it, i) => it === '-' ? '<hr>' : `<button role="menuitem" data-i="${i}" ${it.disabled ? `disabled title="${it.disabled}"` : ''}><span>${it.icon || ''}</span>${it.label}${it.hint ? `<kbd>${it.hint}</kbd>` : ''}</button>`).join('')}`;
    el.hidden = false;
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 6))}px`;
    el.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 6))}px`;
    el.querySelector('button:not([disabled])')?.focus();
  }
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    const it = items[+b.dataset.i];
    close();
    it?.run?.();
  });
  el.addEventListener('keydown', (e) => {
    const bs = [...el.querySelectorAll('button:not([disabled])')];
    const i = bs.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); bs[(i + 1) % bs.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length]?.focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  });
  window.addEventListener('pointerdown', (e) => { if (!el.hidden && !el.contains(e.target)) close(); }, true);
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
  window.addEventListener('wheel', (e) => { if (!el.contains(e.target)) close(); }, { passive: true });
  return { open, close, get open_() { return !el.hidden; } };
}
