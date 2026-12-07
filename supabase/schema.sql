

create extension if not exists "pgcrypto";

do $$ begin
  create type public.item_type as enum ('medicine', 'supply', 'office');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.movement_direction as enum ('in', 'out');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.app_role as enum ('admin', 'staff');
exception when duplicate_object then null; end $$;

create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  full_name  text,
  role       public.app_role not null default 'admin',
  created_at timestamptz not null default now()
);

-- Single-role deployment: every account is an admin.
alter table public.profiles alter column role set default 'admin';

create table if not exists public.suppliers (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  contact_person text,
  phone          text,
  email          text,
  deleted_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table if not exists public.items (
  id            uuid primary key default gen_random_uuid(),
  type          public.item_type not null,
  name          text not null,
  category      text,
  unit          text not null default 'pcs',
  pack_unit     text,
  units_per_pack integer not null default 1 check (units_per_pack >= 1),
  quantity      integer not null default 0 check (quantity >= 0),
  reorder_level integer not null default 0 check (reorder_level >= 0),
  expiry_date   date,
  supplier_id   uuid references public.suppliers(id) on delete set null,
  deleted_at    timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Columns for existing databases
alter table public.items add column if not exists pack_unit text;
alter table public.items add column if not exists units_per_pack integer not null default 1 check (units_per_pack >= 1);

create table if not exists public.stock_movements (
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid not null references public.items(id) on delete cascade,
  direction   public.movement_direction not null,
  quantity    integer not null check (quantity > 0),
  occurred_on date not null default current_date,
  remarks     text,
  reason      text,
  lot_no      text,
  created_by  uuid references public.profiles(id),
  reversed    boolean not null default false,
  reversed_at timestamptz,
  reversed_by uuid references public.profiles(id),
  created_at  timestamptz not null default now()
);

alter table public.stock_movements add column if not exists reason text;
alter table public.stock_movements add column if not exists lot_no text;

-- Per-lot batches for FEFO (first-expiry-first-out) stock handling
create table if not exists public.stock_batches (
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid not null references public.items(id) on delete cascade,
  lot_no      text,
  expiry_date date,
  quantity    integer not null default 0 check (quantity >= 0),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.stock_movements add column if not exists batch_id uuid references public.stock_batches(id) on delete set null;

create index if not exists batches_item_idx on public.stock_batches (item_id);
create index if not exists batches_expiry_idx on public.stock_batches (expiry_date);

create table if not exists public.audit_log (
  id         bigint generated always as identity primary key,
  actor      uuid references public.profiles(id),
  action     text not null,
  detail     text,
  item_id    uuid references public.items(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists items_type_idx          on public.items (type);
create index if not exists items_supplier_idx      on public.items (supplier_id);
create index if not exists items_expiry_idx        on public.items (expiry_date);
create index if not exists items_not_deleted_idx   on public.items (id) where deleted_at is null;
create index if not exists suppliers_not_deleted_idx on public.suppliers (id) where deleted_at is null;
create index if not exists movements_item_idx      on public.stock_movements (item_id);
create index if not exists movements_date_idx      on public.stock_movements (occurred_on);
create index if not exists audit_created_idx       on public.audit_log (created_at desc);

-- Seed one opening batch per legacy item so FEFO has stock to draw from.
insert into public.stock_batches (item_id, lot_no, expiry_date, quantity)
select i.id, null, i.expiry_date, i.quantity
  from public.items i
 where i.quantity > 0
   and not exists (select 1 from public.stock_batches b where b.item_id = i.id);

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists items_touch on public.items;
create trigger items_touch
before update on public.items
for each row execute function public.touch_updated_at();

drop trigger if exists suppliers_touch on public.suppliers;
create trigger suppliers_touch
before update on public.suppliers
for each row execute function public.touch_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.email))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  );
$$;

drop function if exists public.record_stock_movement(uuid, public.movement_direction, integer, date, text, date);

create or replace function public.record_stock_movement(
  p_item_id     uuid,
  p_direction   public.movement_direction,
  p_quantity    integer,
  p_occurred_on date default current_date,
  p_remarks     text default null,
  p_expiry      date default null,
  p_lot         text default null,
  p_reason      text default null
)
returns public.items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item      public.items;
  v_movement  uuid;
  v_batch     uuid;
  v_remaining integer;
  v_b         record;
  v_expiry    date;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;

  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Quantity must be positive';
  end if;

  select * into v_item from public.items where id = p_item_id for update;
  if not found then
    raise exception 'Item not found';
  end if;
  if v_item.deleted_at is not null then
    raise exception 'Item has been deleted';
  end if;

  if p_direction = 'out' and p_quantity > v_item.quantity then
    raise exception 'Only % % available', v_item.quantity, v_item.unit;
  end if;

  update public.items
     set quantity   = quantity + case when p_direction = 'in' then p_quantity else -p_quantity end,
         updated_at = now()
   where id = p_item_id
   returning * into v_item;

  insert into public.stock_movements
    (item_id, direction, quantity, occurred_on, remarks, created_by, reason, lot_no)
  values
    (p_item_id, p_direction, p_quantity, coalesce(p_occurred_on, current_date),
     p_remarks, auth.uid(),
     nullif(trim(coalesce(p_reason, '')), ''),
     nullif(trim(coalesce(p_lot, '')), ''))
  returning id into v_movement;

  if p_direction = 'in' then
    insert into public.stock_batches (item_id, lot_no, expiry_date, quantity)
    values (p_item_id, nullif(trim(coalesce(p_lot, '')), ''), p_expiry, p_quantity)
    returning id into v_batch;
    update public.stock_movements set batch_id = v_batch where id = v_movement;
  else
    v_remaining := p_quantity;
    for v_b in
      select id, quantity
        from public.stock_batches
       where item_id = p_item_id and quantity > 0
       order by expiry_date nulls last, created_at
       for update
    loop
      exit when v_remaining <= 0;
      if v_b.quantity >= v_remaining then
        update public.stock_batches
           set quantity = quantity - v_remaining, updated_at = now()
         where id = v_b.id;
        v_remaining := 0;
      else
        update public.stock_batches
           set quantity = 0, updated_at = now()
         where id = v_b.id;
        v_remaining := v_remaining - v_b.quantity;
      end if;
    end loop;
  end if;

  select min(expiry_date) into v_expiry
    from public.stock_batches
   where item_id = p_item_id and quantity > 0 and expiry_date is not null;
  update public.items set expiry_date = v_expiry where id = p_item_id returning * into v_item;

  insert into public.audit_log (actor, action, detail, item_id)
  values (auth.uid(),
          case when p_direction = 'in' then 'Stock In' else 'Stock Out' end,
          format('%s ×%s on %s%s', v_item.name, p_quantity, coalesce(p_occurred_on, current_date),
                 case when nullif(trim(coalesce(p_reason, '')), '') is not null
                      then ' (' || p_reason || ')' else '' end),
          p_item_id);

  return v_item;
end;
$$;

drop function if exists public.create_item_with_stock(public.item_type, text, text, text, integer, integer, date, text, date);

create or replace function public.create_item_with_stock(
  p_type           public.item_type,
  p_name           text,
  p_category       text default null,
  p_unit           text default 'pcs',
  p_pack_unit      text default null,
  p_units_per_pack integer default 1,
  p_reorder        integer default 0,
  p_quantity       integer default 0,
  p_occurred_on    date default current_date,
  p_remarks        text default null,
  p_expiry         date default null,
  p_lot            text default null,
  p_reason         text default null,
  p_supplier_id    uuid default null
)
returns public.items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item     public.items;
  v_movement uuid;
  v_batch    uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Name is required';
  end if;
  if p_quantity is null or p_quantity < 0 then
    raise exception 'Quantity cannot be negative';
  end if;
  if exists (
    select 1 from public.items
     where type = p_type
       and deleted_at is null
       and lower(trim(name)) = lower(trim(p_name))
  ) then
    raise exception 'An item named "%" already exists', trim(p_name);
  end if;

  insert into public.items
    (type, name, category, unit, pack_unit, units_per_pack, quantity, reorder_level, expiry_date, supplier_id)
  values (
    p_type,
    trim(p_name),
    nullif(trim(coalesce(p_category, '')), ''),
    coalesce(nullif(trim(coalesce(p_unit, '')), ''), 'pcs'),
    nullif(trim(coalesce(p_pack_unit, '')), ''),
    greatest(coalesce(p_units_per_pack, 1), 1),
    p_quantity,
    greatest(coalesce(p_reorder, 0), 0),
    p_expiry,
    p_supplier_id
  )
  returning * into v_item;

  if p_quantity > 0 then
    insert into public.stock_movements
      (item_id, direction, quantity, occurred_on, remarks, created_by, reason, lot_no)
    values
      (v_item.id, 'in', p_quantity, coalesce(p_occurred_on, current_date),
       p_remarks, auth.uid(),
       coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'opening'),
       nullif(trim(coalesce(p_lot, '')), ''))
    returning id into v_movement;

    insert into public.stock_batches (item_id, lot_no, expiry_date, quantity)
    values (v_item.id, nullif(trim(coalesce(p_lot, '')), ''), p_expiry, p_quantity)
    returning id into v_batch;

    update public.stock_movements set batch_id = v_batch where id = v_movement;
  end if;

  insert into public.audit_log (actor, action, detail, item_id)
  values (auth.uid(), 'Add Item', format('%s (%s %s)', v_item.name, p_quantity, v_item.unit), v_item.id);

  return v_item;
end;
$$;

drop function if exists public.update_item_details(uuid, text, text, text, integer, date, uuid);

create or replace function public.update_item_details(
  p_item_id        uuid,
  p_name           text,
  p_category       text default null,
  p_unit           text default 'pcs',
  p_pack_unit      text default null,
  p_units_per_pack integer default 1,
  p_reorder        integer default 0,
  p_expiry         date default null,
  p_supplier_id    uuid default null
)
returns public.items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.items;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Name is required';
  end if;

  update public.items
     set name           = trim(p_name),
         category       = nullif(trim(coalesce(p_category, '')), ''),
         unit           = coalesce(nullif(trim(coalesce(p_unit, '')), ''), 'pcs'),
         pack_unit      = nullif(trim(coalesce(p_pack_unit, '')), ''),
         units_per_pack = greatest(coalesce(p_units_per_pack, 1), 1),
         reorder_level  = greatest(coalesce(p_reorder, 0), 0),
         expiry_date    = p_expiry,
         supplier_id    = p_supplier_id,
         updated_at     = now()
   where id = p_item_id and deleted_at is null
   returning * into v_item;

  if not found then
    raise exception 'Item not found';
  end if;

  insert into public.audit_log (actor, action, detail, item_id)
  values (auth.uid(), 'Edit Item', v_item.name, v_item.id);

  return v_item;
end;
$$;

-- Set an item's quantity to an absolute target, computing the delta against the
-- live row (locked) so a stale client cache can never write the wrong quantity.
-- Delegates movement/batch/audit handling to record_stock_movement.
drop function if exists public.set_item_quantity(uuid, integer, text);

create or replace function public.set_item_quantity(
  p_item_id uuid,
  p_target  integer,
  p_remarks text default null
)
returns public.items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item      public.items;
  v_delta     integer;
  v_direction public.movement_direction;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if p_target is null or p_target < 0 then
    raise exception 'Quantity cannot be negative';
  end if;

  select * into v_item from public.items where id = p_item_id for update;
  if not found then
    raise exception 'Item not found';
  end if;
  if v_item.deleted_at is not null then
    raise exception 'Item has been deleted';
  end if;

  v_delta := p_target - v_item.quantity;
  if v_delta = 0 then
    return v_item;
  end if;

  v_direction := case when v_delta > 0 then 'in' else 'out' end;

  perform public.record_stock_movement(
    p_item_id,
    v_direction,
    abs(v_delta),
    current_date,
    coalesce(p_remarks, 'Manual quantity adjustment'),
    null,
    null,
    'correction'
  );

  select * into v_item from public.items where id = p_item_id;
  return v_item;
end;
$$;

create or replace function public.undo_stock_movement(p_movement_id uuid)
returns public.items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_movement public.stock_movements;
  v_item     public.items;
  v_expiry   date;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;

  select * into v_movement
    from public.stock_movements
   where id = p_movement_id
   for update;

  if not found then
    raise exception 'Movement not found';
  end if;
  if v_movement.reversed then
    raise exception 'This movement has already been undone';
  end if;
  if v_movement.created_by is distinct from auth.uid() and not public.is_admin() then
    raise exception 'Only the person who recorded it, or an admin, can undo this';
  end if;

  select * into v_item from public.items where id = v_movement.item_id for update;
  if not found then
    raise exception 'Item not found';
  end if;

  if v_movement.direction = 'in' and v_item.quantity < v_movement.quantity then
    raise exception 'Cannot undo: only % % left, but % were received',
      v_item.quantity, v_item.unit, v_movement.quantity;
  end if;

  update public.items
     set quantity = quantity + case when v_movement.direction = 'in'
                                    then -v_movement.quantity else v_movement.quantity end,
         updated_at = now()
   where id = v_movement.item_id
   returning * into v_item;

  if v_movement.direction = 'in' then
    if v_movement.batch_id is not null then
      update public.stock_batches
         set quantity = greatest(quantity - v_movement.quantity, 0), updated_at = now()
       where id = v_movement.batch_id;
    end if;
  else
    insert into public.stock_batches (item_id, lot_no, expiry_date, quantity)
    values (v_movement.item_id, v_movement.lot_no, v_item.expiry_date, v_movement.quantity);
  end if;

  select min(expiry_date) into v_expiry
    from public.stock_batches
   where item_id = v_movement.item_id and quantity > 0 and expiry_date is not null;
  update public.items set expiry_date = v_expiry where id = v_movement.item_id returning * into v_item;

  update public.stock_movements
     set reversed = true, reversed_at = now(), reversed_by = auth.uid()
   where id = p_movement_id;

  insert into public.audit_log (actor, action, detail, item_id)
  values (auth.uid(),
          case when v_movement.direction = 'in' then 'Undo Stock In' else 'Undo Stock Out' end,
          format('%s ×%s on %s', v_item.name, v_movement.quantity, v_movement.occurred_on),
          v_movement.item_id);

  return v_item;
end;
$$;

create or replace function public.reconcile_stock(
  p_item_id uuid,
  p_counted integer,
  p_remarks text default null
)
returns public.items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item      public.items;
  v_system    integer;
  v_delta     integer;
  v_remaining integer;
  v_movement  uuid;
  v_batch     uuid;
  v_b         record;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if p_counted is null or p_counted < 0 then
    raise exception 'Counted quantity cannot be negative';
  end if;

  select * into v_item from public.items where id = p_item_id for update;
  if not found then
    raise exception 'Item not found';
  end if;
  if v_item.deleted_at is not null then
    raise exception 'Item has been deleted';
  end if;

  v_system := v_item.quantity;
  v_delta  := p_counted - v_system;

  if v_delta = 0 then
    insert into public.audit_log (actor, action, detail, item_id)
    values (auth.uid(), 'Stock Count',
            format('%s counted %s (no variance)', v_item.name, p_counted), p_item_id);
    return v_item;
  end if;

  update public.items
     set quantity = p_counted, updated_at = now()
   where id = p_item_id
   returning * into v_item;

  if v_delta > 0 then
    insert into public.stock_movements
      (item_id, direction, quantity, occurred_on, remarks, created_by, reason)
    values
      (p_item_id, 'in', v_delta, current_date, p_remarks, auth.uid(), 'physical count')
    returning id into v_movement;

    insert into public.stock_batches (item_id, expiry_date, quantity)
    values (p_item_id, v_item.expiry_date, v_delta)
    returning id into v_batch;

    update public.stock_movements set batch_id = v_batch where id = v_movement;
  else
    insert into public.stock_movements
      (item_id, direction, quantity, occurred_on, remarks, created_by, reason)
    values
      (p_item_id, 'out', -v_delta, current_date, p_remarks, auth.uid(), 'physical count');

    v_remaining := -v_delta;
    for v_b in
      select id, quantity
        from public.stock_batches
       where item_id = p_item_id and quantity > 0
       order by expiry_date nulls last, created_at
       for update
    loop
      exit when v_remaining <= 0;
      if v_b.quantity >= v_remaining then
        update public.stock_batches
           set quantity = quantity - v_remaining, updated_at = now()
         where id = v_b.id;
        v_remaining := 0;
      else
        update public.stock_batches
           set quantity = 0, updated_at = now()
         where id = v_b.id;
        v_remaining := v_remaining - v_b.quantity;
      end if;
    end loop;
  end if;

  insert into public.audit_log (actor, action, detail, item_id)
  values (auth.uid(), 'Stock Count',
          format('%s: system %s → counted %s (variance %s)', v_item.name, v_system, p_counted, v_delta),
          p_item_id);

  return v_item;
end;
$$;

grant usage on schema public to anon, authenticated;

grant select, insert, update, delete on public.profiles        to authenticated;
grant select, insert, update, delete on public.suppliers       to authenticated;
grant select, insert, update, delete on public.items           to authenticated;
grant select on public.stock_movements                         to authenticated;
grant select, insert on public.audit_log                       to authenticated;
grant usage, select on all sequences in schema public          to authenticated;

grant execute on function public.record_stock_movement(uuid, public.movement_direction, integer, date, text, date, text, text) to authenticated;
grant execute on function public.create_item_with_stock(public.item_type, text, text, text, text, integer, integer, integer, date, text, date, text, text, uuid) to authenticated;
grant execute on function public.update_item_details(uuid, text, text, text, text, integer, integer, date, uuid) to authenticated;
grant execute on function public.set_item_quantity(uuid, integer, text) to authenticated;
grant execute on function public.undo_stock_movement(uuid)     to authenticated;
grant execute on function public.reconcile_stock(uuid, integer, text) to authenticated;
grant execute on function public.is_admin()                    to authenticated;

alter table public.profiles        enable row level security;
alter table public.suppliers       enable row level security;
alter table public.items           enable row level security;
alter table public.stock_movements enable row level security;
alter table public.stock_batches   enable row level security;
alter table public.audit_log       enable row level security;

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles
  for select to authenticated
  using (true);

drop policy if exists profiles_self_update on public.profiles;
create policy profiles_self_update on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists suppliers_read on public.suppliers;
create policy suppliers_read on public.suppliers
  for select to authenticated
  using (deleted_at is null);

drop policy if exists suppliers_write on public.suppliers;
create policy suppliers_write on public.suppliers
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists items_read on public.items;
create policy items_read on public.items
  for select to authenticated
  using (deleted_at is null);

drop policy if exists items_write on public.items;
create policy items_write on public.items
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists movements_read on public.stock_movements;
create policy movements_read on public.stock_movements
  for select to authenticated
  using (true);

-- Batches are read-only to clients; writes happen inside security-definer RPCs.
drop policy if exists batches_read on public.stock_batches;
create policy batches_read on public.stock_batches
  for select to authenticated
  using (true);

drop policy if exists audit_read on public.audit_log;
create policy audit_read on public.audit_log
  for select to authenticated
  using (true);

drop policy if exists audit_insert on public.audit_log;
create policy audit_insert on public.audit_log
  for insert to authenticated
  with check (actor = auth.uid());

-- ---------------------------------------------------------
-- 11. Single-role deployment: make every account an admin
-- (all users are admins, so staff restrictions do not apply)
-- ---------------------------------------------------------
update public.profiles set role = 'admin' where role is distinct from 'admin';

-- ---------------------------------------------------------
-- 12. Realtime (needed for live refresh across staff)
-- Enable once, either in Dashboard -> Database -> Replication
-- (add public.items, public.stock_movements, public.suppliers)
-- or by running the statements below.
-- ---------------------------------------------------------
-- alter publication supabase_realtime add table public.items;
-- alter publication supabase_realtime add table public.stock_movements;
-- alter publication supabase_realtime add table public.suppliers;
