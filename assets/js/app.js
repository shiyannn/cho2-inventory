
(function () {
  const C = window.CHO2;
  const { $, toast, busy } = C;

  let cur = 'dashboard';
  let inApp = false;
  let wired = false;
  let recovering = false;

  /* ---- theme ---- */
  const root = document.documentElement;

  function applyTheme(theme, persist) {
    root.setAttribute('data-theme', theme);
    const btn = $('#theme-toggle');
    if (btn) {
      const dark = theme === 'dark';
      btn.textContent = dark ? 'Light' : 'Dark';
      btn.setAttribute('aria-pressed', String(dark));
      btn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
      btn.title = btn.getAttribute('aria-label');
    }
    if (persist) {
      try { localStorage.setItem('cho2_theme', theme); } catch (err) { /* ignore */ }
    }
  }

  function toggleTheme() {
    applyTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true);
  }

  /* ---- mobile navigation drawer ---- */
  function isMobileNav() {
    return !!(window.matchMedia && window.matchMedia('(max-width: 860px)').matches);
  }

  function openNav() {
    const dash = $('.dashboard');
    if (!dash) return;
    dash.classList.add('nav-open');
    const toggle = $('#nav-toggle');
    if (toggle) toggle.setAttribute('aria-expanded', 'true');
    const backdrop = $('#nav-backdrop');
    if (backdrop) backdrop.hidden = false;
    if (isMobileNav()) document.body.classList.add('nav-locked');
    setTimeout(() => {
      const first = document.querySelector('#nav [data-view]');
      if (first) first.focus();
    }, 0);
  }

  function closeNav(refocus) {
    const dash = $('.dashboard');
    if (!dash) return;
    dash.classList.remove('nav-open');
    const toggle = $('#nav-toggle');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
    const backdrop = $('#nav-backdrop');
    if (backdrop) backdrop.hidden = true;
    document.body.classList.remove('nav-locked');
    if (refocus) {
      const t = $('#nav-toggle');
      if (t) t.focus();
    }
  }

  function toggleNav() {
    const dash = $('.dashboard');
    if (!dash) return;
    if (dash.classList.contains('nav-open')) closeNav(true);
    else openNav();
  }

  /* ---- navigation / rendering ---- */
  async function go(view) {
    if (view !== cur) {
      C.q = '';
      C.editingId = null;
      if (C.page[view] !== undefined) C.page[view] = 1;
      const search = $('#global-search');
      if (search) search.value = '';
    }
    cur = view;

    $('#title').textContent = C.PAGES[view][0];
    $('#subtitle').textContent = C.PAGES[view][1];

    document.querySelectorAll('#nav [data-view]').forEach((btn) => {
      const active = btn.dataset.view === view;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    if (!C.store.isLoaded()) $('#view').innerHTML = C.skeleton();

    try {
      await C.store.ready();
      if (cur !== view) return;
      updateAlertBadge();
      $('#view').innerHTML = C.views[view]();
    } catch (err) {
      if (cur !== view) return;
      $('#view').innerHTML = C.errorState(err.message || String(err));
    }
  }

  function updateAlertBadge() {
    const badge = $('#nav-alert');
    if (!badge) return;
    const S = C.store.get();
    const count = S.items.filter((i) => C.isLow(i) || C.isExpired(i) || C.isSoon(i)).length;
    badge.textContent = count;
    badge.hidden = !count;
  }

  function retry() {
    C.store.invalidate();
    go(cur);
  }

  function sortBy(key) {
    C.toggleSort(key);
    if (C.page[cur] !== undefined) C.page[cur] = 1;
    go(cur);
  }

  function setExpiryFilter(key) {
    C.expiryFilter = key;
    go(cur);
  }

  function setPage(view, page) {
    if (C.page[view] !== undefined) C.page[view] = Math.max(1, parseInt(page, 10) || 1);
    go(cur);
  }

  /* ---- realtime ---- */
  let rtTimer = null;
  function scheduleRefresh() {
    clearTimeout(rtTimer);
    rtTimer = setTimeout(async () => {
      try { await C.store.reload(); } catch (err) { return; }
      updateAlertBadge();
      const ae = document.activeElement;
      const typing = ae && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName);
      if (!typing && !C.editingId) go(cur);
    }, 350);
  }

  /* ---- item form ---- */
  async function saveItem(event, type) {
    event.preventDefault();
    const form = event.target;
    const data = Object.fromEntries(new FormData(form));
    const result = await busy(form, () => C.store.saveItem(data, type));
    if (result.error) return toast(result.error);
    C.editingId = null;
    toast('Item saved.');
    await go(cur);
  }

  async function editItem(id) {
    const item = C.store.get().items.find((i) => i.id === id);
    if (!item) return;
    C.editingId = id;
    await go(cur);
    scrollTo(0, 0);
  }

  function cancelEdit() {
    C.editingId = null;
    go(cur);
  }

  async function delItem(id, btn) {
    const item = C.store.get().items.find((i) => i.id === id);
    if (!item) return;
    if (!C.sure(id, `Delete ${item.name}?`)) return;
    const result = await busy(btn, () => C.store.deleteItem(id));
    if (result.error) return toast(result.error);
    toast('Item deleted.');
    await go(cur);
  }

  /* ---- stock movement ---- */
  function syncItemId(name) {
    const el = $('#item-id');
    if (!el) return;
    const typed = String(name || '').trim().toLowerCase();
    const match = typed
      ? C.store.get().items.find((i) => i.name.trim().toLowerCase() === typed)
      : null;
    el.value = match ? match.id : '';
  }

  async function moveStock(event, dir) {
    event.preventDefault();
    const form = event.target;
    const data = Object.fromEntries(new FormData(form));
    const result = await busy(form, () => C.store.moveStock(data, dir));
    if (result.error) return toast(result.error);
    const typed = String(data.item || '').trim().toLowerCase();
    const item = C.store.get().items.find((i) => i.name.trim().toLowerCase() === typed);
    if (dir === 'out' && item && C.isLow(item)) {
      toast(`${item.name} is now low on stock — ${item.qty} ${item.unit} left.`);
    } else {
      toast(dir === 'in' ? 'Stock in recorded.' : 'Stock out recorded.');
    }
    await go(cur);
  }

  async function undo(id, btn) {
    const result = await busy(btn, () => C.store.undoLog(id));
    if (result.error) return toast(result.error);
    if (result.ok) {
      toast('Movement undone.');
      await go(cur);
    }
  }

  async function openStockCard(id) {
    try {
      await C.store.ready();
      const data = await C.store.fetchItemHistory(id);
      if (data.error) return toast(data.error);
      C.cardData = data;
      C.page.stockcard = 1;
      await go('stockcard');
      scrollTo(0, 0);
    } catch (err) {
      toast(err.message || String(err));
    }
  }

  async function submitCount(event) {
    event.preventDefault();
    const form = event.target;

    const outcome = await busy(form, async () => {
      const items = C.store.get().items;
      let changed = 0;
      let firstError = '';

      for (const i of items) {
        const input = form.querySelector(`#count-${i.id}`);
        if (!input) continue;
        const counted = parseInt(input.value, 10);
        if (isNaN(counted) || counted === i.qty) continue;
        const noteInput = form.querySelector(`#note-${i.id}`);
        const res = await C.store.reconcile(i.id, counted, noteInput ? noteInput.value : '', true);
        if (res.error) { firstError = firstError || res.error; continue; }
        changed++;
      }

      return { changed, firstError };
    });

    if (outcome.firstError) {
      if (outcome.changed) {
        await C.store.reload();
        await go('count');
      }
      return toast(outcome.firstError);
    }
    if (!outcome.changed) return toast('No changes to save.');
    await C.store.reload();
    toast(`Adjusted ${outcome.changed} item${outcome.changed === 1 ? '' : 's'}.`);
    await go('count');
  }

  /* ---- suppliers ---- */
  async function saveSup(event) {
    event.preventDefault();
    const form = event.target;
    const data = Object.fromEntries(new FormData(form));
    const result = await busy(form, () => C.store.saveSupplier(data));
    if (result.error) return toast(result.error);
    toast('Supplier saved.');
    await go(cur);
  }

  function editSup(id) {
    const supplier = C.store.get().suppliers.find((s) => s.id === id);
    const form = $('#supf');
    if (!supplier || !form) return;
    const fields = form.elements;
    fields.id.value = supplier.id;
    fields.name.value = supplier.name;
    fields.contact.value = supplier.contact || '';
    fields.phone.value = supplier.phone || '';
    scrollTo(0, 0);
  }

  async function delSup(id, btn) {
    const supplier = C.store.get().suppliers.find((s) => s.id === id);
    if (!supplier) return;
    if (!C.sure(id, `Delete ${supplier.name}?`)) return;
    const result = await busy(btn, () => C.store.deleteSupplier(id));
    if (result.error) return toast(result.error);
    toast('Supplier deleted.');
    await go(cur);
  }

  /* ---- profile / password ---- */
  async function saveProfile(event) {
    event.preventDefault();
    const form = event.target;
    const { fullName } = Object.fromEntries(new FormData(form));
    const result = await busy(form, () => C.auth.updateProfile(fullName));
    if (result.error) return toast(result.error);
    const name = $('#user-name');
    if (name) name.textContent = C.auth.name();
    toast('Profile updated.');
  }

  async function changePassword(event) {
    event.preventDefault();
    const form = event.target;
    const { password, confirm } = Object.fromEntries(new FormData(form));
    if (password !== confirm) return toast('Passwords do not match.');
    const result = await busy(form, () => C.auth.updatePassword(password));
    if (result.error) return toast(result.error);
    form.reset();
    toast('Password updated.');
  }

  /* ---- sample data ---- */
  async function sample(btn) {
    const result = await busy(btn, () => C.store.loadSample());
    if (result.error) return toast(result.error);
    toast('Sample data loaded.');
    await go(cur);
  }

  /* ---- CSV export / import ---- */
  function exportCSV(what) {
    const S = C.store.get();
    const rows = what === 'inventory'
      ? [
        ['Type', 'Name', 'Category', 'Qty', 'Unit', 'Pack Unit', 'Units Per Pack', 'Reorder', 'Expiry', 'Supplier'],
        ...S.items.map((i) => [i.type, i.name, i.category, i.qty, i.unit, i.packUnit, i.unitsPerPack, i.reorder, i.expiry, C.store.supplierName(i.supplier)])
      ]
      : [['When', 'Action', 'Details', 'By'], ...S.log.map((l) => [l.t, l.action, l.detail, l.actor || ''])];

    const csv = rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    link.download = `cho2_${what}_${C.today()}.csv`;
    link.click();
  }

  function parseCSV(text) {
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; }
          else quoted = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        quoted = true;
      } else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\n') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else if (ch !== '\r') {
        cell += ch;
      }
    }
    if (cell !== '' || row.length) {
      row.push(cell);
      rows.push(row);
    }
    return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
  }

  function normDate(value) {
    const raw = String(value || '').trim();
    if (!raw) return null;
    const d = new Date(raw);
    return isNaN(d) ? null : d.toISOString().slice(0, 10);
  }

  async function importCSV(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    event.target.value = '';

    try {
      const rows = parseCSV(await file.text());
      if (rows.length < 2) return toast('CSV has no data rows.');

      const headers = rows[0].map((h) => h.trim().toLowerCase());
      const records = rows.slice(1).map((cols) => {
        const rec = {};
        headers.forEach((h, i) => { rec[h] = cols[i] !== undefined ? String(cols[i]).trim() : ''; });
        rec.packUnit = rec['pack unit'] ?? rec.packunit ?? '';
        rec.unitsPerPack = rec['units per pack'] ?? rec.unitsperpack ?? '';
        if (rec.expiry) rec.expiry = normDate(rec.expiry);
        return rec;
      }).filter((r) => r.name);

      if (!records.length) return toast('No rows with a Name were found.');

      const result = await busy(event.target, () => C.store.importItems(records));
      if (result.error) return toast(result.error);
      toast(`Imported ${result.added} new and updated ${result.updated}.`);
      await go(cur);
    } catch (err) {
      toast(err.message || String(err));
    }
  }

  async function migrateLocal(btn) {
    const raw = localStorage.getItem(C.KEY);
    if (!raw) return toast('No offline data found in this browser.');

    let old;
    try { old = JSON.parse(raw); } catch (err) { return toast('Saved offline data could not be read.'); }

    const supplierById = new Map((old.suppliers || []).map((s) => [s.id, s.name]));
    const records = (old.items || []).map((i) => ({
      type: i.type,
      name: i.name,
      category: i.category || '',
      qty: i.qty,
      unit: i.unit || 'pcs',
      reorder: i.reorder,
      expiry: i.expiry || '',
      supplier: supplierById.get(i.supplier) || ''
    }));

    if (!records.length) return toast('No items to import.');

    const result = await busy(btn, () => C.store.importItems(records));
    if (result.error) return toast(result.error);
    toast(`Imported ${result.added} new and updated ${result.updated} from this browser.`);
    await go(cur);
  }

  /* ---- auth / login ---- */
  function showLogin(message) {
    closeNav(false);
    inApp = false;
    recovering = false;
    const dashboard = document.querySelector('.dashboard');
    if (dashboard) dashboard.hidden = true;

    const reset = $('#reset');
    if (reset) reset.hidden = true;

    const login = $('#login');
    if (login) login.hidden = false;

    const error = $('#login-error');
    if (error) error.textContent = message || '';

    const email = $('#login-form [name="email"]');
    if (email) setTimeout(() => email.focus(), 0);
  }

  function showReset() {
    closeNav(false);
    recovering = true;
    inApp = false;
    const dashboard = document.querySelector('.dashboard');
    if (dashboard) dashboard.hidden = true;

    const login = $('#login');
    if (login) login.hidden = true;

    const reset = $('#reset');
    if (reset) reset.hidden = false;

    const error = $('#reset-error');
    if (error) error.textContent = '';

    const password = $('#reset-form [name="password"]');
    if (password) setTimeout(() => password.focus(), 0);
  }

  function hideReset() {
    recovering = false;
    const reset = $('#reset');
    if (reset) reset.hidden = true;
  }

  async function onForgot() {
    const input = $('#login-form [name="email"]');
    const email = input ? input.value.trim() : '';
    const error = $('#login-error');
    if (!email) {
      if (error) error.textContent = 'Enter your email address first.';
      if (input) input.focus();
      return;
    }
    if (error) error.textContent = '';
    const button = $('#forgot');
    if (button) button.disabled = true;
    const result = await C.auth.resetPassword(email);
    if (button) button.disabled = false;
    if (result.error) {
      if (error) error.textContent = result.error;
      return;
    }
    if (error) error.textContent = 'Check your email for the reset link.';
    toast('Password reset link sent.');
  }

  async function onResetSubmit(event) {
    event.preventDefault();
    const form = event.target;
    const error = $('#reset-error');
    if (error) error.textContent = '';
    const { password, confirm } = Object.fromEntries(new FormData(form));
    if (password !== confirm) {
      if (error) error.textContent = 'Passwords do not match.';
      return;
    }
    const result = await busy(form, () => C.auth.updatePassword(password));
    if (result.error) {
      if (error) error.textContent = result.error;
      return;
    }
    form.reset();
    if (history.replaceState) history.replaceState(null, '', location.pathname);
    hideReset();
    toast('Password updated.');
    if (C.auth.user) enterApp();
    else showLogin();
  }

  function enterApp() {
    const login = $('#login');
    if (login) login.hidden = true;

    const dashboard = document.querySelector('.dashboard');
    if (dashboard) dashboard.hidden = false;

    const chip = $('#user-chip');
    const name = $('#user-name');
    if (chip && name) {
      name.textContent = C.auth.name();
      chip.hidden = false;
    }

    C.store.subscribe(scheduleRefresh);

    if (!inApp) {
      inApp = true;
      go('dashboard');
    }
  }

  async function onLoginSubmit(event) {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('button');
    const error = $('#login-error');
    if (error) error.textContent = '';
    if (button) button.disabled = true;

    const { email, password } = Object.fromEntries(new FormData(form));
    const result = await C.auth.signIn(email, password);

    if (button) button.disabled = false;
    if (result.error) {
      if (error) error.textContent = result.error;
      return;
    }
    enterApp();
  }

  async function signOut() {
    C.store.unsubscribe();
    await C.auth.signOut();
    showLogin();
  }

  /* ---- events (wired once) ---- */
  function wire() {
    if (wired) return;
    wired = true;

    $('#nav').addEventListener('click', (event) => {
      const btn = event.target.closest('[data-view]');
      if (!btn) return;
      go(btn.dataset.view);
      if (isMobileNav()) closeNav(false);
    });

    const search = $('#global-search');
    if (search) {
      search.addEventListener('input', () => {
        C.q = search.value;
        go(cur);
      });
    }

    const loginForm = $('#login-form');
    if (loginForm) loginForm.addEventListener('submit', onLoginSubmit);

    const forgot = $('#forgot');
    if (forgot) forgot.addEventListener('click', onForgot);

    const themeBtn = $('#theme-toggle');
    if (themeBtn) themeBtn.addEventListener('click', toggleTheme);
    applyTheme(root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light', false);

    const navToggle = $('#nav-toggle');
    if (navToggle) navToggle.addEventListener('click', toggleNav);
    const navClose = $('#nav-close');
    if (navClose) navClose.addEventListener('click', () => closeNav(true));
    const navBackdrop = $('#nav-backdrop');
    if (navBackdrop) navBackdrop.addEventListener('click', () => closeNav(true));
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      const dash = $('.dashboard');
      if (dash && dash.classList.contains('nav-open')) closeNav(true);
    });
    window.addEventListener('resize', () => { if (!isMobileNav()) closeNav(false); });

    const resetForm = $('#reset-form');
    if (resetForm) resetForm.addEventListener('submit', onResetSubmit);

    const signout = $('#signout');
    if (signout) signout.addEventListener('click', signOut);

    const dateChip = $('#today-chip');
    if (dateChip) {
      dateChip.textContent = new Date().toLocaleDateString(undefined, {
        weekday: 'short', month: 'short', day: 'numeric', year: 'numeric'
      });
    }
  }

  /* inline handlers resolve against window */
  Object.assign(window, {
    go, retry, sortBy, setExpiryFilter, setPage,
    saveItem, editItem, cancelEdit, delItem, syncItemId, moveStock, undo,
    openStockCard, submitCount,
    saveSup, editSup, delSup, sample,
    saveProfile, changePassword,
    exportCSV, importCSV, migrateLocal
  });

  C.onAuthChange = (signedIn, event) => {
    if (C.store && C.store.reset) C.store.reset();
    if (event === 'PASSWORD_RECOVERY') {
      showReset();
      return;
    }
    if (!signedIn) {
      showLogin();
      return;
    }
    if (recovering) return;
    enterApp();
  };

  (async function boot() {
    wire();
    const result = await C.auth.init();
    if (result && result.error) return showLogin(result.error);
    const hash = location.hash.slice(1);
    const recovery = /(?:^|&)type=recovery(?:&|$)/.test(hash);
    if (recovery) return showReset();
    if (C.auth.user) enterApp();
    else showLogin();
  })();
})();
