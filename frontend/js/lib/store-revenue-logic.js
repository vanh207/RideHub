(function (global) {
  'use strict';

  // Fallback used only when the revenue API omits a valid policy percentage.
  const DEFAULT_PLATFORM_FEE_PERCENT = 10;

  function resolvePlatformFeePercent(summary) {
    const rawPercent = summary?.platform_fee_percent;
    if (rawPercent === null || rawPercent === undefined || rawPercent === '') {
      return DEFAULT_PLATFORM_FEE_PERCENT;
    }
    const percent = Number(rawPercent);
    return Number.isFinite(percent) && percent >= 0 && percent <= 100
      ? percent
      : DEFAULT_PLATFORM_FEE_PERCENT;
  }

  function calculatePlatformFee(total, percent) {
    const amount = Number(total);
    const rate = percent === null || percent === undefined || percent === ''
      ? Number.NaN
      : Number(percent);
    const safeAmount = Number.isFinite(amount) ? amount : 0;
    const safeRate = Number.isFinite(rate) && rate >= 0 && rate <= 100
      ? rate
      : DEFAULT_PLATFORM_FEE_PERCENT;
    return Math.round(safeAmount * safeRate / 100);
  }

  function calculateNetRevenue(total, percent) {
    const amount = Number(total);
    const safeAmount = Number.isFinite(amount) ? amount : 0;
    return safeAmount - calculatePlatformFee(safeAmount, percent);
  }

  const logic = Object.freeze({
    calculateNetRevenue,
    calculatePlatformFee,
    DEFAULT_PLATFORM_FEE_PERCENT,
    resolvePlatformFeePercent,
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = logic;
  if (global) global.StoreRevenueLogic = logic;
})(typeof window !== 'undefined' ? window : globalThis);
