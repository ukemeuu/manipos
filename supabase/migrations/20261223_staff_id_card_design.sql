-- ============================================================================
-- ManiPOS · Per-tenant staff ID card design settings (23 Dec 2026)
-- Admins customize: business name on card, address, background/accent/text
-- colours, subtitle, and whether the tenant logo shows. Staff photo lives in
-- staff_access.avatar_url.
-- ============================================================================

alter table public.restaurant_settings
  add column if not exists id_card_business_name text,
  add column if not exists id_card_address text,
  add column if not exists id_card_bg_color text default '#FBBF24',
  add column if not exists id_card_accent_color text default '#F59E0B',
  add column if not exists id_card_text_color text default '#111111',
  add column if not exists id_card_subtitle text,
  add column if not exists id_card_show_logo boolean not null default true;

-- Seed Pot of Jollof's card details.
update public.restaurant_settings
set id_card_business_name = 'POT OF JOLLOF LTD',
    id_card_address = '1ST FLOOR MARALAL OASIS, HURLINGHAM, NAIROBI, KENYA',
    id_card_bg_color = '#FBBF24',
    id_card_accent_color = '#F59E0B',
    id_card_text_color = '#111111',
    id_card_show_logo = true
where restaurant_id = 'd0db680a-7956-45a5-85ae-a4286f3370a0';
