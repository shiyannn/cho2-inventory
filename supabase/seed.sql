
insert into public.suppliers (name, contact_person, phone, email)
select 'Sample Pharma Co.', 'Cardo Dalisay', '0951-597-8395', 'orders@example.com'
where not exists (
  select 1 from public.suppliers where name = 'Sample Pharma Co.'
);

insert into public.items
  (type, name, category, unit, quantity, reorder_level, expiry_date, supplier_id)
select
  v.type::public.item_type,
  v.name,
  v.category,
  v.unit,
  v.quantity,
  v.reorder_level,
  v.expiry_date::date,
  (select id from public.suppliers where name = 'Sample Pharma Co.' limit 1)
from (values
  ('medicine', 'Paracetamol 500mg',      'Analgesic',  'tablet',  500, 100, '2027-06-30'),
  ('medicine', 'Amoxicillin 500mg',      'Antibiotic', 'capsule',  40, 100, '2027-01-15'),
  ('supply',   'Disposable Gloves (M)',  'PPE',        'box',      25,  10, '2028-01-01'),
  ('supply',   'Syringe 3cc',            'Injection',  'pcs',     200,  50, '2026-12-20'),
  ('office',   'A4 Bond Paper',          'Paper',      'ream',     12,   5, null)
) as v(type, name, category, unit, quantity, reorder_level, expiry_date)
where not exists (
  select 1 from public.items where name = v.name
);
