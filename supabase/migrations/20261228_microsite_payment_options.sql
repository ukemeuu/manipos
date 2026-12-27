-- Microsite payment options per tenant:
--  * direct to restaurant: Paybill (mpesa_paybill + mpesa_account), Till
--    (till_number) or M-Pesa number for Send Money (mpesa_direct_number)
--  * online via ManiPOS Paystack (paystack_payments_enabled, existing column)
alter table public.restaurant_settings
  add column if not exists mpesa_direct_number text,
  add column if not exists microsite_direct_enabled boolean not null default true,
  add column if not exists microsite_direct_method text not null default 'paybill';

-- Default the direct method to Till for tenants that only configured a till.
update public.restaurant_settings
set microsite_direct_method = 'till'
where microsite_direct_method = 'paybill'
  and coalesce(till_number, '') <> ''
  and coalesce(mpesa_paybill, '') = '';

-- Pot of Jollof's published merchant paybill/account (previously only implied in
-- receipts/print fallbacks) so the direct option works out of the box.
update public.restaurant_settings
set mpesa_paybill = '542542', mpesa_account = '992422'
where restaurant_id = 'd0db680a-7956-45a5-85ae-a4286f3370a0'
  and coalesce(mpesa_paybill, '') = '' and coalesce(mpesa_account, '') = '';
