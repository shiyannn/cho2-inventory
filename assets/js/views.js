/* =========================================================
   views.js — one render function per screen
   Each function is pure: read from the store, return HTML.
   ========================================================= */
(function () {
  const C = window.CHO2;
  const V = {};

  const isAdmin = () => !!(C.auth && C.auth.isAdmin());

  const typeLabel = (type) => ({
    medicine: 'Medicine', supply: 'Supply', office: 'Office', janitorial: 'Janitorial'
  }[type] || type);

  const money = (n) => '₱' + (Number(n) || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2, maximumFractionDigits: 2
  });

  const totalCost = (i) => (Number(i.qty) || 0) * (Number(i.unitCost) || 0);

  const qtyLabel = (i) => {
    const base = `${i.qty} ${C.esc(i.unit)}`;
    if (i.packUnit && i.unitsPerPack > 1) {
      const packs = i.qty / i.unitsPerPack;
      const shown = Number.isInteger(packs) ? packs : packs.toFixed(2);
      return `${base} <small>(${shown} ${C.esc(i.packUnit)})</small>`;
    }
    return base;
  };

  const pager = (view, page, total) => {
    const size = C.PAGE;
    const pages = Math.max(1, Math.ceil(total / size));
    const current = Math.min(Math.max(1, page || 1), pages);
    if (pages <= 1) return { page: current, html: '' };

    const prev = current > 1
      ? `<button type="button" class="linkbtn" onclick="setPage('${view}', ${current - 1})">&larr; Prev</button>`
      : '';
    const next = current < pages
      ? `<button type="button" class="linkbtn" onclick="setPage('${view}', ${current + 1})">Next &rarr;</button>`
      : '';
    return {
      page: current,
      html: `<div class="pager"><span>Page ${current} of ${pages} &middot; ${total} entries</span>`
        + `<div>${prev}${next}</div></div>`
    };
  };

  V.dashboard = () => {
    const S = C.store.get();
    const medicines = S.items.filter((i) => i.type === 'medicine');
    const supplies = S.items.filter((i) => i.type === 'supply');
    const office = S.items.filter((i) => i.type === 'office');
    const janitorial = S.items.filter((i) => i.type === 'janitorial');
    const low = C.sortList(S.items.filter((i) => C.isLow(i) && C.matches(i)), {
      name: (i) => i.name, qty: (i) => i.qty, reorder: (i) => i.reorder
    });
    const expiring = C.sortList(S.items.filter((i) => (C.isExpired(i) || C.isSoon(i)) && C.matches(i)), {
      name: (i) => i.name, expiry: (i) => i.expiry || '', days: (i) => C.days(i.expiry)
    });

    /* ---- charts ---- */
    const TREND_DAYS = 14;
    const ymd = (dt) => dt.getFullYear() + '-'
      + String(dt.getMonth() + 1).padStart(2, '0') + '-'
      + String(dt.getDate()).padStart(2, '0');
    const dayLabels = [];
    const dayIndex = new Map();
    const base = new Date(C.today() + 'T00:00:00');
    for (let d = TREND_DAYS - 1; d >= 0; d--) {
      const dt = new Date(base);
      dt.setDate(dt.getDate() - d);
      dayIndex.set(ymd(dt), TREND_DAYS - 1 - d);
      dayLabels.push(dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
    }
    const inVals = new Array(TREND_DAYS).fill(0);
    const outVals = new Array(TREND_DAYS).fill(0);
    S.log.forEach((l) => {
      if (l.undone || !l.date || (l.dir !== 'in' && l.dir !== 'out')) return;
      const i = dayIndex.get(String(l.date).slice(0, 10));
      if (i === undefined) return;
      if (l.dir === 'in') inVals[i] += l.n || 0;
      else outVals[i] += l.n || 0;
    });

    const mix = [
      { label: 'Medicines', value: medicines.length, color: 'var(--primary)' },
      { label: 'Medical supplies', value: supplies.length, color: '#0284C7' },
      { label: 'Office supplies', value: office.length, color: '#7C3AED' },
      { label: 'Janitorial supplies', value: janitorial.length, color: '#059669' }
    ];

    const expiryLabels = ['Expired', '0-30', '31-60', '61-90', '> 90', 'No expiry'];
    const expiryColors = ['var(--danger)', 'var(--warn)', '#D97706', '#CA8A04', 'var(--ok)', 'var(--muted)'];
    const expiryCounts = new Array(expiryLabels.length).fill(0);
    S.items.forEach((i) => {
      if (!i.expiry) { expiryCounts[5]++; return; }
      const d = C.days(i.expiry);
      if (d < 0) expiryCounts[0]++;
      else if (d <= 30) expiryCounts[1]++;
      else if (d <= 60) expiryCounts[2]++;
      else if (d <= 90) expiryCounts[3]++;
      else expiryCounts[4]++;
    });

    const charts = `<div class="chart-grid">`
      + `<div class="panel chart-wide"><h3>Stock movement &middot; last ${TREND_DAYS} days</h3>`
      + C.chartBars({
        title: 'Stock in versus stock out per day over the last 14 days',
        labels: dayLabels,
        series: [
          { name: 'In', color: 'var(--primary)', values: inVals },
          { name: 'Out', color: 'var(--warn)', values: outVals }
        ],
        width: 1080,
        height: 240,
        empty: 'No stock movements in the last 14 days.'
      })
      + C.chartLegend([{ label: 'Stock in', color: 'var(--primary)' }, { label: 'Stock out', color: 'var(--warn)' }])
      + `</div>`
      + `<div class="panel"><h3>Inventory mix</h3>`
      + C.chartDonut({ title: 'Item count by type', segments: mix, caption: 'items' })
      + C.chartLegend(mix)
      + `</div>`
      + `<div class="panel"><h3>Expiry status</h3>`
      + C.chartBars({
        title: 'Item count by expiry bucket',
        labels: expiryLabels,
        series: [{ name: 'Items', color: expiryColors, values: expiryCounts }],
        width: 500,
        height: 260,
        empty: 'No items to chart yet.'
      })
      + `</div>`
      + `</div>`;

    return `<div class="stats">`
      + C.card('medicine-card', 'Total Medicines', medicines.length)
      + C.card('supplies-card', 'Medical Supplies', supplies.length)
      + C.card('office-card', 'Office Supplies', office.length)
      + C.card('janitorial-card', 'Janitorial Supplies', janitorial.length)
      + C.card('lowstock-card', 'Low Stock Items', S.items.filter(C.isLow).length)
      + C.card('expiry-card', 'Expiring Soon', S.items.filter((i) => C.isExpired(i) || C.isSoon(i)).length)
      + `</div>`
      + (S.items.length ? charts : '')
      + C.panel('Low stock', C.tbl(
        [C.th('Item', 'name'), C.th('Qty', 'qty'), C.th('Reorder at', 'reorder')],
        low.map((i) => [C.esc(i.name), qtyLabel(i), i.reorder])
      ))
      + C.panel('Expired / expiring soon', C.tbl(
        [C.th('Item', 'name'), C.th('Expiry', 'expiry'), C.th('Days left', 'days')],
        expiring.map((i) => [C.esc(i.name), i.expiry, C.days(i.expiry)])
      ))
      + (S.items.length ? '' : `<div class="panel"><h3>Get started</h3>`
        + `<p>No inventory yet. Add your first item from the Medicines tab.</p>`
        + `</div>`);
  };

  function itemRows(type) {
    const S = C.store.get();
    const admin = isAdmin();
    const list = C.sortList(
      S.items.filter((i) => i.type === type && C.matches(i)),
      {
        name: (i) => i.name,
        category: (i) => i.category || '',
        po: (i) => i.po || '',
        qty: (i) => i.qty,
        unitCost: (i) => Number(i.unitCost) || 0,
        totalCost: (i) => totalCost(i),
        reorder: (i) => i.reorder,
        expiry: (i) => i.expiry || '',
        supplier: (i) => C.store.supplierName(i.supplier)
      }
    );

    return C.tbl(
      [C.th('Name', 'name'), C.th('Category', 'category'), C.th('P.O. No.', 'po'),
       C.th('Qty', 'qty'), C.th('Unit Cost', 'unitCost'), C.th('Total Cost', 'totalCost'),
       C.th('Reorder', 'reorder'), C.th('Expiry', 'expiry'), C.th('Supplier', 'supplier'),
       'Status', ''],
      list.map((i) => [
        `<button class="linkbtn" onclick="openStockCard('${i.id}')">${C.esc(i.name)}</button>`,
        C.esc(i.category),
        C.esc(i.po) || '—',
        qtyLabel(i),
        money(i.unitCost),
        money(totalCost(i)),
        i.reorder,
        i.expiry || '—',
        C.esc(C.store.supplierName(i.supplier)),
        C.badge(i),
        `<div class="row-actions">`
          + `<button class="linkbtn" onclick="openStockCard('${i.id}')">Card</button>`
          + `<button class="linkbtn" onclick="editItem('${i.id}')">Edit</button>`
          + (admin ? `<button class="linkbtn del" onclick="delItem('${i.id}', this)">Delete</button>` : '')
          + `</div>`
      ])
    );
  }
  C.itemRows = itemRows;

  function itemForm(type, item) {
    const S = C.store.get();
    const supplierOptions = '<option value="">—</option>'
      + S.suppliers.map((s) => `<option value="${s.id}"`
        + (item && item.supplier === s.id ? ' selected' : '') + `>${C.esc(s.name)}</option>`).join('');
    const val = (key, fallback) => C.esc(item ? (item[key] ?? '') : fallback);

    return `<form id="f" class="grid" onsubmit="saveItem(event,'${type}')">`
      + `<input type="hidden" name="id" value="${item ? item.id : ''}">`
      + (item ? `<input type="hidden" name="originalQty" value="${item.qty}">` : '')
      + C.fld('Name', `<input name="name" required value="${val('name', '')}">`)
      + C.fld('Category', `<input name="category" value="${val('category', '')}">`)
      + C.fld('P.O. No.', `<input name="poNo" value="${val('po', '')}">`)
      + C.fld('Unit cost (₱)', `<input name="unitCost" type="number" min="0" step="0.01" value="${item ? item.unitCost : 0}">`)
      + C.fld('Unit of measure (box, tablet…)', `<input name="unit" placeholder="pcs" value="${val('unit', '')}">`)
      + C.fld('Pack unit (optional, e.g. box)', `<input name="packUnit" placeholder="box" value="${val('packUnit', '')}">`)
      + C.fld('Units per pack', `<input name="unitsPerPack" type="number" min="1" value="${item ? item.unitsPerPack : 1}">`)
      + C.fld('Quantity (base units)', `<input name="qty" type="number" min="0" value="${item ? item.qty : 0}">`)
      + C.fld('Reorder level', `<input name="reorder" type="number" min="0" value="${item ? item.reorder : 10}">`)
      + C.fld('Expiry date', `<input name="expiry" type="date" value="${val('expiry', '')}">`)
      + C.fld('Supplier', `<select name="supplier">${supplierOptions}</select>`)
      + `<div class="form-actions"><button>Save</button>`
      + (item ? `<button type="button" class="linkbtn" onclick="cancelEdit()">Cancel</button>` : '')
      + `</div></form>`;
  }

  function itemView(type) {
    const S = C.store.get();
    const editing = C.editingId ? S.items.find((i) => i.id === C.editingId && i.type === type) : null;
    const form = (isAdmin() || editing)
      ? C.panel(editing ? 'Edit item' : 'Add / edit', itemForm(type, editing))
      : '';

    return form + C.panel('List', `<div id="list">${itemRows(type)}</div>`);
  }

  V.medicines = () => itemView('medicine');
  V.supplies = () => itemView('supply');
  V.office = () => itemView('office');
  V.janitorial = () => itemView('janitorial');

  function stockView(dir) {
    const S = C.store.get();
    const action = dir === 'in' ? 'Stock In' : 'Stock Out';

    if (!S.items.length) return '<p class="empty">Add medicines or supplies first.</p>';

    const itemOptions = S.items
      .map((i) => `<option value="${C.esc(i.name)}"></option>`)
      .join('');

    const reasons = dir === 'in'
      ? [['delivery', 'Delivery'], ['return', 'Returned'], ['transfer in', 'Transfer in'],
        ['opening', 'Opening stock'], ['correction', 'Correction']]
      : [['dispensed', 'Dispensed'], ['expired', 'Expired'], ['damaged', 'Damaged'],
        ['transfer out', 'Transfer out'], ['correction', 'Correction']];
    const reasonOptions = reasons.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');

    const me = C.auth && C.auth.user ? C.auth.user.id : null;
    const canUndo = (l) => l.item && !l.undone && (l.by === me || isAdmin());

    const recent = S.log.filter((l) => l.action === action).slice(0, 10).map((l) => [
      l.t,
      C.esc(l.detail) + (l.undone ? ' <span class="b red">Undone</span>' : ''),
      C.esc(l.actor || '—'),
      canUndo(l) ? `<button class="linkbtn del" onclick="undo('${l.id}', this)">Undo</button>` : ''
    ]);

    return C.panel(action,
      `<form class="grid" onsubmit="moveStock(event,'${dir}')">`
      + C.fld('Existing item', `<input name="item" id="item-input" list="item-list" placeholder="Search an existing item…" autocomplete="off" oninput="syncItemId(this.value)">`
        + `<input type="hidden" name="itemId" id="item-id">`
        + `<datalist id="item-list">${itemOptions}</datalist>`)
      + C.fld('Reason', `<select name="reason">${reasonOptions}</select>`)
      + C.fld(dir === 'in' ? 'Quantity received' : 'Quantity issued',
        '<input name="qty" type="number" min="1" inputmode="numeric" placeholder="e.g. 10">')
      + C.fld('Enter quantity as', `<select name="qtyMode">`
        + '<option value="base">Base units (tablets, pcs…)</option>'
        + '<option value="pack">Packs (× units per pack)</option></select>')
      + C.fld('Date', `<input name="date" type="date" value="${C.today()}" required>`)
      + (dir === 'in'
        ? C.fld('New expiry (optional)', '<input name="expiry" type="date">')
          + C.fld('Lot / batch no. (optional)', '<input name="lot">')
        : '')
      + C.fld(dir === 'in' ? 'Remarks / delivery ref' : 'Issued to / remarks', '<input name="remarks">')
      + `<button>Record</button></form>`
    )
    + C.panel('Recent', C.tbl(['When', 'Details', 'By', ''], recent));
  }

  V.stockin = () => stockView('in');
  V.stockout = () => stockView('out');

  V.expiry = () => {
    const S = C.store.get();
    const filter = C.expiryFilter || 'all';
    const status = (i) => C.isExpired(i) ? 'expired'
      : C.isLow(i) ? 'low'
        : C.isSoon(i) ? 'soon'
          : 'ok';

    const list = C.sortList(
      S.items.filter((i) => i.expiry && C.matches(i)
        && (filter === 'all' || status(i) === filter)),
      {
        name: (i) => i.name,
        qty: (i) => i.qty,
        expiry: (i) => i.expiry || '',
        days: (i) => C.days(i.expiry),
        status: (i) => ['expired', 'low', 'soon', 'ok'].indexOf(status(i))
      }
    );

    const filters = [['all', 'All'], ['ok', 'OK'], ['low', 'Low stock'],
      ['soon', 'Expiring soon'], ['expired', 'Expired']];

    return `<div class="filters" role="group" aria-label="Filter by status">`
      + filters.map(([key, label]) => `<button type="button" `
        + `class="filter-chip${filter === key ? ' active' : ''}" `
        + `aria-pressed="${filter === key}" onclick="setExpiryFilter('${key}')">${label}</button>`).join('')
      + `</div>`
      + C.tbl(
        [C.th('Item', 'name'), C.th('Qty', 'qty'), C.th('Expiry', 'expiry'),
         C.th('Days left', 'days'), C.th('Status', 'status')],
        list.map((i) => [C.esc(i.name), qtyLabel(i), i.expiry, C.days(i.expiry), C.badge(i)])
      );
  };

  V.suppliers = () => {
    const S = C.store.get();
    const admin = isAdmin();
    const list = C.sortList(
      S.suppliers.filter((s) => !C.q
        || (s.name + ' ' + (s.contact || '') + ' ' + (s.phone || ''))
          .toLowerCase().includes(C.q.toLowerCase())),
      { name: (s) => s.name, contact: (s) => s.contact || '', phone: (s) => s.phone || '' }
    );

    const form = admin
      ? C.panel('Add / edit supplier',
        `<form id="supf" class="grid" onsubmit="saveSup(event)"><input type="hidden" name="id">`
        + C.fld('Name', '<input name="name" required>')
        + C.fld('Contact person', '<input name="contact">')
        + C.fld('Phone / email', '<input name="phone">')
        + `<button>Save</button></form>`)
      : '';

    return form + C.panel('Suppliers', C.tbl(
      [C.th('Name', 'name'), C.th('Contact', 'contact'), C.th('Phone / email', 'phone'), ''],
      list.map((s) => [
        C.esc(s.name),
        C.esc(s.contact),
        C.esc(s.phone),
        admin
          ? `<div class="row-actions">`
            + `<button class="linkbtn" onclick="editSup('${s.id}')">Edit</button>`
            + `<button class="linkbtn del" onclick="delSup('${s.id}', this)">Delete</button>`
            + `</div>`
          : ''
      ])
    ));
  };

  V.reports = () => {
    const S = C.store.get();
    const units = (type) => S.items.filter((i) => i.type === type).reduce((a, i) => a + i.qty, 0);

    return C.panel('Summary', C.tbl(['Measure', 'Value'], [
      ['Medicines (items / total units)', `${S.items.filter((i) => i.type === 'medicine').length} / ${units('medicine')}`],
      ['Office supplies (items / total units)', `${S.items.filter((i) => i.type === 'office').length} / ${units('office')}`],
      ['Janitorial supplies (items / total units)', `${S.items.filter((i) => i.type === 'janitorial').length} / ${units('janitorial')}`],
      ['Supplies (items / total units)', `${S.items.filter((i) => i.type === 'supply').length} / ${units('supply')}`],
      ['Total inventory value', money(S.items.reduce((a, i) => a + totalCost(i), 0))],
      ['Low stock items', S.items.filter(C.isLow).length],
      ['Expired items', S.items.filter(C.isExpired).length],
      ['Expiring within ' + C.SOON + ' days', S.items.filter(C.isSoon).length]
    ]))
    + C.panel('Export / import',
      `<button onclick="exportCSV('inventory')">Download inventory (CSV)</button> `
      + `<button onclick="exportCSV('audit')">Download audit trail (CSV)</button>`
      + (isAdmin()
        ? `<p style="margin:14px 0 8px">Import the clinic's Excel/CSV files. Works with <b>Requisition &amp; Issue Slip</b>, <b>Summary of Supplies Issued</b>, and <b>Report on the Physical Count</b> (XLSX or CSV). A preview lets you pick the quantity column and choose <b>set stock</b>, <b>record issuances</b>, or <b>items only</b> — nothing is saved until you confirm.</p>`
          + `<input type="file" accept=".csv,.xlsx,.xls,.xlsm,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label="Import inventory file" onchange="importCSV(event)">`
          + `<p style="margin:14px 0 8px">Moving from the old offline version? Import the data still saved in this browser.</p>`
          + `<button type="button" onclick="migrateLocal(this)">Import from this browser</button>`
        : '')
    );
  };

  V.audit = () => {
    const S = C.store.get();
    const me = C.auth && C.auth.user ? C.auth.user.id : null;
    const rows = C.sortList(S.log, { action: (l) => l.action, detail: (l) => l.detail || '' });
    const p = pager('audit', C.page.audit, rows.length);
    const start = (p.page - 1) * C.PAGE;
    const list = rows.slice(start, start + C.PAGE);

    return C.tbl(
      ['When', C.th('Action', 'action'), C.th('Details', 'detail'), 'By', ''],
      list.map((l) => {
        const canUndo = l.item && !l.undone
          && (l.action === 'Stock In' || l.action === 'Stock Out')
          && (l.by === me || isAdmin());
        return [
          l.t,
          C.esc(l.action) + (l.undone ? ' <span class="b red">Undone</span>' : ''),
          C.esc(l.detail),
          C.esc(l.actor || '—'),
          canUndo ? `<button class="linkbtn del" onclick="undo('${l.id}', this)">Undo</button>` : ''
        ];
      })
    ) + p.html;
  };

  V.stockcard = () => {
    const d = C.cardData;
    if (!d || !d.item) return '<p class="empty">Item not found.</p>';
    const i = d.item;
    const back = i.type === 'medicine' ? 'medicines'
      : i.type === 'supply' ? 'supplies'
        : i.type === 'janitorial' ? 'janitorial' : 'office';

    const p = pager('stockcard', C.page.stockcard, d.rows.length);
    const start = (p.page - 1) * C.PAGE;
    const slice = d.rows.slice(start, start + C.PAGE);
    const rows = [
      ...(p.page === 1 ? [['—', 'Opening balance', '—', '—', d.opening, '—', '—']] : []),
      ...slice.map((r) => [
        r.date,
        C.esc(r.reason || '—') + (r.reversed ? ' <span class="b red">Undone</span>' : ''),
        r.lot ? C.esc(r.lot) : '—',
        r.reversed ? '—' : (r.direction === 'in' ? `+${r.qty}` : `−${r.qty}`),
        r.balance,
        C.esc(r.actor || '—'),
        C.esc(r.remarks || '—')
      ])
    ];

    return C.panel(`Stock card — ${C.esc(i.name)}`,
      `<p class="hint">On hand: <strong>${qtyLabel(i)}</strong>`
      + (i.packUnit ? ` · 1 ${C.esc(i.packUnit)} = ${i.unitsPerPack} ${C.esc(i.unit)}` : '')
      + `</p>`
      + `<button class="linkbtn" type="button" onclick="go('${back}')">← Back to list</button>`
      + C.tbl(['Date', 'Reason', 'Lot', 'Change', 'Balance', 'By', 'Remarks'], rows)
      + p.html
    );
  };

  V.count = () => {
    const S = C.store.get();
    const list = C.sortList(S.items.filter(C.matches), {
      name: (i) => i.name,
      category: (i) => i.category || '',
      qty: (i) => i.qty
    });
    if (!list.length) return '<p class="empty">No items to count.</p>';

    return C.panel('Physical count / reconciliation',
      `<p class="hint">Enter the actual counted quantity for the items you audited. Saving adjusts stock to the counted amount and records a movement (reason: physical count). Unchanged rows are skipped.</p>`
      + `<form onsubmit="submitCount(event)">`
      + C.tbl(
        [C.th('Item', 'name'), C.th('System qty', 'qty'), 'Counted', 'Note'],
        list.map((i) => [
          `<button class="linkbtn" type="button" onclick="openStockCard('${i.id}')">${C.esc(i.name)}</button>`,
          qtyLabel(i),
          `<input type="number" min="0" name="count_${i.id}" id="count-${i.id}" value="${i.qty}" style="width:90px">`,
          `<input type="text" name="note_${i.id}" id="note-${i.id}" placeholder="optional">`
        ])
      )
      + `<div class="form-actions"><button>Save counts</button></div></form>`
    );
  };

  V.lowstock = () => {
    const S = C.store.get();
    const list = C.sortList(S.items.filter((i) => C.isLow(i) && C.matches(i)), {
      name: (i) => i.name,
      type: (i) => i.type,
      qty: (i) => i.qty,
      reorder: (i) => i.reorder,
      shortfall: (i) => i.reorder - i.qty
    });

    if (!list.length) return '<p class="empty">No items are at or below their reorder level. Good job!</p>';

    return C.panel(`Low stock (${list.length})`, C.tbl(
      [C.th('Item', 'name'), C.th('Type', 'type'), C.th('On hand', 'qty'),
       C.th('Reorder at', 'reorder'), C.th('Shortfall', 'shortfall'), 'Status', ''],
      list.map((i) => [
        `<button class="linkbtn" onclick="openStockCard('${i.id}')">${C.esc(i.name)}</button>`,
        C.esc(typeLabel(i.type)),
        qtyLabel(i),
        i.reorder,
        Math.max(0, i.reorder - i.qty),
        C.badge(i),
        `<div class="row-actions">`
          + `<button class="linkbtn" onclick="go('stockin')">Restock</button>`
          + `<button class="linkbtn" onclick="openStockCard('${i.id}')">Card</button>`
          + `</div>`
      ])
    ));
  };

  V.reorder = () => {
    const S = C.store.get();
    const filter = C.reorderType || 'all';
    const types = [['all', 'All'], ['medicine', 'Medicines'], ['supply', 'Medical supplies'],
      ['office', 'Office supplies'], ['janitorial', 'Janitorial supplies']];
    const all = S.items
      .filter((i) => C.isLow(i) && C.matches(i)
        && (filter === 'all' || i.type === filter))
      .sort((a, b) => (a.type + '|' + (a.category || '') + '|' + a.name)
        .localeCompare(b.type + '|' + (b.category || '') + '|' + b.name));
    const list = C.sortList(all, {
      name: (i) => i.name,
      type: (i) => i.type,
      category: (i) => i.category || '',
      qty: (i) => i.qty,
      reorder: (i) => i.reorder,
      shortfall: (i) => Math.max(0, i.reorder - i.qty),
      suggested: (i) => C.forms.suggestedQty(i)
    });

    const chips = `<div class="filters" role="group" aria-label="Filter by type">`
      + types.map(([key, label]) => `<button type="button" `
        + `class="filter-chip${filter === key ? ' active' : ''}" `
        + `aria-pressed="${filter === key}" onclick="setReorderType('${key}')">${label}</button>`).join('')
      + `</div>`;

    if (!list.length) {
      return chips + `<p class="empty">No items need restocking${filter === 'all' ? '' : ' in this category'}. Good job!</p>`;
    }

    return chips
      + (isAdmin()
        ? `<div class="toolbar"><button type="button" onclick="printRestock()">Print restock list</button></div>`
        : '')
      + C.panel(`To reorder (${list.length} item${list.length === 1 ? '' : 's'})`,
        `<p class="hint">Suggested order brings each item up to twice its reorder level (or at least one unit above the reorder level).</p>`
        + C.tbl(
          [C.th('Item', 'name'), C.th('Type', 'type'), C.th('Category', 'category'),
           C.th('On hand', 'qty'), C.th('Reorder at', 'reorder'),
           C.th('Shortfall', 'shortfall'), C.th('Suggested order', 'suggested'), ''],
          list.map((i) => [
            `<button class="linkbtn" onclick="openStockCard('${i.id}')">${C.esc(i.name)}</button>`,
            C.esc(typeLabel(i.type)),
            C.esc(i.category || '—'),
            qtyLabel(i),
            i.reorder,
            Math.max(0, i.reorder - i.qty),
            `<strong>${C.forms.suggestedQty(i)}</strong> ${C.esc(i.unit || '')}`,
            `<div class="row-actions">`
              + `<button class="linkbtn" onclick="go('stockin')">Restock</button>`
              + `<button class="linkbtn" onclick="openStockCard('${i.id}')">Card</button>`
              + `</div>`
          ])
        ));
  };

  V.forms = () => {
    const today = C.today();
    const monthStart = today.slice(0, 7) + '-01';
    const types = [['all', 'All items'], ['medicine', 'Medicines'], ['supply', 'Medical supplies'],
      ['office', 'Office supplies'], ['janitorial', 'Janitorial supplies']];
    return C.panel('Printable official forms',
      `<p class="hint">Generate a Requisition and Issue Slip, Report on Physical Count, or Summary of Supplies Issued. Use your browser's Print dialog to print or save as PDF.</p>`
      + `<form class="grid" onsubmit="printForm(event)">`
      + C.fld('Form', `<select name="kind" id="form-kind">`
        + `<option value="ris">Requisition and Issue Slip (RIS)</option>`
        + `<option value="physical">Report on Physical Count</option>`
        + `<option value="summary">Summary of Supplies Issued</option>`
        + `</select>`)
      + C.fld('Item type', `<select name="type" id="form-type">`
        + types.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')
        + `</select>`)
      + C.fld('From date', `<input type="date" name="from" id="form-from" value="${monthStart}">`)
      + C.fld('To date / as of', `<input type="date" name="to" id="form-to" value="${today}">`)
      + C.fld('P.O. No. (optional)', `<input name="poNo" id="form-po" placeholder="e.g. 2026-0001">`)
      + `<div class="form-actions"><button type="submit">Print / Save PDF</button></div>`
      + `</form>`)
      + C.panel('What each form uses',
        `<p class="hint"><strong>RIS</strong> and <strong>Summary of Supplies Issued</strong> list stock-out movements in the chosen date range (reversed/undone entries excluded), grouped by item, with the P.O. No. in the header. <strong>Report on Physical Count</strong> lists current on-hand quantities with unit cost and total cost as of the "To date".</p>`);
  };

  V.settings = () => {
    const a = C.auth;
    const u = a && a.user;
    if (!u) return '<p class="empty">Not signed in.</p>';
    const p = a.profile || {};
    const root = document.documentElement;
    const theme = root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const fonts = C.FONT_SIZES;
    const fontIdx = Math.max(0, fonts.indexOf(root.getAttribute('data-font') || 'md'));
    const fontPct = fonts.length > 1 ? (fontIdx / (fonts.length - 1)) * 100 : 0;
    const fontDots = fonts.map((_, i) => {
      const pct = fonts.length > 1 ? (i / (fonts.length - 1)) * 100 : 0;
      return `<button type="button" class="font-dot${i <= fontIdx ? ' on' : ''}" style="left:${pct}%"`
        + ` data-index="${i}" aria-pressed="${i === fontIdx}"`
        + ` aria-label="Text size ${i + 1} of ${fonts.length}" onclick="setFontIndex(${i})"></button>`;
    }).join('');

    const seg = (choiceAttr, handler, label, current, options) =>
      `<div class="seg" role="group" aria-label="${label}">`
      + options.map(([value, text]) =>
        `<button type="button" ${choiceAttr}="${value}"`
        + ` class="${value === current ? 'on' : ''}" aria-pressed="${value === current}"`
        + ` onclick="${handler}('${value}')">${text}</button>`
      ).join('')
      + '</div>';

    return C.panel('Account',
      `<form class="grid" onsubmit="saveProfile(event)">`
      + C.fld('Email', `<input value="${C.esc(u.email || '')}" disabled>`)
      + C.fld('Full name', `<input name="fullName" required value="${C.esc(p.full_name || '')}">`)
      + C.fld('Role', `<input value="${C.esc(p.role || 'staff')}" disabled>`)
      + `<div class="form-actions"><button>Save name</button></div></form>`)
      + C.panel('Appearance',
        `<div class="setting-row">`
        + `<div><div class="setting-title">Theme</div><p class="hint">Light or dark interface.</p></div>`
        + seg('data-theme-choice', 'setTheme', 'Theme', theme, [['light', 'Light'], ['dark', 'Dark']])
        + `</div>`
        + `<div class="setting-row">`
        + `<div><div class="setting-title">Font size</div><p class="hint">Make text bigger or smaller</p></div>`
        + `<div class="font-slider">`
        + `<button type="button" class="font-step" onclick="stepFont(-1)" aria-label="Make text smaller"${fontIdx === 0 ? ' disabled' : ''}>−</button>`
        + `<div class="font-track"><div class="font-rail">`
        + `<div class="font-fill" style="width:${fontPct}%"></div>`
        + fontDots
        + `<span class="font-thumb" style="left:${fontPct}%" aria-hidden="true"></span>`
        + `</div></div>`
        + `<button type="button" class="font-step" onclick="stepFont(1)" aria-label="Make text larger"${fontIdx === fonts.length - 1 ? ' disabled' : ''}>+</button>`
        + `</div>`
        + `</div>`)
      + C.panel('Change password',
        `<form class="grid" onsubmit="changePassword(event)">`
        + C.fld('New password', '<input name="password" type="password" minlength="6" required autocomplete="new-password">')
        + C.fld('Confirm new password', '<input name="confirm" type="password" minlength="6" required autocomplete="new-password">')
        + `<div class="form-actions"><button>Update password</button></div></form>`)
      + C.panel('Adding staff',
        `<p class="hint">New staff accounts are created by an admin from the Supabase dashboard `
        + `(Authentication → Users → Invite). Every account is an admin. Staff can then use `
        + `"Forgot password?" on the sign-in screen to set their own password.</p>`);
  };

  V.profile = V.settings;

  C.views = V;
})();
