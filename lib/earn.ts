import apiClient from './api';

/**
 * Typed client for `/api/earn`. Mirrors the shape the backend returns:
 * `{ success, data }`. Amounts are decimal strings end-to-end so no float ever
 * touches a signed transaction.
 */

export interface EarnApy {
  base: number;
  incentive: number;
  total: number;
  variable: true;
}

export interface EarnVault {
  id: string;
  chain: 'solana' | 'stellar' | 'base' | 'ethereum' | 'arbitrum' | 'arc';
  protocol: 'jupiter-lend' | 'aave-v3' | 'morpho' | 'blend-v2' | 'arc-erc4626';
  protocolName: string;
  name: string;
  asset: 'USDC' | 'USDT' | 'EURC';
  vaultAddress: string;
  status: 'active' | 'paused' | 'low_liquidity';
  /** `null` when the protocol publishes no rate we can read on chain. */
  apy: EarnApy | null;
  tvlUsd: number;
  /** `null` when the protocol publishes no scalar liquidity figure. */
  availableLiquidityUsd: number | null;
  curator?: string;
  sourceUrl: string;
  updatedAt: string;
  depositsOpen: boolean;
  /** Specific reason deposits are closed, or `null` when they are open. */
  blockedReason: string | null;
  limits: {
    minDepositUsd: number;
    maxUserUsd: number;
    vaultCapUsd: number;
    protocolCapUsd: number;
  };
}

export interface EarnPosition {
  userId: string;
  vaultId: string;
  chain: EarnVault['chain'];
  protocol: EarnVault['protocol'];
  asset: EarnVault['asset'];
  shares: string;
  assets: string;
  valueUsd: number;
  accruedYieldUsd: number;
  principalUsd: number;
  apy: EarnApy | null;
  vaultName: string;
  protocolName: string;
  updatedAt: string;
}

export interface EarnHistoryRow {
  id: string;
  vaultId: string;
  chain: string;
  protocol: string;
  asset: string;
  type: 'deposit' | 'withdraw' | 'yield';
  status: 'pending' | 'submitted' | 'confirmed' | 'failed' | 'review';
  amount?: string;
  apy?: number | null;
  transactionHash?: string;
  explorerUrl?: string;
  createdAt: string;
}

export interface EarnActionResult {
  id: string;
  status: 'confirmed';
  vaultId: string;
  amount: string;
  transactionHash: string;
  explorerUrl: string;
  notice?: string;
  replayed?: boolean;
}

export interface EarnDisclosure {
  version: string;
  updatedAt: string;
  paragraphs: string[];
}

export function newIdempotencyKey(prefix: 'deposit' | 'withdraw'): string {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `earn:${prefix}:${random}`;
}

export const earnAPI = {
  vaults: async (): Promise<EarnVault[]> => {
    const { data } = await apiClient.get('/earn/vaults');
    return data.data.vaults as EarnVault[];
  },
  positions: async (): Promise<EarnPosition[]> => {
    const { data } = await apiClient.get('/earn/positions');
    return data.data.positions as EarnPosition[];
  },
  history: async (): Promise<EarnHistoryRow[]> => {
    const { data } = await apiClient.get('/earn/history');
    return data.data.history as EarnHistoryRow[];
  },
  disclosure: async (): Promise<EarnDisclosure> => {
    const { data } = await apiClient.get('/earn/disclosure');
    return data.data as EarnDisclosure;
  },
  deposit: async (payload: { vaultId: string; amount: string; idempotencyKey: string }) => {
    const { data } = await apiClient.post('/earn/deposit', payload);
    return data.data as EarnActionResult;
  },
  withdraw: async (payload: { vaultId: string; amount: string; idempotencyKey: string }) => {
    const { data } = await apiClient.post('/earn/withdraw', payload);
    return data.data as EarnActionResult;
  },
};

export function earnErrorMessage(error: any): string {
  return (
    error?.response?.data?.error?.message ||
    error?.response?.data?.message ||
    error?.message ||
    'Earn could not complete this request.'
  );
}
