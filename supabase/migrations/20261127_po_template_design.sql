-- Add po_template jsonb column to inventory_settings for custom Purchase Order branding/design
alter table public.inventory_settings
  add column if not exists po_template jsonb not null default '{}'::jsonb;
