/* =========================================================
   utils.js — DOM, formatting and feedback helpers
   ========================================================= */
(function () {
  const C = window.CHO2;

  C.$ = (selector) => document.querySelector(selector);

  C.esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));

  C.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

  C.today = () => new Date().toISOString().slice(0, 10);

  C.days = (date) => date ? Math.ceil((new Date(date) - new Date(C.today())) / 864e5) : null;

  C.isLow = (item) => item.qty <= item.reorder;
  C.isExpired = (item) => item.expiry && C.days(item.expiry) < 0;
  C.isSoon = (item) => item.expiry && C.days(item.expiry) >= 0 && C.days(item.expiry) <= C.SOON;

  /* transient toast, announced to screen readers */
  C.toast = (text) => {
    let node = C.$('#toast');
    if (!node) {
      node = document.createElement('div');
      node.id = 'toast';
      node.setAttribute('role', 'status');
      node.setAttribute('aria-live', 'polite');
      document.body.appendChild(node);
    }
    node.textContent = text;
    node.style.display = 'block';
    clearTimeout(node._timer);
    node._timer = setTimeout(() => { node.style.display = 'none'; }, 3500);
  };

  /* disable a form's submit button (or a button) while an action runs */
  C.busy = async (el, fn) => {
    const target = el && el.tagName === 'FORM'
      ? el.querySelector('button[type="submit"], button:not([type])')
      : el;
    const was = target ? target.disabled : false;
    if (target) target.disabled = true;
    try {
      return await fn();
    } finally {
      if (target) target.disabled = was;
    }
  };

  /* two-step confirm: call again within 4s to proceed */
  let armed = '';
  C.sure = (key, prompt) => {
    if (armed === key) { armed = ''; return true; }
    armed = key;
    C.toast(prompt + ' Click again to confirm.');
    setTimeout(() => { armed = ''; }, 4000);
    return false;
  };

  /* ---- sorting ---- */
  C.toggleSort = (key) => {
    if (C.sort.key === key) C.sort.dir *= -1;
    else { C.sort.key = key; C.sort.dir = 1; }
  };

  C.arrow = (key) => C.sort.key === key ? (C.sort.dir > 0 ? ' \u25B2' : ' \u25BC') : '';

  /* clickable table header contents; `key` is the getter name in C.sortList */
  C.th = (label, key) => `<button type="button" class="th-sort" `
    + `onclick="sortBy('${key}')">${label}${C.arrow(key)}</button>`;

  C.sortList = (list, getters) => {
    const g = getters[C.sort.key];
    if (!g) return list;
    return [...list].sort((a, b) => {
      const x = g(a);
      const y = g(b);
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * C.sort.dir;
      return String(x ?? '').localeCompare(String(y ?? ''), undefined, { numeric: true }) * C.sort.dir;
    });
  };

  C.matches = (item) => (String(item.name || '') + String(item.category || ''))
    .toLowerCase().includes(C.q.toLowerCase());
})();
