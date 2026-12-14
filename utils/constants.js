// Supported Nigerian Commercial & Digital Banks
export const NIGERIAN_BANKS = [
  { name: 'Access Bank', code: '044', slug: 'access-bank' },
  { name: 'Guaranty Trust Bank (GTBank)', code: '058', slug: 'gtbank' },
  { name: 'Zenith Bank', code: '057', slug: 'zenith-bank' },
  { name: 'First Bank of Nigeria', code: '011', slug: 'first-bank' },
  { name: 'United Bank for Africa (UBA)', code: '033', slug: 'uba' },
  { name: 'Kuda Bank', code: '50211', slug: 'kuda-bank' },
  { name: 'OPay Digital Services', code: '999992', slug: 'opay' },
  { name: 'Palmpay', code: '999991', slug: 'palmpay' },
  { name: 'Moniepoint Microfinance Bank', code: '50515', slug: 'moniepoint' },
  { name: 'Stanbic IBTC Bank', code: '221', slug: 'stanbic-ibtc' },
  { name: 'Sterling Bank', code: '232', slug: 'sterling-bank' },
  { name: 'Fidelity Bank', code: '070', slug: 'fidelity-bank' },
  { name: 'First City Monument Bank (FCMB)', code: '214', slug: 'fcmb' },
  { name: 'Union Bank of Nigeria', code: '032', slug: 'union-bank' },
  { name: 'Wema Bank', code: '035', slug: 'wema-bank' }
];

export const RESERVED_SLUGS = new Set([
  'login', 'signup', 'admin', 'e', 's', 'api', 'dashboard',
  'host-dashboard', 'student-dashboard', 'checkout', 'checkout-callback',
  'course', 'cohort', 'meet', 'room', 'replay', 'receipt', 'ticket',
  'checkin', 'lobby', 'privacy', 'terms', 'refund', 'health',
  'uploads', 'css', 'js', 'assets', 'static'
]);

export const SUPPORTED_CURRENCIES = {
  NGN: { code: 'NGN', symbol: '₦', minorUnit: 100, paystackSupported: true },
  USD: { code: 'USD', symbol: '$', minorUnit: 100, paystackSupported: true },
  GHS: { code: 'GHS', symbol: '₵', minorUnit: 100, paystackSupported: true },
  KES: { code: 'KES', symbol: 'KSh', minorUnit: 100, paystackSupported: true },
  ZAR: { code: 'ZAR', symbol: 'R', minorUnit: 100, paystackSupported: true }
};
