-- Add PO order_date, delivery_address, and inventory_items archive support
alter table public.purchase_orders
  add column if not exists order_date date,
  add column if not exists delivery_address text;

alter table public.inventory_items
  add column if not exists is_archived boolean not null default false;
