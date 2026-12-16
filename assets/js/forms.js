/* =========================================================
   forms.js — printable official inventory forms
   ========================================================= */
(function () {
  const C = window.CHO2;

  const OFFICE_LABELS = {
    medicine: 'CHO II - MEDICINES',
    supply: 'CHO II - MEDICAL SUPPLIES',
    office: 'CHO II - OFFICE SUPPLIES',
    janitorial: 'CHO II - JANITORIAL SUPPLIES',
    all: 'CHO II - ALL SUPPLIES'
  };

  const officeLabel = (type) => OFFICE_LABELS[type] || OFFICE_LABELS.all;

  const suggestedQty = (i) => {
    const reorder = Math.max(0, Number(i.reorder) || 0);
    const qty = Number(i.qty) || 0;
    const target = Math.max(reorder * 2, reorder + 1);
    return Math.max(0, target - qty);
  };

  const fmtMoney = (n) => (Number(n) || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2, maximumFractionDigits: 2
  });

  const fmtLongDate = (iso) => {
    if (!iso) return '';
    const parts = String(iso).split('-').map(Number);
    if (parts.length < 3 || parts.some(isNaN)) return String(iso);
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    return dt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  };

  const periodLabel = (from, to) => {
    if (!from && !to) return '';
    if (from && to && from.slice(0, 7) === to.slice(0, 7)) {
      const parts = from.split('-').map(Number);
      const dt = new Date(parts[0], parts[1] - 1, parts[2]);
      return 'For the month of: ' + dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    }
    return `From ${fmtLongDate(from)} to ${fmtLongDate(to)}`;
  };

  const css = `
@page { size: A4 portrait; margin: 12mm; }
* { box-sizing: border-box; }
body { font-family: "Times New Roman", Georgia, serif; color: #000; background: #fff; margin: 0; padding: 16px 20px; font-size: 12px; }
.form-head { text-align: center; margin-bottom: 12px; }
.form-head .gov { margin: 0; font-size: 12px; letter-spacing: .03em; }
.form-head .office { margin: 4px 0 6px; font-weight: 700; }
.form-head h1 { margin: 6px 0; font-size: 17px; letter-spacing: .05em; }
.form-head .meta { margin: 3px 0; font-size: 12px; }
table { width: 100%; border-collapse: collapse; margin-top: 6px; }
th, td { border: 1px solid #000; padding: 4px 6px; font-size: 11px; vertical-align: top; }
th { text-align: center; background: #f2f2f2; font-weight: 700; }
table.physical td:nth-child(5), table.physical td:nth-child(6),
table.physical td:nth-child(7), table.physical td:nth-child(8),
table.physical tfoot td:nth-child(8),
table.summary td:nth-child(4),
table.ris td:nth-child(4), table.ris td:nth-child(5),
table.restock td:nth-child(6), table.restock td:nth-child(7), table.restock td:nth-child(8) {
  text-align: right;
}
tfoot td { font-weight: 700; }
.empty { padding: 16px; text-align: center; font-style: italic; }
.signatures { display: flex; justify-content: space-between; gap: 24px; margin-top: 44px; font-size: 11px; }
.signatures div { flex: 1; }
.signatures em { display: block; border-top: 1px solid #000; margin-top: 26px; }
@media print {
  body { padding: 0; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
}`;

  function documentHtml(title, body) {
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${C.esc(title)}</title>`
      + `<style>${css}</style></head><body>${body}</body></html>`;
  }

  function govHeader(office, title, meta) {
    return '<header class="form-head">'
      + '<p class="gov">REPUBLIC OF THE PHILIPPINES</p>'
      + '<p class="gov">PROVINCIAL GOVERNMENT</p>'
      + `<p class="office">${C.esc(office)}</p>`
      + `<h1>${C.esc(title)}</h1>`
      + (meta ? `<p class="meta">${meta}</p>` : '')
      + '</header>';
  }

  function signatures() {
    return '<div class="signatures">'
      + '<div><span>Prepared by:</span><em></em></div>'
      + '<div><span>Counted / Checked by:</span><em></em></div>'
      + '<div><span>Approved by:</span><em></em></div>'
      + '</div>';
  }

  function table(cls, headers, rows, footer) {
    if (!rows.length) return '<p class="empty">No data for this selection.</p>';
    return `<table class="${cls}"><thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>`
      + `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody>`
      + (footer ? `<tfoot><tr>${footer.map((c) => `<td>${c}</td>`).join('')}</tr></tfoot>` : '')
      + '</table>';
  }

  function groupMovements(movements) {
    const map = new Map();
    movements.forEach((m) => {
      let g = map.get(m.itemId);
      if (!g) {
        g = {
          itemId: m.itemId,
          name: m.name,
          unit: m.unit || '',
          category: m.category || '',
          po: m.po || '',
          qty: 0,
          notes: []
        };
        map.set(m.itemId, g);
      }
      g.qty += Number(m.qty) || 0;
      const note = m.remarks || m.reason || '';
      if (note && g.notes.indexOf(note) === -1) g.notes.push(note);
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  function physicalCount({ items, type, asOf }) {
    let total = 0;
    const rows = items.map((i, idx) => {
      const qty = Number(i.qty) || 0;
      const unitCost = Number(i.unitCost) || 0;
      const lineTotal = qty * unitCost;
      total += lineTotal;
      return [
        idx + 1,
        C.esc(i.category || ''),
        C.esc(i.name),
        C.esc(i.unit || ''),
        qty,
        qty,
        fmtMoney(unitCost),
        fmtMoney(lineTotal),
        ''
      ];
    });
    const footer = ['', '', '<strong>TOTAL</strong>', '', '', '', '', `<strong>${fmtMoney(total)}</strong>`, ''];
    const body = govHeader(officeLabel(type), 'REPORT ON PHYSICAL COUNT', `As of: ${C.esc(fmtLongDate(asOf))}`)
      + table('physical',
        ['Stock No.', 'Article', 'Description', 'Unit', 'On Hand per Count', 'Balance',
         'Unit Cost', 'Total Cost', 'Remarks'],
        rows, footer)
      + signatures();
    return documentHtml('Report on Physical Count', body);
  }

  function ris({ movements, type, poNo, from, to }) {
    const groups = groupMovements(movements);
    const rows = groups.map((g, idx) => [
      idx + 1,
      C.esc(g.unit),
      C.esc(g.name),
      g.qty,
      g.qty,
      C.esc(g.notes.join('; '))
    ]);
    const meta = `P.O. No.: ${C.esc(poNo || '—')}`
      + (periodLabel(from, to) ? ` &nbsp;&middot;&nbsp; ${C.esc(periodLabel(from, to))}` : '');
    const body = govHeader(officeLabel(type), 'REQUISITION AND ISSUE SLIP', meta)
      + table('ris',
        ['Stock No.', 'Unit', 'Description', 'Requisition Quantity', 'Issuance Quantity', 'Remarks'],
        rows)
      + signatures();
    return documentHtml('Requisition and Issue Slip', body);
  }

  function summary({ movements, type, poNo, from, to }) {
    const groups = groupMovements(movements);
    let total = 0;
    const rows = groups.map((g, idx) => {
      total += g.qty;
      return [idx + 1, C.esc(g.unit), C.esc(g.name), g.qty];
    });
    const footer = ['', '', '<strong>TOTAL</strong>', `<strong>${total}</strong>`];
    const meta = (poNo ? `P.O. No.: ${C.esc(poNo)} &nbsp;&middot;&nbsp; ` : '')
      + C.esc(periodLabel(from, to));
    const body = govHeader(officeLabel(type), 'SUMMARY OF SUPPLIES ISSUED', meta)
      + table('summary', ['Stock No.', 'Unit', 'Description', 'Total Qty Issued'], rows, footer)
      + signatures();
    return documentHtml('Summary of Supplies Issued', body);
  }

  function restock({ items, type, asOf }) {
    const rows = items.map((i, idx) => [
      idx + 1,
      C.esc(i.type),
      C.esc(i.category || ''),
      C.esc(i.name),
      C.esc(i.unit || ''),
      i.qty,
      i.reorder,
      suggestedQty(i),
      ''
    ]);
    const body = govHeader(officeLabel(type), 'RESTOCK / REQUISITION SUGGESTIONS',
      `As of: ${C.esc(fmtLongDate(asOf))}`)
      + table('restock',
        ['Stock No.', 'Type', 'Category', 'Description', 'Unit',
         'On Hand', 'Reorder Level', 'Suggested Order', 'Remarks'],
        rows)
      + signatures();
    return documentHtml('Restock Suggestions', body);
  }

  C.forms = { officeLabel, suggestedQty, physicalCount, ris, summary, restock };
})();
