-- Country & currency per tenant. Multi-currency display/POS/microsite support.
alter table public.restaurant_settings
  add column if not exists country_code text not null default 'KE';

alter table public.restaurant_settings
  add column if not exists currency text not null default 'KES',
  add column if not exists currency_symbol text not null default 'KSh';

update public.restaurant_settings
set country_code = 'KE'
where country_code is null or country_code = '';

update public.restaurant_settings
set currency = 'KES', currency_symbol = 'KSh'
where currency is null or currency = '';

update public.restaurants
set currency = 'KES'
where currency is null or currency = '';
