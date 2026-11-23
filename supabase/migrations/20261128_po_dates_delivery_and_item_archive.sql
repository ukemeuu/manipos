-- Add PO order_date, delivery_address, inventory_items archive support, and supplier kra_pin/address
alter table public.purchase_orders
  add column if not exists order_date date,
  add column if not exists delivery_address text;

alter table public.inventory_items
  add column if not exists is_archived boolean not null default false;

alter table public.suppliers
  add column if not exists kra_pin text,
  add column if not exists address text;
