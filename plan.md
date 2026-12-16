# CHO II Inventory — Implementation Plan

This document covers (1) the frontend file-structure refactor that is now in place, and
(2) the plan to move from browser `localStorage` to a real backend on **Supabase**.

---

## 1. Current state

### 1.1 File structure (after refactor)

```
meds system/
├─ index.html                 # markup only, loads CSS + JS
├─ plan.md                    # this file
└─ assets/
   ├─ css/
   │  └─ styles.css           # design tokens + all styles
   ├─ img/
   │  └─ favicon.svg
   └─ js/
      ├─ config.js            # constants, PAGES, shared namespace
      ├─ utils.js             # esc, uid, dates, toast, confirm
      ├─ store.js             # DATA LAYER (localStorage today, Supabase later)
      ├─ ui.js                # table/badge/card/panel builders
      ├─ views.js             # one render function per screen
      └─ app.js               # nav, event handlers, boot
```

Scripts are **classic** (not ES modules) so the app still works when opened directly
from `file://`. They are loaded with `defer` in dependency order:
`config → utils → store → ui → views → app`.

> When Supabase is added the app must be served over `http(s)` (Supabase Auth + CORS do
> not work from `file://`). Any static host works (Netlify, Vercel, GitHub Pages,
> Cloudflare Pages, Supabase Hosting).

### 1.2 Data layer seam (important)

`assets/js/store.js` is the only file that knows where data lives. Everything else talks
to `CHO2.store.*`. This is the single place to swap for the backend.

Current in-memory shape (also the localStorage JSON):

```js
{
  items: [
    { id, type: 'medicine'|'supply'|'office', name, category, unit,
      qty, reorder, expiry, supplier }
  ],
  suppliers: [ { id, name, contact, phone } ],
  log: [ { id, t, action, detail, item?, n?, dir?, undone? } ]
}
```

---

## 2. Backend choice: Supabase

Use Supabase for **Postgres + Auth + Row Level Security + Realtime + Storage**.

Why it fits this app:
- Relational data (items ↔ suppliers ↔ movements ↔ audit) maps cleanly to Postgres.
- Built-in email/password auth and per-row policies — no separate API server needed.
- Realtime lets the dashboard update when another staff member records stock.
- Atomic stock updates can live in a Postgres function (no race conditions).
- Free tier is enough for a single clinic; scales if more CHO sites are added.

**Do not** put the `service_role` key in the browser. Only the public `anon` key ships to
the client; RLS is the security boundary.

---

## 3. Data model (Postgres / Supabase SQL)

Run in the Supabase SQL editor, in this order.

### 3.1 Types

```sql
create extension if not exists "pgcrypto";

create type item_type          as enum ('medicine', 'supply', 'office');
create type movement_direction as enum ('in', 'out');
create type app_role           as enum ('admin', 'staff');
```

### 3.2 Tables

```sql
-- Staff profiles, one row per auth user
create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  full_name   text,
  role        app_role not null default 'staff',
  created_at  timestamptz not null default now()
);

create table public.suppliers (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  contact_person text,
  phone          text,
  email          text,
  created_at     timestamptz not null default now()
);

create table public.items (
  id            uuid primary key default gen_random_uuid(),
  type          item_type not null,
  name          text not null,
  category      text,
  unit          text not null default 'pcs',
  quantity      integer not null default 0 check (quantity >= 0),
  reorder_level integer not null default 0 check (reorder_level >= 0),
  expiry_date   date,
  supplier_id   uuid references public.suppliers(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index on public.items (type);
create index on public.items (supplier_id);
create index on public.items (expiry_date);

-- Source of truth for every stock change
create table public.stock_movements (
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid not null references public.items(id) on delete cascade,
  direction   movement_direction not null,
  quantity    integer not null check (quantity > 0),
  occurred_on date not null default current_date,
  remarks     text,
  created_by  uuid references public.profiles(id),
  created_at  timestamptz not null default now()
);

create index on public.stock_movements (item_id);
create index on public.stock_movements (occurred_on);

-- Replaces the localStorage "log"
create table public.audit_log (
  id         bigint generated always as identity primary key,
  actor      uuid references public.profiles(id),
  action     text not null,
  detail     text,
  item_id    uuid references public.items(id) on delete set null,
  created_at timestamptz not null default now()
);
```

### 3.3 Atomic stock movement (RPC)

`items.quantity` is a fast-read column kept in sync inside one transaction with a row
lock, so two staff issuing stock at once cannot oversell.

```sql
create or replace function public.record_stock_movement(
  p_item_id     uuid,
  p_direction   movement_direction,
  p_quantity    integer,
  p_occurred_on date,
  p_remarks     text default null,
  p_expiry      date default null
) returns public.items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.items;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Quantity must be positive';
  end if;

  select * into v_item from public.items where id = p_item_id for update;
  if not found then
    raise exception 'Item not found';
  end if;

  if p_direction = 'out' and p_quantity > v_item.quantity then
    raise exception 'Only % % available', v_item.quantity, v_item.unit;
  end if;

  update public.items
     set quantity    = quantity + case when p_direction = 'in' then p_quantity else -p_quantity end,
         expiry_date = case when p_direction = 'in' and p_expiry is not null then p_expiry else expiry_date end,
         updated_at  = now()
   where id = p_item_id
   returning * into v_item;

  insert into public.stock_movements (item_id, direction, quantity, occurred_on, remarks, created_by)
  values (p_item_id, p_direction, p_quantity, p_occurred_on, p_remarks, auth.uid());

  insert into public.audit_log (actor, action, detail, item_id)
  values (auth.uid(),
          case when p_direction = 'in' then 'Stock In' else 'Stock Out' end,
          format('%s ×%s on %s', v_item.name, p_quantity, p_occurred_on),
          p_item_id);

  return v_item;
end;
$$;
```

The "Undo" action becomes a second RPC (or a guarded `record_stock_movement` in reverse)
that also marks the movement as reversed. Add `reversed boolean default false` to
`stock_movements` when implementing undo.

### 3.4 Timestamps trigger

```sql
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger items_touch
before update on public.items
for each row execute function public.touch_updated_at();
```

---

## 4. Auth & roles

- Supabase **Auth → Email** (password or magic link). Disable public sign-up; admins
  invite staff, or create users in the dashboard.
- On sign-up, create the `profiles` row via a trigger:

```sql
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.email));
  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();
```

- Roles: **admin** (manage items, suppliers, staff, deletes) and **staff** (read + record
  stock movements). Promote the first user manually:

```sql
update public.profiles set role = 'admin' where id = '<your-user-uuid>';
```

---

## 5. Row Level Security (RLS)

Enable RLS on every table, then add policies.

```sql
alter table public.profiles        enable row level security;
alter table public.suppliers       enable row level security;
alter table public.items           enable row level security;
alter table public.stock_movements enable row level security;
alter table public.audit_log       enable row level security;

-- helper used by policies
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  );
$$;
```

Representative policies (extend as needed):

```sql
-- profiles: read own, admins read all; users edit their own name
create policy profiles_read on public.profiles
  for select using (id = auth.uid() or public.is_admin());
create policy profiles_self_update on public.profiles
  for update using (id = auth.uid()) with check (id = auth.uid());

-- suppliers: any signed-in user reads; only admins write
create policy suppliers_read on public.suppliers
  for select using (auth.role() = 'authenticated');
create policy suppliers_write on public.suppliers
  for all using (public.is_admin()) with check (public.is_admin());

-- items: read for staff, write for admins
create policy items_read on public.items
  for select using (auth.role() = 'authenticated');
create policy items_write on public.items
  for all using (public.is_admin()) with check (public.is_admin());

-- movements & audit: read-only from the client (writes go through the RPC)
create policy movements_read on public.stock_movements
  for select using (auth.role() = 'authenticated');
create policy audit_read on public.audit_log
  for select using (auth.role() = 'authenticated');
```

Because `record_stock_movement` is `security definer`, it can write even though the
client has no insert policy on `stock_movements` / `audit_log`.

---

## 6. Frontend migration

The frontend stays vanilla JS; only `store.js` and the render pipeline change.

### 6.1 Add the client

`index.html` (before the app scripts):

```html
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
<script defer src="assets/js/supabase.js"></script>
<script defer src="assets/js/config.js"></script>
<!-- ...rest as today... -->
```

`assets/js/supabase.js`:

```js
window.CHO2 = window.CHO2 || {};
CHO2.supabase = window.supabase.createClient(
  'https://YOUR-PROJECT.supabase.co',
  'YOUR-PUBLIC-ANON-KEY'
);
```

Keep the URL/anon key in this one file (or inject at deploy time). They are public;
never add the `service_role` key.

### 6.2 Make the store async

Every method in `store.js` becomes `async` and talks to Supabase instead of localStorage:

| Today (`localStorage`)        | Supabase                                              |
|-------------------------------|-------------------------------------------------------|
| `state.items`                 | `supabase.from('items').select('*')`                  |
| `state.suppliers`             | `supabase.from('suppliers').select('*')`              |
| `state.log`                   | `supabase.from('audit_log').select('*').order(...)`   |
| `saveItem()`                  | `insert` / `update` on `items`                        |
| `deleteItem()`                | `delete` on `items`                                   |
| `moveStock()`                 | `supabase.rpc('record_stock_movement', {...})`        |
| `addSupplier/deleteSupplier`  | `insert` / `delete` on `suppliers`                    |
| `clearAll()`                  | admin-only bulk delete (or remove the feature)        |

Recommended pattern: a small cache + `loadAll()`.

```js
let cache = { items: [], suppliers: [], log: [] };
async function loadAll() {
  const [items, suppliers, log] = await Promise.all([
    sb.from('items').select('*').order('name'),
    sb.from('suppliers').select('*').order('name'),
    sb.from('audit_log').select('*').order('created_at', { ascending: false }).limit(500)
  ]);
  if (items.error) throw items.error;
  cache = {
    items: items.data.map(toItem),
    suppliers: suppliers.data.map(toSupplier),
    log: log.data.map(toLog)
  };
  return cache;
}
```

Add a `toItem`/`toSupplier`/`toLog` mapper so view code can keep its current field names
(`qty`, `reorder`, `contact`, `phone`, `t`, `detail`, …). This keeps `views.js` mostly
unchanged.

### 6.3 Async render pipeline

`go()` becomes async and shows a loading state:

```js
async function go(view) {
  if (view !== cur) CHO2.q = '';
  cur = view;
  document.querySelector('#title').textContent = CHO2.PAGES[view][0];
  document.querySelector('#subtitle').textContent = CHO2.PAGES[view][1];
  document.querySelector('#view').innerHTML = CHO2.skeleton();
  try {
    await CHO2.store.ready();           // loadAll() once, then cache
    document.querySelector('#view').innerHTML = CHO2.views[view]();
  } catch (err) {
    document.querySelector('#view').innerHTML = CHO2.errorState(err.message);
  }
}
```

Add two small helpers in `ui.js`: `skeleton()` and `errorState(message)` (and matching
CSS). Mutating handlers `await` the store call, then `go(cur)`:

```js
async function moveStock(event, dir) {
  event.preventDefault();
  const result = await CHO2.store.moveStock(Object.fromEntries(new FormData(event.target)), dir);
  if (result.error) return CHO2.toast(result.error);
  await go(cur);
}
```

### 6.4 Loading / empty / error states

- Loading: 2–3 skeleton rows in the table area (no layout shift).
- Empty: keep the existing "Nothing to show yet." plus the "Get started" panel.
- Error: inline banner with a Retry button; toast for action failures.

---

## 7. Realtime (optional, phase 4)

```js
CHO2.supabase
  .channel('inventory')
  .on('postgres_changes', { event: '*', schema: 'public', table: 'items' },
      () => CHO2.store.invalidate().then(() => go(cur)))
  .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'stock_movements' },
      () => CHO2.store.invalidate().then(() => go(cur)))
  .subscribe();
```

Enable Realtime on `items` and `stock_movements` in the Supabase dashboard.

---

## 8. Storage (optional)

For delivery receipts / prescriptions: create a private `receipts` bucket, store the path
on `stock_movements`, and gate access with storage policies tied to authenticated users.
Not required for v1.

---

## 9. Reporting & export

- Keep CSV export client-side (current `exportCSV`), fed from the cache.
- For larger reports, add SQL views (e.g. `low_stock`, `expiring_soon`,
  `stock_on_hand`) and query those.
- Audit trail: read from `audit_log` (last 500), or a filtered page.

---

## 10. Phased rollout

| Phase | Scope | Definition of done |
|-------|-------|--------------------|
| 0 | **Frontend refactor** (this change) | App runs from the new file structure; all views/CRUD/undo work; `node --check` passes. |
| 1 | Supabase project + schema + RLS | Tables and policies created; RLS verified from SQL editor. |
| 2 | Auth | Login screen, session persistence, sign-out; `profiles` auto-created; admin role set. |
| 3 | Async data layer | `store.js` backed by Supabase; views render from cache; loading/error states; full CRUD + stock RPC working. |
| 4 | Realtime + polish | Dashboard refreshes on changes; optimistic feedback; mobile pass. |
| 5 | Hardening & deploy | Input validation, rate limits, backups, CSV verified, deployed over HTTPS with redirect URLs configured. |

---

## 11. Decisions & risks

- **Roles:** single-role deployment — every account is an admin (`profiles.role` defaults to
  `admin`, and existing rows are promoted). Staff restrictions are not used; the `staff` role
  is kept only for possible future use.
- **Quantity consistency:** `items.quantity` is updated only via the RPC (row lock). Do not
  let the client write `quantity` directly — keep the `items_write` policy admin-only and
  route stock changes through `record_stock_movement`.
- **Concurrent stock-out:** solved by `SELECT ... FOR UPDATE` in the RPC.
- **Undo:** needs a `reversed` flag and a reverse movement; only allowed while the original
  movement is not reversed and stock is sufficient.
- **Deletes:** prefer soft delete (`deleted_at`) once real data exists, so audit history
  stays meaningful. Add `deleted_at` to `items`/`suppliers` and filter in queries.
- **Multi-clinic:** single clinic for now. If more CHO sites are added, add `clinic_id` to
  all tables and scope RLS by membership.
- **Offline:** not supported once moved to Supabase. If needed later, add a queue + service
  worker. Current localStorage version is the offline fallback until cutover.
- **No build step:** stay with classic scripts + CDN Supabase client. If the app grows,
  migrate to Vite + ES modules and a `store.ts` typed layer.
- **Secrets:** only the `anon` key in the client; `service_role` never leaves the server.

---

## 12. Testing checklist

- [ ] Signed-out user is redirected to login; no data visible.
- [ ] Staff can read items/suppliers and record stock in/out; cannot delete items.
- [ ] Admin can add/edit/delete items and suppliers; cannot set quantity directly.
- [ ] Stock out above available stock is rejected with a clear message.
- [ ] Two concurrent stock-out requests do not drive quantity negative.
- [ ] Undo restores quantity and marks the movement reversed.
- [ ] Dashboard counts (low stock, expiring ≤ 90 days) match the data.
- [ ] Audit trail records add/edit/delete/stock/undo with actor and timestamp.
- [ ] CSV export opens correctly in a spreadsheet.
- [ ] Realtime: a change in one tab/browser appears in another.
- [ ] Mobile (375px), tablet (768px), desktop (1440px) layouts hold.
- [ ] Keyboard-only navigation works; focus is visible; contrast ≥ 4.5:1.

---

## 13. File change map for the backend phase

| File | Change |
|------|--------|
| `index.html` | Add Supabase CDN + `assets/js/supabase.js`; add auth screen/modal markup. |
| `assets/js/supabase.js` | New: create client from URL + anon key. |
| `assets/js/auth.js` | New: sign-in/out, session guard, current profile/role. |
| `assets/js/store.js` | Rewrite internals as async Supabase calls; keep the same public API names. |
| `assets/js/views.js` | Mostly unchanged thanks to mappers; add async-aware empty/error handling. |
| `assets/js/app.js` | `go()` async; handlers `await`; add realtime subscription; auth boot. |
| `assets/js/ui.js` | Add `skeleton()` and `errorState()`. |
| `assets/css/styles.css` | Add skeleton shimmer, error banner, login screen styles. |
| `supabase/schema.sql` | New: types, tables, indexes, triggers, RPC, RLS (from §3–§5). |
| `README.md` | New: setup, env, run, deploy notes. |

---

## 14. Prioritized backlog (post-cutover)

### 14.1 Done — quick wins
- ✅ Disable submit buttons while a request runs (prevents double stock entries) + success toasts.
- ✅ Actor names in the audit trail (fetch `profiles`, add "By" column; `profiles_read` now readable by authenticated users).
- ✅ Realtime refresh: subscribe to `items` / `suppliers` / `stock_movements` and re-render lists (skips while typing/editing). Requires enabling Realtime for those tables.

### 14.2 Done — must-have clinical features
- ✅ **Unit conversion**: `items.pack_unit` + `units_per_pack`; quantities stay in base units, lists show the pack equivalent, and Stock In/Out can be entered as packs.
- ✅ **Per-item stock card**: item name / "Card" opens movement history with opening balance, running balance, reason, lot, actor, remarks (reversed movements excluded from the balance).
- ✅ **Structured reasons**: `stock_movements.reason` (delivery, returned, transfer, opening, correction; dispensed, expired, damaged, physical count) shown in logs and audit.
- ✅ **Physical count / reconciliation**: Count page + `reconcile_stock` RPC; adjusts stock to the counted amount, records a movement (reason: physical count) and an audit entry; unchanged rows are skipped.
- ✅ **Batch / lot + per-batch expiry (FEFO)**: `stock_batches` table; stock-in creates a batch, stock-out consumes the earliest expiry first, item expiry is derived from live batches, and undo restores/consumes batches.
- ✅ **Duplicate prevention**: case-insensitive item/supplier checks on save and CSV import (a DB unique index was skipped to avoid migration failures on existing duplicates).

### 14.3 P1 — High value for a clinic (do next)

| # | Feature | Why it matters | Implementation notes |
|---|---------|----------------|----------------------|
| 1 | **Batch / lot tracking with per-batch expiry** | ✅ Done — see 14.2. | `stock_batches` + FEFO in `record_stock_movement`. |
| 2 | **Adjustment reasons** | ✅ Done — see 14.2. | `stock_movements.reason` + UI selects. |
| 3 | **Low-stock & expiry alerts** | Staff should be nudged before stock-out or expiries. | Dashboard badge/count + optional daily email digest via scheduled function. |
| 4 | **Reports: date range, stock card, print/PDF** | Managers need usage for a period and a printable stock card. | Stock card ✅ (see 14.2); still add date-range filters, SQL views (`low_stock`, `expiring_soon`, `usage_by_period`), print stylesheet. |
| 5 | **Staff lifecycle** | No in-app invite, password reset, or profile page. | Invite via Supabase admin API or magic link; "Forgot password" on login; profile page to edit name. |
| 6 | **Supplier email field** | DB stores `email` but the form only sends `phone`. | Add an Email input; map to `suppliers.email`; show in list. |
| 7 | **Duplicate prevention** | ✅ Done at app level — see 14.2. | Optional DB unique index on `(type, lower(name))` where not deleted after cleanup. |
| 8 | **Role enforcement review** | Staff can edit any item via RPC; confirm intended scope. | Either restrict edits to admins, or add `created_by` to `items` and allow owner edits. |
| 9 | **Fresh quantity on edit** | Edit-quantity computes delta from cached qty; stale cache = wrong delta. | Read current quantity inside the RPC / recalc server-side. |

### 14.4 P2 — Nice to have (later)

| # | Feature | Notes |
|---|---------|-------|
| 1 | Receipts / prescriptions | Private Storage bucket + path on `stock_movements`; policies per authenticated user. |
| 2 | Multi-clinic support | Add `clinic_id` to all tables, scope RLS by membership. |
| 3 | Dark mode / theme toggle | CSS tokens already centralized; add `[data-theme]` switch + persistence. |
| 4 | Pagination | Audit/movements capped at 500; add paging or "load more". |
| 5 | Notification digest | Email/SMS summary of low stock + expiring soon. |
| 6 | Offline queue | Service worker + queued movements (Supabase currently requires online). |

> Barcode / QR scanning: dropped — site has no scanner hardware.

**Suggested order:** 14.1 (done) → 14.2 must-haves (done) → P1 #3 (alerts) → P1 #4–#6 (reporting + staff) → P1 #8–#9 (hardening) → P2.

---

## 15. Messenger integration via webhook (plan)

### 15.1 Goal

Let staff message suppliers (and optionally each other) from inside the inventory app, using the
suppliers' existing Facebook Messenger accounts — no separate Messenger login, no alt-tab. Messages
flow both ways: staff compose in the app, suppliers reply in Messenger, replies appear in-app.

### 15.2 Key constraint (read first)

A static site (Render) cannot receive Facebook's webhook. The integration therefore needs a small
serverless backend:

- **Supabase Edge Functions** (Deno) host the public webhook + the outbound send endpoint.
- The existing static frontend stays where it is; it talks to those functions and to Supabase tables.

Facebook Messenger Platform has hard rules we must design around:

- **A supplier must message the Page first** (or click an `m.me` link) before we can get their
  **PSID** (page-scoped user id). We cannot message a supplier who never contacted the Page.
- **24-hour messaging window**: normal replies (`messaging_type: RESPONSE`) are only allowed within
  24h of the supplier's last message. Outside that window you need message tags / a paid or
  reviewed feature. Plan for "reply within 24h" and show a warning when it lapses.
- **App Review + Business verification** are required before the app can message real users outside
  test mode (app admins/testers can test immediately).
- Attachments (images/PDFs) arrive as URLs that can expire — we must download and re-host if we
  want to keep them.

### 15.3 Components

| Piece | Where | Responsibility |
|-------|-------|----------------|
| Inbound webhook | Supabase Edge Function `messenger-webhook` | Verify Facebook challenge (GET) and signature (POST); store incoming messages; link PSID → supplier; realtime update. |
| Outbound send | Supabase Edge Function `messenger-send` | Authenticated staff call it with `{ conversation_id, text }`; it calls the Graph API, then records the outbound message. |
| Data | Supabase Postgres | `conversations`, `messages`, `messenger_channels` (+ realtime). |
| UI | Static app | `Messages` tab: thread list + chat pane; realtime; unread badge; `m.me` link generator. |
| Secrets | Supabase secrets | `FB_APP_SECRET`, `FB_PAGE_ACCESS_TOKEN`, `FB_VERIFY_TOKEN`, `FB_PAGE_ID` — never in the repo. |

### 15.4 Data model (SQL sketch)

```sql
-- Map a Facebook PSID to one of our suppliers (or to a staff member for internal chat)
create table public.messenger_channels (
  id          uuid primary key default gen_random_uuid(),
  page_id     text not null,
  psid        text not null,
  supplier_id uuid references public.suppliers(id) on delete cascade,
  display_name text,
  linked_at   timestamptz not null default now(),
  unique (page_id, psid)
);

create table public.conversations (
  id              uuid primary key default gen_random_uuid(),
  channel         text not null check (channel in ('messenger', 'internal')),
  supplier_id     uuid references public.suppliers(id) on delete set null,
  psid            text,                       -- messenger threads
  subject         text,
  last_message_at timestamptz,
  created_at      timestamptz not null default now()
);

create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  direction       text not null check (direction in ('in', 'out')),
  body            text,
  attachments     jsonb,                      -- re-hosted URLs + type
  fb_message_id   text unique,                -- dedupe webhook retries
  sender_psid     text,
  sender_profile  uuid references public.profiles(id),
  status          text not null default 'received'
                    check (status in ('received', 'sent', 'failed')),
  error           text,
  created_at      timestamptz not null default now()
);

create index messages_conv_idx on public.messages (conversation_id, created_at);
alter publication supabase_realtime add table public.messages;
```

RLS: `authenticated` users may **select** both tables; all writes go through the edge functions
(service role), so the client cannot forge messages. Mirrors the existing "writes only via RPC"
pattern used for stock.

### 15.5 Flows

**Inbound (supplier → app)**
1. Supplier replies in Messenger.
2. Facebook `POST`s to `messenger-webhook`.
3. Function verifies `X-Hub-Signature-256` (HMAC-SHA256 with `FB_APP_SECRET`), parses
   `entry[].messaging[]`.
4. Resolve the `conversation` by `(page_id, psid)`; create it + link `messenger_channels` on first
   contact. On first message, also read `referral.ref` (from our `m.me/...?...ref=<supplier_id>`
   link) to auto-link the right supplier.
5. Insert into `messages` (dedupe on `fb_message_id`). Realtime pushes it to open app tabs.
6. Return `200` fast; do heavy work (attachment download) after ack if possible.

**Outbound (app → supplier)**
1. Staff types in the chat pane → client calls `messenger-send` with the JWT.
2. Function checks the 24h window; if allowed, `POST`s to
   `https://graph.facebook.com/v21.0/me/messages` with the Page token.
3. On success insert the outbound `messages` row (status `sent`); on failure status `failed` + error.
4. Realtime updates all open tabs.

**Linking a new supplier**
- Add a "Connect Messenger" action on the supplier row that opens
  `https://m.me/<page>?ref=<supplier_id>`; the `ref` comes back in the webhook referral and links
  the PSID automatically. Also match an inbound PSID to an existing supplier by phone/number if we
  later collect it (optional).

**Internal staff chat (optional, phase 2)**
- Same `conversations`/`messages` tables with `channel = 'internal'` and `sender_profile` set; no
  edge function needed — reads via RLS, writes via a small RPC. Delivers the "message staff" part
  without Facebook.

### 15.6 Frontend work

- `config.js`: add `messages` to `PAGES`; `index.html`: add a `Messages` nav item.
- `store.js`: `loadConversations()`, `loadMessages(id)`, `sendMessage(id, text)` (calls the edge
  function), and subscribe to `messages` realtime.
- `views.js`: `V.messages` — two-pane layout (thread list left, chat right), composer, unread
  badges, "reply window closed" notice, attachment previews.
- `styles.css`: chat layout + message bubbles (reuse existing tokens, dark-mode aware).
- `app.js`: wire inline handlers, keep the active thread on realtime updates.

### 15.7 Facebook / Supabase setup (manual, one-time)

1. Create a Facebook App (type: Business) → add the **Messenger** product.
2. Connect the clinic's **Facebook Page** (need admin access) and generate a **Page Access Token**.
3. Set env/secrets in Supabase: `FB_PAGE_ID`, `FB_PAGE_ACCESS_TOKEN`, `FB_APP_SECRET`,
   `FB_VERIFY_TOKEN` (a random string we choose).
4. Deploy `messenger-webhook` and register its URL + verify token in the App's webhook settings;
   subscribe to `messages`, `messaging_postbacks`, `message_reactions`.
5. Add `pages_messaging` (and `pages_manage_metadata`) scopes; submit for **App Review** for
   production use. Until approved, only app admins/testers can chat.
6. Deploy `messenger-send`; lock it behind Supabase JWT auth.

### 15.8 Phased rollout

| Phase | Deliverable | Done when |
|-------|-------------|-----------|
| M0 | DB tables + RLS + realtime; internal staff chat | Staff can message each other in-app. |
| M1 | Facebook App/Page/token set up (manual) | Test webhook receives events from a Page tester. |
| M2 | `messenger-webhook` inbound | A tester's Messenger reply shows up in the app. |
| M3 | `messenger-send` outbound + window check | Replying in-app delivers in Messenger. |
| M4 | Supplier linking (`m.me?ref=`) + chat UI polish | Supplier threads auto-link and render cleanly. |
| M5 | Hardening (signature, dedupe, retries, attachments, logs) | Reliable under retries + bad input. |

### 15.9 Testing checklist

- Webhook GET challenge returns `hub.challenge` only for the correct verify token.
- Bad/missing `X-Hub-Signature-256` is rejected (401).
- Duplicate `fb_message_id` does not double-insert.
- Unknown PSID creates a conversation instead of erroring.
- Outbound beyond 24h is blocked with a clear message.
- Failed Graph API call records `status=failed` + `error` and surfaces it in the UI.
- RLS: non-authenticated cannot read `messages`; clients cannot insert messages directly.
- Realtime: two browsers see the same thread update.

### 15.10 Risks & open decisions

- **Page access + App Review timeline** — biggest unknown; needs the clinic's Facebook Page admin.
- **Proactive messaging is not allowed** without the supplier contacting first; communicate this to staff.
- **Staff-to-supplier only, or also staff-to-staff?** Internal chat (M0) is cheap and useful on its own.
- **Attachments**: re-host vs link-only (expiry). Start link-only, add Storage download later.
- **Cost/complexity**: Edge Functions + external API add moving parts; keep the webhook minimal and
  idempotent.

> Prerequisite to start M1/M2: admin access to the clinic's Facebook Page and permission to create a
> Facebook App.

