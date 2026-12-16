
(function () {
  const C = window.CHO2;
  const { $, toast, busy } = C;

  let cur = 'dashboard';
  let inApp = false;
  let wired = false;
  let recovering = false;

  /* ---- theme ---- */
  const root = document.documentElement;

  function syncChoice(attr, value) {
    document.querySelectorAll('[' + attr + ']').forEach((btn) => {
      const on = btn.getAttribute(attr) === value;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    });
  }

  function applyTheme(theme, persist) {
    const value = theme === 'dark' ? 'dark' : 'light';
    root.setAttribute('data-theme', value);
    syncChoice('data-theme-choice', value);
    if (persist) {
      try { localStorage.setItem('cho2_theme', value); } catch (err) { /* ignore */ }
    }
  }

  function applyFont(size, persist) {
    const list = C.FONT_SIZES;
    const value = list.includes(size) ? size : 'md';
    root.setAttribute('data-font', value);
    const idx = list.indexOf(value);
    const pct = list.length > 1 ? (idx / (list.length - 1)) * 100 : 0;

    const fill = document.querySelector('.font-fill');
    if (fill) fill.style.width = pct + '%';
    const thumb = document.querySelector('.font-thumb');
    if (thumb) thumb.style.left = pct + '%';
    document.querySelectorAll('.font-dot').forEach((dot) => {
      const i = Number(dot.dataset.index);
      dot.classList.toggle('on', i <= idx);
      dot.setAttribute('aria-pressed', String(i === idx));
    });
    const steps = document.querySelectorAll('.font-step');
    if (steps[0]) steps[0].disabled = idx === 0;
    if (steps[1]) steps[1].disabled = idx === list.length - 1;

    if (persist) {
      try { localStorage.setItem('cho2_font', value); } catch (err) { /* ignore */ }
    }
  }

  function setTheme(theme) {
    applyTheme(theme, true);
  }

  function setFontSize(size) {
    applyFont(size, true);
  }

  function setFontIndex(index) {
    const list = C.FONT_SIZES;
    const idx = Math.max(0, Math.min(list.length - 1, Number(index) || 0));
    applyFont(list[idx], true);
  }

  function stepFont(delta) {
    const list = C.FONT_SIZES;
    let idx = list.indexOf(root.getAttribute('data-font') || 'md');
    if (idx < 0) idx = list.indexOf('md');
    setFontIndex(idx + Number(delta));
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
      renderAlertBanner();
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

  function renderAlertBanner() {
    const host = document.querySelector('#alert-banner');
    if (!host) return;
    try {
      if (sessionStorage.getItem('cho2_alert_dismissed') === '1') { host.innerHTML = ''; return; }
    } catch (err) { /* ignore */ }
    if (!C.store.isLoaded()) { host.innerHTML = ''; return; }
    const S = C.store.get();
    const low = S.items.filter(C.isLow);
    const expired = S.items.filter(C.isExpired);
    const soon = S.items.filter((i) => C.isSoon(i));
    const flagged = new Set([...low, ...expired, ...soon].map((i) => i.id));
    if (!flagged.size) { host.innerHTML = ''; return; }
    const parts = [];
    if (low.length) parts.push(`${low.length} low on stock`);
    if (expired.length) parts.push(`${expired.length} expired`);
    if (soon.length) parts.push(`${soon.length} expiring soon`);
    host.innerHTML = `<div class="alertbar ${expired.length ? 'red' : 'amber'}" role="alert">`
      + `<div><p class="alert-title">${flagged.size} item${flagged.size === 1 ? '' : 's'} need attention</p>`
      + `<p class="alert-detail">${parts.join(' · ')}</p></div>`
      + `<div class="alert-actions">`
      + (low.length ? `<button type="button" onclick="go('reorder')">Review restock</button>` : '')
      + (expired.length || soon.length ? `<button type="button" onclick="go('expiry')">Review expiry</button>` : '')
      + `<button type="button" class="linkbtn" onclick="dismissAlerts()">Dismiss</button>`
      + `</div></div>`;
  }

  function dismissAlerts() {
    try { sessionStorage.setItem('cho2_alert_dismissed', '1'); } catch (err) { /* ignore */ }
    const host = document.querySelector('#alert-banner');
    if (host) host.innerHTML = '';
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

  function setReorderType(key) {
    C.reorderType = key;
    go(cur);
  }

  function openPrintWindow() {
    const win = window.open('', '_blank');
    if (!win) {
      toast('Allow pop-ups for this site to open the print view.');
      return null;
    }
    try {
      win.document.write('<p style="font-family:sans-serif;padding:24px">Preparing print view…</p>');
    } catch (err) { /* ignore */ }
    return win;
  }

  function writeAndPrint(win, html) {
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => { try { win.print(); } catch (err) { /* ignore */ } }, 300);
  }

  function reorderItems() {
    const S = C.store.get();
    const filter = C.reorderType || 'all';
    return S.items
      .filter((i) => C.isLow(i) && C.matches(i)
        && (filter === 'all' || i.type === filter))
      .sort((a, b) => (a.type + '|' + (a.category || '') + '|' + a.name)
        .localeCompare(b.type + '|' + (b.category || '') + '|' + b.name));
  }

  function printRestock() {
    const items = reorderItems();
    if (!items.length) return toast('No items need restocking.');
    const win = openPrintWindow();
    if (!win) return;
    const html = C.forms.restock({ items, type: C.reorderType || 'all', asOf: C.today() });
    writeAndPrint(win, html);
  }

  async function printForm(event) {
    if (event) event.preventDefault();
    const kind = ($('#form-kind') || {}).value || 'ris';
    const type = ($('#form-type') || {}).value || 'all';
    const from = (($('#form-from') || {}).value || '').trim();
    const to = (($('#form-to') || {}).value || '').trim() || C.today();
    const poNo = (($('#form-po') || {}).value || '').trim();
    if ((kind === 'ris' || kind === 'summary') && !from) return toast('Choose a from date.');
    if (from && to && from > to) return toast('The from date must be on or before the to date.');

    const win = openPrintWindow();
    if (!win) return;

    try {
      const S = C.store.get();
      let html;
      if (kind === 'physical') {
        const items = S.items
          .filter((i) => type === 'all' || i.type === type)
          .sort((a, b) => (a.type + '|' + (a.category || '') + '|' + a.name)
            .localeCompare(b.type + '|' + (b.category || '') + '|' + a.name));
        html = C.forms.physicalCount({ items, type, asOf: to });
      } else {
        const res = await C.store.fetchMovements(from, to);
        if (res.error) { try { win.close(); } catch (err) {} return toast(res.error); }
        const movements = res.rows.filter((m) => type === 'all' || m.type === type);
        html = kind === 'ris'
          ? C.forms.ris({ movements, type, poNo, from, to })
          : C.forms.summary({ movements, type, poNo, from, to });
      }
      writeAndPrint(win, html);
    } catch (err) {
      try { win.close(); } catch (closeErr) { /* ignore */ }
      toast(err.message || String(err));
    }
  }

  /* ---- realtime ---- */
  let rtTimer = null;
  function scheduleRefresh() {
    clearTimeout(rtTimer);
    rtTimer = setTimeout(async () => {
      try { await C.store.reload(); } catch (err) { return; }
      updateAlertBadge();
      renderAlertBanner();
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

  /* ---- CSV export / import ---- */
  function exportCSV(what) {
    const S = C.store.get();
    const rows = what === 'inventory'
      ? [
        ['Type', 'Name', 'Category', 'P.O. No.', 'Qty', 'Unit', 'Pack Unit', 'Units Per Pack', 'Unit Cost', 'Total Cost', 'Reorder', 'Expiry', 'Supplier'],
        ...S.items.map((i) => [i.type, i.name, i.category, i.po, i.qty, i.unit, i.packUnit, i.unitsPerPack,
          Number(i.unitCost) || 0, (Number(i.qty) || 0) * (Number(i.unitCost) || 0),
          i.reorder, i.expiry, C.store.supplierName(i.supplier)])
      ]
      : [['When', 'Action', 'Details', 'By'], ...S.log.map((l) => [l.t, l.action, l.detail, l.actor || ''])];

    const csv = rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    link.download = `cho2_${what}_${C.today()}.csv`;
    link.click();
  }

  const IMPORT_LOG_KEY = 'cho2_import_log_v1';

  function importLogRead() {
    try { return JSON.parse(localStorage.getItem(IMPORT_LOG_KEY) || '[]'); }
    catch (err) { return []; }
  }

  function importSignature(parsed, records) {
    const norm = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
    const base = parsed.form + '|' + (parsed.docNo || '') + '|'
      + records.map((r) => norm(r.name) + ':' + r.qty).join('|');
    let h = 5381;
    for (let i = 0; i < base.length; i++) h = ((h << 5) + h + base.charCodeAt(i)) >>> 0;
    return parsed.form + '|' + (parsed.docNo || '') + '|h' + h.toString(36);
  }

  function importLogFind(sig) {
    return importLogRead().find((e) => e.sig === sig) || null;
  }

  function importLogAdd(entry) {
    const log = importLogRead();
    log.unshift(entry);
    try { localStorage.setItem(IMPORT_LOG_KEY, JSON.stringify(log.slice(0, 50))); }
    catch (err) { /* ignore */ }
  }

  function showImportPreview(parsed) {
    const formNames = {
      physical: 'Report on the Physical Count',
      requisition: 'Requisition and Issue Slip',
      summary: 'Summary of Supplies Issued',
      generic: 'Inventory file'
    };
    const formName = formNames[parsed.form] || 'Inventory file';
    const qtyCands = parsed.qtyCandidates && parsed.qtyCandidates.length
      ? parsed.qtyCandidates
      : (parsed.qtyCol ? [{ index: parsed.qtyCol.index, label: parsed.qtyCol.label, headerCell: parsed.qtyCol.headerCell }] : []);

    const state = {
      qtyIndex: parsed.qtyCol ? parsed.qtyCol.index : (qtyCands[0] ? qtyCands[0].index : null),
      action: parsed.form === 'requisition' ? 'out' : (parsed.form === 'summary' ? 'catalog' : 'set'),
      type: parsed.typeDefault
    };

    const actionLabel = {
      set: 'Set stock to the file quantity (physical count)',
      out: 'Record as issued (stock out)',
      catalog: 'Add / update item names only (no stock change)'
    };

    function selected() {
      return parsed.records
        .map((r) => Object.assign({}, r, {
          qty: state.qtyIndex == null ? r.qty : C.importer.toQty(r.cells ? r.cells[state.qtyIndex] : r.qty),
          type: parsed.hasTypeColumn ? r.type : state.type
        }))
        .filter((r) => r.name);
    }

    const overlay = document.createElement('div');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Import preview');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:16px;';

    const card = document.createElement('div');
    card.style.cssText = 'background:var(--surface,#fff);color:var(--ink,#0b1220);border-radius:14px;max-width:860px;width:100%;max-height:90vh;overflow:auto;padding:20px;box-shadow:0 20px 60px rgba(0,0,0,.35);';
    overlay.appendChild(card);

    const head = document.createElement('h2');
    head.textContent = 'Import preview';
    head.style.cssText = 'margin:0 0 4px;font-size:20px;';
    card.appendChild(head);

    const sub = document.createElement('p');
    sub.style.cssText = 'margin:0 0 12px;opacity:.8;font-size:14px;';
    sub.innerHTML = `Detected <b>${C.esc(formName)}</b> · header row ${parsed.headerRow} of ${parsed.totalRows}`
      + (parsed.docNo ? ` · P.O. ${C.esc(parsed.docNo)}` : '');
    card.appendChild(sub);

    const controls = document.createElement('div');
    controls.style.cssText = 'display:flex;gap:12px;flex-wrap:wrap;margin:0 0 12px;';
    card.appendChild(controls);

    const makeLabel = (text, node) => {
      const l = document.createElement('label');
      l.style.cssText = 'display:flex;flex-direction:column;gap:4px;font-size:13px;';
      l.appendChild(document.createTextNode(text));
      node.style.cssText = 'padding:6px 8px;border-radius:8px;border:1px solid var(--line-strong,#cbd5e1);font-size:14px;';
      l.appendChild(node);
      return l;
    };

    const qtySel = document.createElement('select');
    qtyCands.forEach((c) => {
      const o = document.createElement('option');
      o.value = String(c.index);
      o.textContent = c.label || c.headerCell || ('Column ' + (c.index + 1));
      qtySel.appendChild(o);
    });
    if (state.qtyIndex != null) qtySel.value = String(state.qtyIndex);
    qtySel.disabled = !qtyCands.length;

    const actionSel = document.createElement('select');
    ['set', 'out', 'catalog'].forEach((a) => {
      const o = document.createElement('option');
      o.value = a;
      o.textContent = actionLabel[a];
      actionSel.appendChild(o);
    });
    actionSel.value = state.action;

    const typeSel = document.createElement('select');
    ['medicine', 'supply', 'office', 'janitorial'].forEach((t) => {
      const o = document.createElement('option');
      o.value = t;
      o.textContent = t;
      typeSel.appendChild(o);
    });
    typeSel.value = state.type;
    typeSel.disabled = !!parsed.hasTypeColumn;

    controls.appendChild(makeLabel('Quantity column', qtySel));
    controls.appendChild(makeLabel('Action', actionSel));
    controls.appendChild(makeLabel('Item type', typeSel));

    const note = document.createElement('div');
    card.appendChild(note);

    const tableWrap = document.createElement('div');
    card.appendChild(tableWrap);

    const warning = document.createElement('ul');
    warning.style.cssText = 'margin:10px 0;padding-left:18px;font-size:13px;list-style:disc;';
    card.appendChild(warning);

    const footer = document.createElement('div');
    footer.style.cssText = 'display:flex;gap:10px;justify-content:flex-end;margin-top:16px;';
    card.appendChild(footer);

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.style.cssText = 'padding:9px 16px;border-radius:9px;border:1px solid var(--line-strong,#cbd5e1);background:transparent;color:var(--ink,#0b1220);cursor:pointer;';

    const importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.textContent = 'Import';
    importBtn.style.cssText = 'padding:9px 18px;border-radius:9px;border:0;background:var(--primary,#0F766E);color:#fff;font-weight:600;cursor:pointer;';

    footer.appendChild(cancelBtn);
    footer.appendChild(importBtn);

    function render() {
      const recs = selected();
      const nonZero = recs.filter((r) => r.qty > 0).length;
      const prev = importLogFind(importSignature(parsed, recs));

      note.innerHTML = prev
        ? `<p style="margin:6px 0;padding:8px 10px;border-radius:8px;background:#fef3c7;color:#92400e;">Already imported on ${C.esc(new Date(prev.at).toLocaleString())} (${prev.rows} rows). Importing again may double-count.</p>`
        : '';

      const shown = recs.slice(0, 50);
      const rowsHtml = shown.map((r) =>
        `<tr><td style="padding:6px 8px;border-top:1px solid var(--line,#e3e8ef)">${C.esc(r.name)}</td>`
        + `<td style="padding:6px 8px;border-top:1px solid var(--line,#e3e8ef)">${C.esc(r.unit || '')}</td>`
        + `<td style="padding:6px 8px;border-top:1px solid var(--line,#e3e8ef);text-align:right">${r.qty}</td></tr>`
      ).join('');
      tableWrap.innerHTML = `<div style="max-height:300px;overflow:auto;border:1px solid var(--line,#e3e8ef);border-radius:8px">`
        + '<table style="width:100%;border-collapse:collapse;font-size:14px"><thead><tr>'
        + '<th style="text-align:left;padding:8px;position:sticky;top:0;background:var(--surface,#fff)">Item</th>'
        + '<th style="text-align:left;padding:8px;position:sticky;top:0;background:var(--surface,#fff)">Unit</th>'
        + '<th style="text-align:right;padding:8px;position:sticky;top:0;background:var(--surface,#fff)">Qty</th>'
        + `</tr></thead><tbody>${rowsHtml || '<tr><td colspan="3" style="padding:8px">No rows</td></tr>'}</tbody></table></div>`
        + `<p style="margin:6px 0;font-size:13px;opacity:.75">${recs.length} rows · ${nonZero} with a quantity`
        + (recs.length > 50 ? ' · showing first 50; all will import' : '') + '</p>';

      const msgs = [];
      if (state.action === 'set' && parsed.form === 'summary') msgs.push('This is a monthly summary; setting stock from it is usually wrong.');
      if (state.action === 'set' && parsed.form === 'requisition') msgs.push('This file lists quantities issued, not current stock; “Record as issued” is usually correct.');
      if (state.action === 'out' && parsed.form === 'physical') msgs.push('A physical count is a stock snapshot; “Set stock” is usually correct.');
      warning.innerHTML = msgs.map((m) => `<li>${C.esc(m)}</li>`).join('');
      importBtn.disabled = !recs.length;
    }

    qtySel.addEventListener('change', () => { state.qtyIndex = parseInt(qtySel.value, 10); render(); });
    actionSel.addEventListener('change', () => { state.action = actionSel.value; render(); });
    typeSel.addEventListener('change', () => { state.type = typeSel.value; render(); });

    let closed = false;
    function close() {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey);
      overlay.remove();
    }
    function onKey(e) { if (e.key === 'Escape') close(); }

    cancelBtn.addEventListener('click', close);
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });
    document.addEventListener('keydown', onKey);

    importBtn.addEventListener('click', async () => {
      const recs = selected();
      if (!recs.length) return;
      importBtn.disabled = true;
      cancelBtn.disabled = true;
      importBtn.textContent = 'Importing…';
      try {
        const result = await C.store.importItems(recs, {
          qtyMode: state.action,
          fields: new Set(parsed.fields || []),
          remarks: ('Import ' + formName + (parsed.docNo ? ' ' + parsed.docNo : '')).trim()
        });
        if (result.error) {
          toast(result.error);
          importBtn.disabled = false;
          cancelBtn.disabled = false;
          importBtn.textContent = 'Import';
          return;
        }
        importLogAdd({
          sig: importSignature(parsed, recs),
          at: new Date().toISOString(),
          form: parsed.form,
          docNo: parsed.docNo || '',
          rows: recs.length,
          action: state.action
        });
        close();
        let msg = `Imported: ${result.added} new, ${result.updated} updated`;
        if (result.issued) msg += `, ${result.issued} issued`;
        if (result.skipped) msg += `, ${result.skipped} skipped`;
        toast(msg + '.');
        if (result.warning) setTimeout(() => toast(result.warning), 1200);
        await go(cur);
      } catch (err) {
        toast(err.message || String(err));
        importBtn.disabled = false;
        cancelBtn.disabled = false;
        importBtn.textContent = 'Import';
      }
    });

    render();
    document.body.appendChild(overlay);
  }

  async function importCSV(event) {
    const input = event.target;
    const file = input.files && input.files[0];
    if (!file) return;
    input.value = '';

    let parsed;
    try {
      parsed = await C.importer.parseFile(file);
    } catch (err) {
      return toast(err.message || String(err));
    }

    if (parsed.error) return toast(parsed.error);
    if (!parsed.records.length) return toast('No data rows were found in the file.');
    showImportPreview(parsed);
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
      try { sessionStorage.removeItem('cho2_alert_dismissed'); } catch (err) { /* ignore */ }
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

    applyTheme(root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light', false);
    applyFont(root.getAttribute('data-font') || 'md', false);

    const userName = $('#user-name');
    if (userName) userName.addEventListener('click', () => go('settings'));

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
    go, retry, sortBy, setExpiryFilter, setPage, setReorderType,
    saveItem, editItem, cancelEdit, delItem, syncItemId, moveStock, undo,
    openStockCard, submitCount,
    printForm, printRestock, dismissAlerts,
    saveSup, editSup, delSup,
    saveProfile, changePassword,
    setTheme, setFontSize, setFontIndex, stepFont,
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
