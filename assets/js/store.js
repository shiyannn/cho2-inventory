
(function () {
  const C = window.CHO2;
  const sb = () => C.supabase;

  let cache = { items: [], suppliers: [], log: [] };
  let readyPromise = null;
  let loaded = false;

  const fmt = (iso) => iso ? new Date(iso).toLocaleString() : '';
  const get = () => cache;

  const toItem = (r) => ({
    id: r.id,
    type: r.type,
    name: r.name,
    category: r.category || '',
    po: r.po_no || '',
    unitCost: Number(r.unit_cost) || 0,
    unit: r.unit || 'pcs',
    packUnit: r.pack_unit || '',
    unitsPerPack: Math.max(1, parseInt(r.units_per_pack, 10) || 1),
    qty: r.quantity,
    reorder: r.reorder_level,
    expiry: r.expiry_date || '',
    supplier: r.supplier_id || ''
  });

  const toSupplier = (r) => ({
    id: r.id,
    name: r.name,
    contact: r.contact_person || '',
    phone: r.phone || '',
    email: r.email || ''
  });

  async function fetchAll() {
    if (!sb()) throw new Error('Supabase client did not load.');

    const [items, suppliers, movements, audit, profiles] = await Promise.all([
      sb().from('items').select('*').is('deleted_at', null).order('name'),
      sb().from('suppliers').select('*').is('deleted_at', null).order('name'),
      sb().from('stock_movements').select('*').order('created_at', { ascending: false }).limit(500),
      sb().from('audit_log').select('*').order('created_at', { ascending: false }).limit(500),
      sb().from('profiles').select('id, full_name')
    ]);

    [items, suppliers, movements, audit, profiles].forEach((res) => {
      if (res.error) throw res.error;
    });

    const nameById = new Map((profiles.data || []).map((p) => [p.id, p.full_name]));
    const nameOf = (id) => (id ? (nameById.get(id) || 'Staff') : '—');

    const itemRows = items.data.map(toItem);
    const byId = new Map(itemRows.map((i) => [i.id, i]));

    const movementLog = movements.data.map((m) => {
      const item = byId.get(m.item_id);
      const name = item ? item.name : 'Item';
      const unit = item ? item.unit : '';
      return {
        id: m.id,
        t: fmt(m.created_at),
        at: m.created_at,
        date: m.occurred_on,
        action: m.direction === 'in' ? 'Stock In' : 'Stock Out',
        detail: `${name} ×${m.quantity}${unit ? ' ' + unit : ''} on ${m.occurred_on}`
          + (m.reason ? ' — ' + m.reason : '')
          + (m.remarks ? ' — ' + m.remarks : ''),
        item: m.item_id,
        by: m.created_by,
        actor: nameOf(m.created_by),
        n: m.quantity,
        dir: m.direction,
        reason: m.reason || '',
        lot: m.lot_no || '',
        undone: m.reversed
      };
    });

    const stockActions = ['Stock In', 'Stock Out', 'Undo Stock In', 'Undo Stock Out'];
    const auditLog = audit.data
      .filter((a) => !stockActions.includes(a.action))
      .map((a) => ({
        id: a.id,
        t: fmt(a.created_at),
        at: a.created_at,
        action: a.action,
        detail: a.detail || '',
        item: a.item_id,
        by: a.actor,
        actor: nameOf(a.actor)
      }));

    const log = [...movementLog, ...auditLog]
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
      .slice(0, 500);

    cache = { items: itemRows, suppliers: suppliers.data.map(toSupplier), log };
    loaded = true;
    return cache;
  }

  function invalidate() {
    readyPromise = null;
  }

  function reset() {
    cache = { items: [], suppliers: [], log: [] };
    readyPromise = null;
    loaded = false;
  }

  const isLoaded = () => loaded;

  function ready() {
    if (!readyPromise) {
      readyPromise = fetchAll().catch((err) => {
        readyPromise = null;
        throw err;
      });
    }
    return readyPromise;
  }

  async function reload() {
    invalidate();
    return ready();
  }

  let channel = null;
  const watched = ['items', 'suppliers', 'stock_movements'];

  function subscribe(onChange) {
    if (!sb() || channel) return;
    channel = sb().channel('inventory-realtime');
    watched.forEach((table) => {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, onChange);
    });
    channel.subscribe();
  }

  function unsubscribe() {
    if (channel && sb()) sb().removeChannel(channel);
    channel = null;
  }

  const supplierName = (id) => (cache.suppliers.find((s) => s.id === id) || {}).name || '—';

  async function writeAudit(action, detail, itemId) {
    try {
      await sb().from('audit_log').insert({
        actor: C.auth && C.auth.user ? C.auth.user.id : null,
        action,
        detail: detail || null,
        item_id: itemId || null
      });
    } catch (err) {
      console.warn('audit_log write failed:', err);
    }
  }

  /* ---- items ---- */
  async function saveItem(data, type) {
    if (!sb()) return { error: 'Supabase client did not load.' };

    const name = String(data.name || '').trim();
    if (!name) return { error: 'Name is required.' };

    const unit = String(data.unit || 'pcs').trim() || 'pcs';
    const packUnit = String(data.packUnit || '').trim() || null;
    const unitsPerPack = Math.max(1, parseInt(data.unitsPerPack, 10) || 1);
    const reorder = Math.max(0, parseInt(data.reorder, 10) || 0);
    const expiry = data.expiry || null;
    const supplier = data.supplier || null;
    const category = String(data.category || '').trim() || null;
    const poNo = String(data.poNo || '').trim() || null;
    const unitCost = Math.max(0, parseFloat(data.unitCost) || 0);
    const wanted = Math.max(0, parseInt(data.qty, 10) || 0);

    const clash = cache.items.find((i) =>
      (!data.id || i.id !== data.id) &&
      i.type === type && i.name.trim().toLowerCase() === name.toLowerCase());
    if (clash) return { error: `An item named "${clash.name}" already exists.` };

    if (data.id) {
      const existing = cache.items.find((i) => i.id === data.id);
      const baseline = (data.originalQty !== undefined && data.originalQty !== '')
        ? parseInt(data.originalQty, 10)
        : (existing ? existing.qty : wanted);

      if (!isNaN(baseline) && wanted !== baseline) {
        const adjust = await sb().rpc('set_item_quantity', {
          p_item_id: data.id,
          p_target: wanted,
          p_remarks: 'Manual quantity adjustment'
        });
        if (adjust.error) {
          if (!/could not find the function|schema cache|does not exist/i.test(adjust.error.message)) {
            return { error: adjust.error.message };
          }
          const delta = wanted - (existing ? existing.qty : 0);
          if (delta !== 0) {
            const move = await sb().rpc('record_stock_movement', {
              p_item_id: data.id,
              p_direction: delta > 0 ? 'in' : 'out',
              p_quantity: Math.abs(delta),
              p_occurred_on: C.today(),
              p_remarks: 'Manual quantity adjustment',
              p_expiry: null,
              p_lot: null,
              p_reason: 'correction'
            });
            if (move.error) return { error: move.error.message };
          }
        }
      }

      const res = await sb().rpc('update_item_details', {
        p_item_id: data.id,
        p_name: name,
        p_category: category,
        p_unit: unit,
        p_pack_unit: packUnit,
        p_units_per_pack: unitsPerPack,
        p_reorder: reorder,
        p_expiry: expiry,
        p_supplier_id: supplier,
        p_po_no: poNo,
        p_unit_cost: unitCost
      });
      if (res.error) return { error: res.error.message };
      // 'Edit Item' is recorded by the update_item_details RPC
    } else {
      const { error } = await sb().rpc('create_item_with_stock', {
        p_type: type,
        p_name: name,
        p_category: category,
        p_unit: unit,
        p_pack_unit: packUnit,
        p_units_per_pack: unitsPerPack,
        p_reorder: reorder,
        p_quantity: wanted,
        p_occurred_on: C.today(),
        p_remarks: 'Added via item form',
        p_expiry: expiry,
        p_lot: null,
        p_reason: 'opening',
        p_supplier_id: supplier,
        p_po_no: poNo,
        p_unit_cost: unitCost
      });
      if (error) return { error: error.message };
    }

    await reload();
    return { ok: true };
  }

  async function deleteItem(id) {
    if (!sb()) return { error: 'Supabase client did not load.' };
    const item = cache.items.find((i) => i.id === id);
    const { error } = await sb()
      .from('items')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id);
    if (error) return { error: error.message };
    await writeAudit('Delete Item', item ? item.name : '', id);
    await reload();
    return { ok: true };
  }

  /* ---- stock movement ---- */
  async function moveStock(data, dir) {
    if (!sb()) return { error: 'Supabase client did not load.' };

    let qty = parseInt(data.qty, 10) || 0;
    if (qty <= 0) return { error: 'Enter a quantity greater than 0.' };

    let itemId = data.itemId || '';
    const typed = String(data.item || '').trim();
    if (!itemId && typed) {
      const match = cache.items.find((i) => i.name.trim().toLowerCase() === typed.toLowerCase());
      if (match) itemId = match.id;
    }
    if (!itemId) return { error: 'Select an existing item.' };

    const matched = cache.items.find((i) => i.id === itemId);
    if (String(data.qtyMode) === 'pack') {
      const perPack = matched && matched.unitsPerPack > 0 ? matched.unitsPerPack : 1;
      qty = qty * perPack;
    }

    const reason = data.reason || (dir === 'in' ? 'delivery' : 'dispensed');
    const lot = String(data.lot || '').trim() || null;

    const res = await sb().rpc('record_stock_movement', {
      p_item_id: itemId,
      p_direction: dir,
      p_quantity: qty,
      p_occurred_on: data.date || C.today(),
      p_remarks: data.remarks || null,
      p_expiry: dir === 'in' && data.expiry ? data.expiry : null,
      p_lot: dir === 'in' ? lot : null,
      p_reason: reason
    });
    if (res.error) return { error: res.error.message };
    await reload();
    return { ok: true };
  }

  async function undoLog(id) {
    if (!sb()) return { error: 'Supabase client did not load.' };
    const res = await sb().rpc('undo_stock_movement', { p_movement_id: id });
    if (res.error) return { error: res.error.message };
    await reload();
    return { ok: true };
  }

  async function reconcile(itemId, counted, remarks, silent) {
    if (!sb()) return { error: 'Supabase client did not load.' };
    const n = parseInt(counted, 10);
    if (isNaN(n) || n < 0) return { error: 'Enter a counted quantity of 0 or more.' };
    const res = await sb().rpc('reconcile_stock', {
      p_item_id: itemId,
      p_counted: n,
      p_remarks: remarks || null
    });
    if (res.error) return { error: res.error.message };
    if (!silent) await reload();
    return { ok: true };
  }

  async function fetchItemHistory(itemId) {
    if (!sb()) return { error: 'Supabase client did not load.' };
    const item = cache.items.find((i) => i.id === itemId);
    if (!item) return { error: 'Item not found.' };

    const { data, error } = await sb()
      .from('stock_movements')
      .select('*')
      .eq('item_id', itemId)
      .order('occurred_on', { ascending: true })
      .order('created_at', { ascending: true });
    if (error) return { error: error.message };

    const actors = new Map();
    cache.log.forEach((l) => { if (l.by && l.actor) actors.set(l.by, l.actor); });

    let net = 0;
    const rows = (data || []).map((m) => {
      const signed = m.direction === 'in' ? m.quantity : -m.quantity;
      const effect = m.reversed ? 0 : signed;
      net += effect;
      return {
        id: m.id,
        date: m.occurred_on,
        direction: m.direction,
        signed,
        effect,
        qty: m.quantity,
        reason: m.reason || '',
        lot: m.lot_no || '',
        remarks: m.remarks || '',
        by: m.created_by,
        actor: actors.get(m.created_by) || 'Staff',
        reversed: m.reversed,
        at: m.created_at
      };
    });

    const opening = item.qty - net;
    let running = opening;
    rows.forEach((r) => { running += r.effect; r.balance = running; });

    return { item, opening, rows };
  }

  async function fetchMovements(from, to) {
    if (!sb()) return { error: 'Supabase client did not load.' };
    const { data, error } = await sb()
      .from('stock_movements')
      .select('item_id, direction, quantity, occurred_on, remarks, reason, reversed, items(name, unit, category, po_no, type)')
      .eq('reversed', false)
      .eq('direction', 'out')
      .gte('occurred_on', from)
      .lte('occurred_on', to)
      .order('occurred_on', { ascending: true });
    if (error) return { error: error.message };
    const rows = (data || []).map((m) => {
      const item = m.items || {};
      return {
        itemId: m.item_id,
        name: item.name || 'Item',
        unit: item.unit || '',
        category: item.category || '',
        po: item.po_no || '',
        type: item.type || '',
        qty: m.quantity,
        reason: m.reason || '',
        remarks: m.remarks || '',
        date: m.occurred_on
      };
    });
    return { rows };
  }

  /* ---- suppliers ---- */
  async function saveSupplier(data) {
    if (!sb()) return { error: 'Supabase client did not load.' };
    const name = String(data.name || '').trim();
    if (!name) return { error: 'Name is required.' };

    const clash = cache.suppliers.find((s) =>
      (!data.id || s.id !== data.id) && s.name.trim().toLowerCase() === name.toLowerCase());
    if (clash) return { error: `A supplier named "${clash.name}" already exists.` };

    const fields = {
      name,
      contact_person: data.contact || null,
      phone: data.phone || null,
      email: data.email || null
    };

    if (data.id) {
      const { error } = await sb().from('suppliers').update(fields).eq('id', data.id);
      if (error) return { error: error.message };
      await writeAudit('Edit Supplier', name, null);
    } else {
      const { error } = await sb().from('suppliers').insert(fields);
      if (error) return { error: error.message };
      await writeAudit('Add Supplier', name, null);
    }

    await reload();
    return { ok: true };
  }

  async function deleteSupplier(id) {
    if (!sb()) return { error: 'Supabase client did not load.' };
    const supplier = cache.suppliers.find((s) => s.id === id);
    const stamp = new Date().toISOString();

    const { error } = await sb().from('suppliers').update({ deleted_at: stamp }).eq('id', id);
    if (error) return { error: error.message };

    await sb().from('items').update({ supplier_id: null }).eq('supplier_id', id);
    await writeAudit('Delete Supplier', supplier ? supplier.name : '', null);
    await reload();
    return { ok: true };
  }

  /* ---- CSV / Excel import ---- */
  async function importItems(records, opts) {
    const mode = (opts && opts.qtyMode) || 'set';
    const fields = opts && opts.fields ? opts.fields : null;
    const remarks = (opts && opts.remarks) || 'Import';
    if (!sb()) return { error: 'Supabase client did not load.' };
    try {
      await reload();
      const supplierMap = new Map(cache.suppliers.map((s) => [s.name.trim().toLowerCase(), s]));
      const normName = (n) => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
      const keyOf = (t, n) => t + '|' + normName(n);
      const itemsByKey = new Map(cache.items.map((i) => [keyOf(i.type, i.name), i]));
      const itemsByName = new Map();
      cache.items.forEach((i) => {
        const k = normName(i.name);
        if (!itemsByName.has(k)) itemsByName.set(k, i);
      });
      let added = 0;
      let updated = 0;
      let issued = 0;
      let skipped = 0;
      let warning = '';

      for (const r of records) {
        const name = String(r.name || '').trim();
        if (!name) continue;

        const type = ['medicine', 'supply', 'office', 'janitorial'].includes(String(r.type || '').toLowerCase())
          ? String(r.type).toLowerCase()
          : 'medicine';
        const qty = Math.max(0, parseInt(r.qty, 10) || 0);
        const reorder = Math.max(0, parseInt(r.reorder, 10) || 0);
        const unit = r.unit || 'pcs';
        const packUnit = String(r.packUnit || '').trim() || null;
        const unitsPerPack = Math.max(1, parseInt(r.unitsPerPack, 10) || 1);
        const category = r.category || null;
        const expiry = r.expiry || null;
        const key = keyOf(type, name);
        const provided = (field) => (fields
          ? fields.has(field)
          : Object.prototype.hasOwnProperty.call(r, field));

        let supplierId = null;
        const supName = String(r.supplier || '').trim();
        if (supName) {
          const sk = supName.toLowerCase();
          let sup = supplierMap.get(sk);
          if (!sup) {
            const { data: row, error } = await sb()
              .from('suppliers')
              .insert({ name: supName })
              .select()
              .single();
            if (error) throw error;
            sup = toSupplier(row);
            supplierMap.set(sk, sup);
          }
          supplierId = sup.id;
        }

        let existing = itemsByKey.get(key);
        if (!existing && fields && !fields.has('type')) {
          existing = itemsByName.get(normName(name));
        }
        const isNew = !existing;

        if (isNew) {
          const { data: created, error } = await sb().rpc('create_item_with_stock', {
            p_type: type,
            p_name: name,
            p_category: category,
            p_unit: unit,
            p_pack_unit: packUnit,
            p_units_per_pack: unitsPerPack,
            p_reorder: reorder,
            p_quantity: mode === 'set' ? qty : 0,
            p_occurred_on: C.today(),
            p_remarks: remarks,
            p_expiry: expiry,
            p_lot: null,
            p_reason: mode === 'out' ? 'catalog' : 'opening',
            p_supplier_id: supplierId,
            p_po_no: r.poNo || null,
            p_unit_cost: Math.max(0, Number(r.unitCost) || 0)
          });
          if (error) throw error;
          existing = {
            id: created ? created.id : null,
            type,
            name,
            unit,
            qty: mode === 'set' ? qty : 0
          };
          itemsByKey.set(key, existing);
          itemsByName.set(normName(name), existing);
          added++;
        } else {
          const patch = {};
          if (provided('type')) patch.type = type;
          if (provided('category')) patch.category = category;
          if (provided('unit')) patch.unit = unit;
          if (provided('packUnit')) patch.pack_unit = packUnit;
          if (provided('unitsPerPack')) patch.units_per_pack = unitsPerPack;
          if (provided('reorder')) patch.reorder_level = reorder;
          if (provided('expiry')) patch.expiry_date = expiry;
          if (provided('supplier')) patch.supplier_id = supplierId;
          if (Number(r.unitCost) > 0) patch.unit_cost = Number(r.unitCost);
          if (r.poNo) patch.po_no = r.poNo;
          if (Object.keys(patch).length) {
            const { error } = await sb().from('items').update(patch).eq('id', existing.id);
            if (error) throw error;
          }
          updated++;
        }

        if (mode === 'set' && !isNew && qty !== existing.qty) {
          const delta = qty - existing.qty;
          const res = await sb().rpc('record_stock_movement', {
            p_item_id: existing.id,
            p_direction: delta > 0 ? 'in' : 'out',
            p_quantity: Math.abs(delta),
            p_occurred_on: C.today(),
            p_remarks: remarks,
            p_expiry: null,
            p_lot: null,
            p_reason: 'physical count'
          });
          if (res.error) throw res.error;
          existing.qty = qty;
        }

        if (mode === 'out' && qty > 0) {
          if (isNew || existing.qty <= 0 || !existing.id) {
            skipped++;
          } else {
            const res = await sb().rpc('record_stock_movement', {
              p_item_id: existing.id,
              p_direction: 'out',
              p_quantity: qty,
              p_occurred_on: C.today(),
              p_remarks: remarks,
              p_expiry: null,
              p_lot: null,
              p_reason: 'issued'
            });
            if (res.error) {
              skipped++;
              warning = warning || res.error.message;
            } else {
              existing.qty = Math.max(0, existing.qty - qty);
              issued++;
            }
          }
        }
      }

      const detail = `${added} added, ${updated} updated`
        + (issued ? `, ${issued} issued` : '')
        + (skipped ? `, ${skipped} skipped` : '');
      await writeAudit('Import', detail, null);
      await reload();
      return { added, updated, issued, skipped, warning };
    } catch (err) {
      return { error: err.message || String(err) };
    }
  }

  C.store = {
    get,
    ready,
    isLoaded,
    invalidate,
    reset,
    reload,
    subscribe,
    unsubscribe,
    supplierName,
    saveItem,
    deleteItem,
    moveStock,
    undoLog,
    reconcile,
    fetchItemHistory,
    fetchMovements,
    saveSupplier,
    deleteSupplier,
    importItems
  };
})();
