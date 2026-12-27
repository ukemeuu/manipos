// Supported country / currency presets for ManiPOS tenants across Africa and beyond.
export const COUNTRY_CURRENCIES = [
  { country: 'KE', countryName: 'Kenya', currency: 'KES', symbol: 'KSh', name: 'Kenyan Shilling', locale: 'en-KE' },
  { country: 'TZ', countryName: 'Tanzania', currency: 'TZS', symbol: 'TSh', name: 'Tanzanian Shilling', locale: 'en-TZ' },
  { country: 'UG', countryName: 'Uganda', currency: 'UGX', symbol: 'USh', name: 'Ugandan Shilling', locale: 'en-UG' },
  { country: 'RW', countryName: 'Rwanda', currency: 'RWF', symbol: 'FRw', name: 'Rwandan Franc', locale: 'en-RW' },
  { country: 'BI', countryName: 'Burundi', currency: 'BIF', symbol: 'FBu', name: 'Burundian Franc', locale: 'fr-BI' },
  { country: 'SS', countryName: 'South Sudan', currency: 'SSP', symbol: 'SSP', name: 'South Sudanese Pound', locale: 'en-SS' },
  { country: 'NG', countryName: 'Nigeria', currency: 'NGN', symbol: '₦', name: 'Nigerian Naira', locale: 'en-NG' },
  { country: 'GH', countryName: 'Ghana', currency: 'GHS', symbol: 'GH₵', name: 'Ghanaian Cedi', locale: 'en-GH' },
  { country: 'ZA', countryName: 'South Africa', currency: 'ZAR', symbol: 'R', name: 'South African Rand', locale: 'en-ZA' },
  { country: 'ZM', countryName: 'Zambia', currency: 'ZMW', symbol: 'ZK', name: 'Zambian Kwacha', locale: 'en-ZM' },
  { country: 'MW', countryName: 'Malawi', currency: 'MWK', symbol: 'MK', name: 'Malawian Kwacha', locale: 'en-MW' },
  { country: 'MZ', countryName: 'Mozambique', currency: 'MZN', symbol: 'MT', name: 'Mozambican Metical', locale: 'pt-MZ' },
  { country: 'ZW', countryName: 'Zimbabwe', currency: 'USD', symbol: '$', name: 'US Dollar', locale: 'en-ZW' },
  { country: 'ET', countryName: 'Ethiopia', currency: 'ETB', symbol: 'Br', name: 'Ethiopian Birr', locale: 'am-ET' },
  { country: 'SO', countryName: 'Somalia', currency: 'SOS', symbol: 'Sh', name: 'Somali Shilling', locale: 'so-SO' },
  { country: 'EG', countryName: 'Egypt', currency: 'EGP', symbol: 'E£', name: 'Egyptian Pound', locale: 'en-EG' },
  { country: 'CI', countryName: 'Côte d’Ivoire', currency: 'XOF', symbol: 'CFA', name: 'West African CFA Franc', locale: 'fr-CI' },
  { country: 'SN', countryName: 'Senegal', currency: 'XOF', symbol: 'CFA', name: 'West African CFA Franc', locale: 'fr-SN' },
  { country: 'CM', countryName: 'Cameroon', currency: 'XAF', symbol: 'FCFA', name: 'Central African CFA Franc', locale: 'fr-CM' },
  { country: 'AE', countryName: 'United Arab Emirates', currency: 'AED', symbol: 'AED', name: 'UAE Dirham', locale: 'en-AE' },
  { country: 'GB', countryName: 'United Kingdom', currency: 'GBP', symbol: '£', name: 'British Pound', locale: 'en-GB' },
  { country: 'US', countryName: 'United States', currency: 'USD', symbol: '$', name: 'US Dollar', locale: 'en-US' },
  { country: 'CA', countryName: 'Canada', currency: 'CAD', symbol: 'C$', name: 'Canadian Dollar', locale: 'en-CA' },
  { country: 'EU', countryName: 'European Union', currency: 'EUR', symbol: '€', name: 'Euro', locale: 'en-IE' },
  { country: 'AU', countryName: 'Australia', currency: 'AUD', symbol: 'A$', name: 'Australian Dollar', locale: 'en-AU' },
  { country: 'IN', countryName: 'India', currency: 'INR', symbol: '₹', name: 'Indian Rupee', locale: 'en-IN' },
];

export const CURRENCY_CODES = Array.from(new Set(COUNTRY_CURRENCIES.map((c) => c.currency)));

export const CURRENCIES = CURRENCY_CODES.map((code) => {
  const found = COUNTRY_CURRENCIES.find((c) => c.currency === code);
  return { code, symbol: found.symbol, name: found.name, locale: found.locale };
});

export function getCountryPreset(countryCode) {
  return COUNTRY_CURRENCIES.find((c) => c.country === String(countryCode || '').toUpperCase()) || null;
}

export function getCurrencyPreset(code) {
  const upper = String(code || '').toUpperCase();
  return CURRENCIES.find((c) => c.code === upper) || COUNTRY_CURRENCIES.find((c) => c.currency === upper) || null;
}

export function currencySymbolFor(code, fallback = 'KSh') {
  const found = getCurrencyPreset(code);
  return found?.symbol || fallback;
}

export function currencyCountryFor(code) {
  const found = COUNTRY_CURRENCIES.find((c) => c.currency === String(code || '').toUpperCase());
  return found?.country || 'KE';
}

export function formatMoneyWithCurrency(amount, code = 'KES', { symbol } = {}) {
  const preset = getCurrencyPreset(code) || { symbol: 'KSh', locale: 'en-KE' };
  const sym = symbol || preset.symbol || 'KSh';
  const value = Number(amount || 0);
  const hasFraction = Math.abs(value % 1) > 0.001;
  try {
    return `${sym} ${value.toLocaleString(preset.locale || 'en-KE', {
      minimumFractionDigits: hasFraction ? 2 : 0,
      maximumFractionDigits: hasFraction ? 2 : 0,
    })}`;
  } catch (_) {
    return `${sym} ${value.toLocaleString()}`;
  }
}
