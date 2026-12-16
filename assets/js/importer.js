/* =========================================================
   importer.js - read CSV/XLSX inventory forms from the clinic
   ========================================================= */
(function () {
  const C = window.CHO2;

  const TYPE_ALIASES = ['type', 'item type'];
  const CATEGORY_ALIASES = ['category', 'classification', 'class'];
  const NAME_ALIASES = [
    'description', 'item description', 'article description', 'particulars',
    'particular', 'item name', 'name', 'product', 'goods', 'pangalan', 'medicine'
  ];
  const ARTICLE_ALIASES = ['article'];
  const UNIT_ALIASES = ['unit of measure', 'uom', 'unit', 'units', 'measure'];
  const QTY_ALIASES = [
    'quantity', 'qty', 'on hand', 'per count', 'balance', 'issued', 'count', 'total qty'
  ];
  const EXPIRY_ALIASES = [
    'expiry', 'expiration', 'expiry date', 'expiration date', 'exp date',
    'valid until', 'best before'
  ];
  const SUPPLIER_ALIASES = ['supplier', 'vendor', 'distributor', 'source'];
  const REORDER_ALIASES = ['reorder', 'reorder level', 'reorder point', 'minimum', 'min stock'];
  const STOCKNO_ALIASES = [
    'stock no', 'stock number', 'stock #', 'item no', 'item number', 'no', 'number'
  ];
  const REMARKS_ALIASES = ['remarks', 'remark', 'notes', 'note', 'status'];
  const UNIT_COST_ALIASES = [
    'unit cost', 'unit value', 'unit price', 'cost', 'price', 'value'
  ];
  const TOTAL_COST_ALIASES = ['total cost', 'total amount', 'amount'];
  const COST_ALIASES = [...UNIT_COST_ALIASES, ...TOTAL_COST_ALIASES];
  const PACKUNIT_ALIASES = ['pack unit', 'packaging'];
  const UNITSPERPACK_ALIASES = ['units per pack'];

  function normalize(value) {
    return String(value == null ? '' : value)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function matches(text, aliases) {
    const padded = ' ' + text + ' ';
    return aliases.some((alias) => padded.indexOf(' ' + alias + ' ') !== -1);
  }

  function numericCount(row) {
    let n = 0;
    for (const cell of row) {
      const s = String(cell == null ? '' : cell).trim();
      if (s && /^[P\u20B1$]?\s*-?[\d,]+(\.\d+)?$/.test(s)) n++;
    }
    return n;
  }

  function nonEmptyCount(row) {
    let n = 0;
    for (const cell of row) {
      if (String(cell == null ? '' : cell).trim() !== '') n++;
    }
    return n;
  }

  function scoreRow(row) {
    let name = false;
    let unit = false;
    let qty = false;
    let score = 0;
    for (const cell of row) {
      const c = normalize(cell);
      if (!c) continue;
      if (matches(c, TYPE_ALIASES)) { score += 1; }
      else if (matches(c, NAME_ALIASES) || matches(c, ARTICLE_ALIASES)) { name = true; score += 1; }
      else if (matches(c, UNIT_ALIASES)) { unit = true; score += 1; }
      else if (matches(c, QTY_ALIASES)) { qty = true; score += 1; }
      else if (
        matches(c, EXPIRY_ALIASES) || matches(c, SUPPLIER_ALIASES) ||
        matches(c, CATEGORY_ALIASES) || matches(c, REORDER_ALIASES) ||
        matches(c, STOCKNO_ALIASES) || matches(c, REMARKS_ALIASES) || matches(c, COST_ALIASES)
      ) { score += 1; }
    }
    if (name) score += 3;
    if (qty) score += 2;
    if (unit) score += 1;
    return score;
  }

  function findHeaderRow(grid) {
    const limit = Math.min(grid.length, 40);
    let best = 0;
    let bestScore = -1;
    for (let i = 0; i < limit; i++) {
      const s = scoreRow(grid[i] || []);
      if (s > bestScore) { bestScore = s; best = i; }
    }
    return { row: best, score: bestScore };
  }

  function headerBlock(grid, headerRow) {
    const rows = [];
    let start = headerRow;
    for (let r = headerRow - 1; r >= 0 && headerRow - r <= 3; r--) {
      const row = grid[r] || [];
      if (nonEmptyCount(row) >= 2 && numericCount(row) < 2) start = r;
      else break;
    }
    for (let r = start; r <= headerRow; r++) rows.push(grid[r] || []);
    let last = headerRow;
    for (let r = headerRow + 1; r < grid.length && r <= headerRow + 2; r++) {
      const row = grid[r] || [];
      if (numericCount(row) < 2 && nonEmptyCount(row) >= 1 && scoreRow(row) > 0) { rows.push(row); last = r; }
      else break;
    }
    return { rows, last };
  }

  function looksLikeHeaderToken(value) {
    const n = normalize(value);
    return !n || /^\d+$/.test(n) || scoreRow([value]) > 0;
  }

  function findDataStart(grid, headerRow, cols) {
    const nameCol = cols.find((c) => c.field === 'name') || cols.find((c) => c.field === 'article');
    const qtyCols = cols.filter((c) => c.field === 'qty');
    const unitCol = cols.find((c) => c.field === 'unit');
    let r = headerRow + 1;
    for (; r < grid.length; r++) {
      const row = grid[r] || [];
      const nameVal = nameCol ? String(row[nameCol.index] == null ? '' : row[nameCol.index]).trim() : '';
      if (!nameVal || looksLikeHeaderToken(nameVal)) continue;
      if (/^(total|grand total|subtotal)\b/i.test(nameVal)) continue;
      const unitVal = unitCol ? String(row[unitCol.index] == null ? '' : row[unitCol.index]).trim() : '';
      const hasQty = qtyCols.some((c) => String(row[c.index] == null ? '' : row[c.index]).trim() !== '');
      if (unitVal || hasQty) return r;
    }
    return r;
  }

  function forwardFill(row) {
    const out = [];
    let last = '';
    for (let i = 0; i < row.length; i++) {
      const v = String(row[i] == null ? '' : row[i]).trim();
      if (v) last = v;
      out[i] = v || last;
    }
    return out;
  }

  function classifyColumn(label) {
    if (matches(label, UNITSPERPACK_ALIASES)) return 'unitsPerPack';
    if (matches(label, PACKUNIT_ALIASES)) return 'packUnit';
    if (matches(label, TYPE_ALIASES) && !matches(label, CATEGORY_ALIASES)) return 'type';
    if (matches(label, CATEGORY_ALIASES)) return 'category';
    if (matches(label, EXPIRY_ALIASES)) return 'expiry';
    if (matches(label, SUPPLIER_ALIASES)) return 'supplier';
    if (matches(label, REORDER_ALIASES)) return 'reorder';
    if (matches(label, ARTICLE_ALIASES)) return 'article';
    if (matches(label, STOCKNO_ALIASES) && !matches(label, QTY_ALIASES)) return 'stockNo';
    if (matches(label, TOTAL_COST_ALIASES) && !matches(label, QTY_ALIASES)) return 'totalCost';
    if (matches(label, UNIT_COST_ALIASES) && !matches(label, QTY_ALIASES)) return 'unitCost';
    if (matches(label, REMARKS_ALIASES)) return 'remarks';
    if (matches(label, QTY_ALIASES)) return 'qty';
    if (matches(label, NAME_ALIASES)) return 'name';
    if (matches(label, UNIT_ALIASES)) return 'unit';
    return null;
  }

  function buildColumns(grid, headerRow) {
    const block = headerBlock(grid, headerRow);
    const filled = block.rows.map((row) => (row === grid[headerRow] ? row : forwardFill(row)));
    const width = Math.max((grid[headerRow] || []).length, ...filled.map((r) => r.length), 1);
    const cols = [];
    for (let i = 0; i < width; i++) {
      const parts = filled
        .map((row) => String(row[i] == null ? '' : row[i]).trim())
        .filter(Boolean);
      const label = normalize(parts.join(' '));
      if (!label) continue;
      const headerCell = String((grid[headerRow] || [])[i] == null ? '' : (grid[headerRow] || [])[i]).trim();
      cols.push({ index: i, field: classifyColumn(label), label, headerCell });
    }
    return cols;
  }

  function detectForm(text) {
    const t = normalize(text);
    if (/physical count/.test(t) || /on hand per count/.test(t)) return 'physical';
    if (/summary of supplies/.test(t) || /materials issued/.test(t)) return 'summary';
    if (/requisition and issue slip/.test(t) || /issuance/.test(t)) return 'requisition';
    return 'generic';
  }

  function defaultType(text) {
    const t = normalize(text);
    if (/janitorial/.test(t)) return 'janitorial';
    if (/office/.test(t)) return 'office';
    if (/medicine|drug|pharma/.test(t)) return 'medicine';
    return 'supply';
  }

  function pickQtyColumn(cols, form) {
    const qtyCols = cols.filter((c) => c.field === 'qty');
    if (!qtyCols.length) return null;
    const byLabel = (re) => qtyCols.find((c) => re.test(c.label));
    if (form === 'physical') {
      return byLabel(/on hand/) || byLabel(/per count/) || byLabel(/balance/) || qtyCols[qtyCols.length - 1];
    }
    if (form === 'requisition') {
      return byLabel(/issuance/) || byLabel(/\bissued\b/) || qtyCols[qtyCols.length - 1];
    }
    if (form === 'summary') {
      return byLabel(/total\s+(qty|quantity)\s+issued/) || byLabel(/\btotal\b/) || qtyCols[qtyCols.length - 1];
    }
    return qtyCols.find((c) => /(^|\s)(quantity|qty)(\s|$)/.test(c.label) && !/requisition/.test(c.label))
      || qtyCols[qtyCols.length - 1];
  }

  function nameColumns(cols) {
    const desc = cols.filter((c) => c.field === 'name');
    const art = cols.filter((c) => c.field === 'article');
    const picked = [];
    if (art.length) picked.push(art[0]);
    if (desc.length) picked.push(desc[0]);
    return picked;
  }

  function toQty(value) {
    const n = parseFloat(String(value == null ? '' : value).replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? Math.max(0, Math.round(n)) : 0;
  }

  function toMoney(value) {
    const n = parseFloat(String(value == null ? '' : value).replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? Math.max(0, n) : 0;
  }

  function parseDate(value) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) return '';
    const iso = (y, m, d) => {
      if (!(y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return '';
      const pad = (n) => String(n).padStart(2, '0');
      return `${y}-${pad(m)}-${pad(d)}`;
    };
    let m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) return iso(+m[1], +m[2], +m[3]);
    m = raw.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/);
    if (m) {
      let a = +m[1];
      let b = +m[2];
      let y = +m[3];
      if (y < 100) y += 2000;
      let day;
      let mon;
      if (a > 12) { day = a; mon = b; }
      else if (b > 12) { mon = a; day = b; }
      else { day = a; mon = b; }
      return iso(y, mon, day);
    }
    m = raw.match(/^([A-Za-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})$/);
    if (m) {
      const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
      const mon = months.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
      return iso(+m[3], mon, +m[2]);
    }
    m = raw.match(/^([A-Za-z]{3,})\.?\s+(\d{4})$/);
    if (m) {
      const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
      const mon = months.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
      const lastDay = new Date(+m[2], mon, 0).getDate();
      return iso(+m[2], mon, lastDay);
    }
    const d = new Date(raw);
    return isNaN(d.getTime()) ? '' : iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  function buildRecords(grid, cols, dataStart, form, typeDefault) {
    const nameCols = nameColumns(cols);
    const qtyCol = pickQtyColumn(cols, form);
    const unitCol = cols.find((c) => c.field === 'unit');
    const typeCol = cols.find((c) => c.field === 'type');
    const catCol = cols.find((c) => c.field === 'category');
    const expCol = cols.find((c) => c.field === 'expiry');
    const supCol = cols.find((c) => c.field === 'supplier');
    const reoCol = cols.find((c) => c.field === 'reorder');
    const packCol = cols.find((c) => c.field === 'packUnit');
    const uppCol = cols.find((c) => c.field === 'unitsPerPack');
    const unitCostCol = cols.find((c) => c.field === 'unitCost');
    const totalCostCol = cols.find((c) => c.field === 'totalCost');

    const error = !nameCols.length
      ? 'No item description/name column was found.'
      : (!qtyCol ? 'No quantity column was found.' : '');

    const records = [];
    if (!error) {
      for (let r = dataStart; r < grid.length; r++) {
        const row = grid[r] || [];
        const name = nameCols
          .map((c) => String(row[c.index] == null ? '' : row[c.index]).trim())
          .filter(Boolean)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (!name) continue;
        if (/^(total|grand total|subtotal)\b/i.test(name)) continue;
        if (scoreRow(row) >= 3 && numericCount(row) < 2) continue;

        const rawQty = qtyCol ? row[qtyCol.index] : '';
        const unit = unitCol ? String(row[unitCol.index] == null ? '' : row[unitCol.index]).trim() : '';
        if (!unit && String(rawQty == null ? '' : rawQty).trim() === '') continue;

        const typeVal = typeCol
          ? String(row[typeCol.index] == null ? '' : row[typeCol.index]).trim().toLowerCase()
          : '';
        const type = ['medicine', 'supply', 'office', 'janitorial'].includes(typeVal)
          ? typeVal : typeDefault;
        const qty = toQty(rawQty);
        const rawUnitCost = unitCostCol ? row[unitCostCol.index] : '';
        const rawTotalCost = totalCostCol ? row[totalCostCol.index] : '';
        let unitCost = toMoney(rawUnitCost);
        if (!unitCost && rawTotalCost && qty > 0) unitCost = toMoney(rawTotalCost) / qty;
        unitCost = Math.round(unitCost * 100) / 100;

        records.push({
          type,
          name,
          cells: row,
          category: catCol ? String(row[catCol.index] == null ? '' : row[catCol.index]).trim() : '',
          qty,
          unitCost,
          unit: unit || 'pcs',
          packUnit: packCol ? String(row[packCol.index] == null ? '' : row[packCol.index]).trim() : '',
          unitsPerPack: uppCol
            ? (parseInt(String(row[uppCol.index] == null ? '' : row[uppCol.index]).replace(/[^0-9]/g, ''), 10) || 1)
            : 1,
          reorder: reoCol
            ? (parseInt(String(row[reoCol.index] == null ? '' : row[reoCol.index]).replace(/[^0-9]/g, ''), 10) || 0)
            : 0,
          expiry: expCol ? parseDate(row[expCol.index]) : '',
          supplier: supCol ? String(row[supCol.index] == null ? '' : row[supCol.index]).trim() : ''
        });
      }
    }
    return { records, nameCols, qtyCol, unitCol, error };
  }

  function extractDocNo(grid, headerRow) {
    const limit = Math.min(grid.length, Math.max(headerRow + 1, 15));
    for (let i = 0; i < limit; i++) {
      for (const cell of grid[i] || []) {
        const m = String(cell == null ? '' : cell)
          .match(/P\.?O\.?\s*(?:No\.?|Number)?\s*[:#]?\s*([A-Z0-9][A-Z0-9\-/]{3,})/i);
        if (m) return m[1].toUpperCase();
      }
    }
    return '';
  }

  function parseGrid(grid, sheetName, fileName) {
    if (!grid || !grid.length) throw new Error('The file is empty.');
    const found = findHeaderRow(grid);
    const headerRow = found.row;
    const cols = buildColumns(grid, headerRow);
    const headText = grid.slice(0, Math.max(headerRow + 1, 10)).flat().join(' ');
    const form = detectForm(headText);
    const typeDefault = defaultType([fileName || '', sheetName || '', headText].join(' '));
    const dataStart = findDataStart(grid, headerRow, cols);
    const built = buildRecords(grid, cols, dataStart, form, typeDefault);
    const docNo = extractDocNo(grid, headerRow);
    if (docNo) built.records.forEach((r) => { r.poNo = docNo; });
    const qtyCandidates = cols
      .filter((c) => c.field === 'qty')
      .map((c) => ({ index: c.index, label: c.label, headerCell: c.headerCell }));
    const fields = Array.from(new Set(cols.map((c) => c.field).filter(Boolean)));
    return {
      records: built.records,
      nameCols: built.nameCols,
      qtyCol: built.qtyCol,
      qtyCandidates,
      fields,
      hasTypeColumn: cols.some((c) => c.field === 'type'),
      unitCol: built.unitCol,
      error: built.error,
      form,
      typeDefault,
      docNo,
      headerRow: headerRow + 1,
      totalRows: grid.length,
      sheetName: sheetName || '',
      fileName: fileName || ''
    };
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

  async function readXlsx(file) {
    if (typeof XLSX === 'undefined') throw new Error('Excel reader did not load.');
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const sheetName = wb.SheetNames[0];
    const sheet = wb.Sheets[sheetName];
    const grid = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
    return {
      grid: grid.map((row) => (row || []).map((c) => String(c == null ? '' : c))),
      sheetName: sheetName || ''
    };
  }

  async function readGrid(file) {
    const name = (file && file.name ? file.name : '').toLowerCase();
    if (/\.(xlsx|xlsm|xls)$/.test(name)) return readXlsx(file);
    const text = await file.text();
    return { grid: parseCSV(text), sheetName: '' };
  }

  async function parseFile(file) {
    const read = await readGrid(file);
    return parseGrid(read.grid, read.sheetName, file && file.name ? file.name : '');
  }

  C.importer = { parseFile, parseGrid, parseCSV, parseDate, toQty };
})();
