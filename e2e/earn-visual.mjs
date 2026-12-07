/**
 * Visual check for /earn against the payments shell (/transactions).
 *
 * Runs against the real production build. Only network responses are
 * intercepted (test harness, never shipped): the API host, auth and Earn
 * backend are replaced with deterministic fixtures so layout can be compared.
 *
 *   node e2e/earn-visual.mjs
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SCREEN_BASE || 'http://127.0.0.1:3100';
const OUT = process.env.SCREEN_OUT || path.resolve(process.cwd(), '../backendMirror/docs/screenshots');

const user = {
  id: 'qa-user',
  email: 'qa@nexuspay.test',
  phoneNumber: '+254700000000',
  walletAddress: '0x7f3A9b2C4d5E6f708192a3B4c5D6e7F8091a2B3c',
};

const vaults = [
  {
    id: 'aave-v3-base-usdc',
    chain: 'base',
    protocol: 'aave-v3',
    protocolName: 'Aave V3',
    name: 'Aave V3 USDC',
    asset: 'USDC',
    vaultAddress: '0xA238Dd80C259a72e81d7e4664a9801593F98d1c5',
    status: 'active',
    apy: { base: 3.99, incentive: 0, total: 3.99, variable: true },
    tvlUsd: 412_000_000,
    availableLiquidityUsd: 388_000_000,
    sourceUrl: 'https://docs.aave.com',
    updatedAt: new Date().toISOString(),
    depositsOpen: true,
    blockedReason: null,
    limits: { minDepositUsd: 10, maxUserUsd: 25000, vaultCapUsd: 10000, protocolCapUsd: 50000 },
  },
  {
    id: 'jupiter-lend-solana-usdc',
    chain: 'solana',
    protocol: 'jupiter-lend',
    protocolName: 'Jupiter Lend',
    name: 'Jupiter Lend USDC',
    asset: 'USDC',
    vaultAddress: '9BEcn9aPEmhSPbPQeFGjidRiEKki46fVQDyPpSQXPA2D',
    status: 'active',
    apy: { base: 3.47, incentive: 0.26, total: 3.73, variable: true },
    tvlUsd: 454_900_000,
    availableLiquidityUsd: 120_000_000,
    sourceUrl: 'https://developers.jup.ag/docs/lend/earn/api',
    updatedAt: new Date().toISOString(),
    depositsOpen: true,
    blockedReason: null,
    limits: { minDepositUsd: 10, maxUserUsd: 25000, vaultCapUsd: 10000, protocolCapUsd: 50000 },
  },
  {
    id: 'morpho-base-gauntlet-usdc-prime',
    chain: 'base',
    protocol: 'morpho',
    protocolName: 'Morpho',
    name: 'Gauntlet USDC Prime',
    asset: 'USDC',
    vaultAddress: '0xeE8F4eC5672F09119b96Ab6fB59C27E1b7e44b61',
    curator: 'Gauntlet',
    status: 'active',
    apy: { base: 4.0, incentive: 0, total: 4.0, variable: true },
    tvlUsd: 394_900_000,
    availableLiquidityUsd: null,
    sourceUrl: 'https://app.morpho.org/base/vault/0xeE8F4eC5672F09119b96Ab6fB59C27E1b7e44b61',
    updatedAt: new Date().toISOString(),
    depositsOpen: true,
    blockedReason: null,
    limits: { minDepositUsd: 10, maxUserUsd: 25000, vaultCapUsd: 5000, protocolCapUsd: 50000 },
  },
  {
    id: 'circle-earn-kit-arc-usdc',
    chain: 'arc',
    protocol: 'circle-earn-kit',
    protocolName: 'Circle Earn Kit',
    name: 'Galaxy USDC',
    asset: 'USDC',
    vaultAddress: '0x8e357432cc12ff425c36432f312968aeb16112af',
    curator: 'Galaxy Digital',
    status: 'active',
    apy: { base: 0.38, incentive: 0, total: 0.38, variable: true },
    tvlUsd: 80_108_000,
    availableLiquidityUsd: 80_108_000,
    sourceUrl: 'https://docs.arc.io/app-kit/earn',
    updatedAt: new Date().toISOString(),
    depositsOpen: false,
    blockedReason: 'Set EARN_ENABLE_CIRCLE_EARN_KIT=true after a passing canary.',
    limits: { minDepositUsd: 10, maxUserUsd: 25000, vaultCapUsd: 5000, protocolCapUsd: 50000 },
  },
];

const positions = [
  {
    userId: 'qa-user',
    vaultId: 'aave-v3-base-usdc',
    chain: 'base',
    protocol: 'aave-v3',
    asset: 'USDC',
    shares: '250.12',
    assets: '250.12',
    valueUsd: 250.12,
    accruedYieldUsd: 1.87,
    principalUsd: 248.25,
    apy: vaults[0].apy,
    vaultName: vaults[0].name,
    protocolName: 'Aave V3',
    updatedAt: new Date().toISOString(),
  },
  {
    userId: 'qa-user',
    vaultId: 'jupiter-lend-solana-usdc',
    chain: 'solana',
    protocol: 'jupiter-lend',
    asset: 'USDC',
    shares: '120.4',
    assets: '120.4',
    valueUsd: 120.4,
    accruedYieldUsd: 0.64,
    principalUsd: 119.76,
    apy: vaults[1].apy,
    vaultName: vaults[1].name,
    protocolName: 'Jupiter Lend',
    updatedAt: new Date().toISOString(),
  },
];

const history = [
  {
    id: 'h1',
    vaultId: 'aave-v3-base-usdc',
    chain: 'base',
    protocol: 'aave-v3',
    asset: 'USDC',
    type: 'deposit',
    status: 'confirmed',
    amount: '250',
    apy: 3.99,
    transactionHash: '0x8a1f2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef',
    explorerUrl: 'https://basescan.org/tx/0x8a1f2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef',
    createdAt: '2026-12-01T09:14:00.000Z',
  },
  {
    id: 'h2',
    vaultId: 'jupiter-lend-solana-usdc',
    chain: 'solana',
    protocol: 'jupiter-lend',
    asset: 'USDC',
    type: 'yield',
    status: 'confirmed',
    amount: '0.64',
    apy: 3.73,
    createdAt: '2026-12-03T00:00:00.000Z',
  },
  {
    id: 'h3',
    vaultId: 'aave-v3-base-usdc',
    chain: 'base',
    protocol: 'aave-v3',
    asset: 'USDC',
    type: 'withdraw',
    status: 'submitted',
    amount: '50',
    apy: 3.99,
    transactionHash: '0x1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef01',
    explorerUrl: 'https://basescan.org/tx/0x1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef01',
    createdAt: '2026-12-04T07:02:00.000Z',
  },
];

const disclosure = {
  version: '2026-12',
  updatedAt: '2026-12-04',
  paragraphs: [
    'Earn deposits are supplied to third-party lending protocols. Your balance is not a bank deposit and is not covered by deposit insurance.',
    'Yield is variable. The APY shown is the protocol rate at the time of the snapshot; it is not a promise or a projection, and it can fall to zero.',
    'Smart-contract, curator, oracle, liquidity and stablecoin risks apply. A protocol bug, a curator mistake or a market shock can cause loss of funds.',
  ],
};

const transactions = [
  {
    id: 'tx1',
    type: 'transfer',
    direction: 'outgoing',
    status: 'completed',
    amount: 12.5,
    token: { symbol: 'USDC', name: 'USD Coin', amount: 12.5, decimals: 6 },
    values: {
      fiat: { amount: 1625, currency: 'KES', formatted: 'KES 1,625.00' },
      usd: { amount: 12.5, formatted: '$12.50' },
      kes: { amount: 1625, formatted: 'KES 1,625.00' },
    },
    blockchain: {
      chain: 'base',
      network: 'Base',
      txHash: '0xabc1234567890defabc1234567890defabc1234567890defabc1234567890def',
      explorerUrl: 'https://basescan.org/tx/0xabc1234567890defabc1234567890defabc1234567890defabc1234567890def',
      explorerName: 'Basescan',
    },
    timing: { createdAt: '2026-12-04T06:30:00.000Z', processingTimeSeconds: 4 },
    dashboard: { summary: 'Sent to a NexusPay user' },
  },
  {
    id: 'tx2',
    type: 'transfer',
    direction: 'incoming',
    status: 'completed',
    amount: 40,
    token: { symbol: 'USDC', name: 'USD Coin', amount: 40, decimals: 6 },
    values: {
      fiat: { amount: 5200, currency: 'KES', formatted: 'KES 5,200.00' },
      usd: { amount: 40, formatted: '$40.00' },
      kes: { amount: 5200, formatted: 'KES 5,200.00' },
    },
    blockchain: {
      chain: 'solana',
      network: 'Solana',
      txHash: '5J8kQ2wR7tY9uP1nM3bV4cX6zA8sD0fG2hJ4kL6mN8pQ',
      explorerUrl: 'https://solscan.io/tx/5J8kQ2wR7tY9uP1nM3bV4cX6zA8sD0fG2hJ4kL6mN8pQ',
      explorerName: 'Solscan',
    },
    timing: { createdAt: '2026-12-03T18:12:00.000Z', processingTimeSeconds: 2 },
    dashboard: { summary: 'Received from 0x91ab…7f2c' },
  },
  {
    id: 'tx3',
    type: 'crypto_to_fiat',
    direction: 'outgoing',
    status: 'pending',
    amount: 25,
    token: { symbol: 'USDT', name: 'Tether USD', amount: 25, decimals: 6 },
    values: {
      fiat: { amount: 3250, currency: 'KES', formatted: 'KES 3,250.00' },
      usd: { amount: 25, formatted: '$25.00' },
      kes: { amount: 3250, formatted: 'KES 3,250.00' },
    },
    blockchain: {
      chain: 'arbitrum',
      network: 'Arbitrum',
      txHash: '0xdef9876543210abcdef9876543210abcdef9876543210abcdef9876543210abcd',
      explorerUrl: 'https://arbiscan.io/tx/0xdef9876543210abcdef9876543210abcdef9876543210abcdef9876543210abcd',
      explorerName: 'Arbiscan',
    },
    timing: { createdAt: '2026-12-04T08:00:00.000Z', processingTimeSeconds: 0 },
    dashboard: { summary: 'Withdrawal to M-Pesa' },
  },
];

function apiResponse(data) {
  return {
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ success: true, data }),
  };
}

async function installRoutes(page) {
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    if (pathname.endsWith('/auth/me')) return route.fulfill(apiResponse({ user }));
    if (pathname.endsWith('/earn/vaults')) return route.fulfill(apiResponse({ vaults }));
    if (pathname.endsWith('/earn/positions')) return route.fulfill(apiResponse({ positions }));
    if (pathname.endsWith('/earn/history')) return route.fulfill(apiResponse({ history }));
    if (pathname.endsWith('/earn/disclosure')) return route.fulfill(apiResponse(disclosure));
    if (pathname.includes('/transactions')) {
      return route.fulfill(
        apiResponse({ transactions, summary: { total: transactions.length }, pagination: { page: 1, pages: 1 } }),
      );
    }
    return route.fulfill(apiResponse({}));
  });
}

async function capture(browser, { page: routePath, name, width, scheme, waitFor, after }) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: scheme,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await installRoutes(page);
  await page.goto(`${BASE}${routePath}`, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('load').catch(() => undefined);
  try {
    await page.getByText(waitFor).first().waitFor({ timeout: 12_000 });
  } catch {
    console.warn(`missing text "${waitFor}" at ${routePath} ${width}px ${scheme}`);
  }
  await page.waitForTimeout(400);
  if (after) await after(page);
  const file = path.join(OUT, `${name}-${scheme}-${width}.png`);
  await page.screenshot({ path: file, fullPage: true });
  await context.close();
  return file;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const files = [];
  for (const scheme of ['light', 'dark']) {
    for (const width of [360, 390, 768]) {
      files.push(
        await capture(browser, { page: '/earn', name: 'earn', width, scheme, waitFor: 'Earn balance' }),
      );
      files.push(
        await capture(browser, {
          page: '/transactions',
          name: 'payments',
          width,
          scheme,
          waitFor: 'All activity',
        }),
      );
    }
  }
  // Tabs that hold the history rows and positions, at the most common phone width.
  for (const [tab, name] of [
    ['History', 'earn-history'],
    ['Positions', 'earn-positions'],
  ]) {
    files.push(
      await capture(browser, {
        page: '/earn',
        name,
        width: 390,
        scheme: 'dark',
        waitFor: 'Earn balance',
        after: async page => {
          await page.getByRole('button', { name: tab, exact: true }).click();
          await page.waitForTimeout(500);
        },
      }),
    );
  }
  // Confirmation flow at the most common phone width.
  files.push(
    await capture(browser, {
      page: '/earn',
      name: 'earn-deposit-dialog',
      width: 390,
      scheme: 'dark',
      waitFor: 'Earn balance',
      after: async page => {
        await page.getByRole('button', { name: 'Deposit' }).nth(0).click();
        await page.getByText('Amount (USDC)').waitFor({ timeout: 10_000 });
      },
    }),
  );
  await browser.close();
  console.log(JSON.stringify({ out: OUT, files }, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
