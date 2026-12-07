import { stockTradable } from '@/lib/stocks';

const live = { available: true, tradingHalted: false, paused: false };

test('a live mint can be traded', () => {
  expect(stockTradable(live)).toBe(true);
});

test('a mint the issuer paused cannot be traded', () => {
  // Paused means transfers are stopped on chain, so the order would be rejected.
  expect(stockTradable({ ...live, paused: true })).toBe(false);
});

test('a halted, unavailable or unloaded mint cannot be traded', () => {
  expect(stockTradable({ ...live, tradingHalted: true })).toBe(false);
  expect(stockTradable({ ...live, available: false })).toBe(false);
  expect(stockTradable(null)).toBe(false);
  expect(stockTradable(undefined)).toBe(false);
});
