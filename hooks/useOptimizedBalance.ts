import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import api from '@/lib/api';
import { getApiBaseUrl } from '@/lib/config';
import { useAuth } from '@/context/AuthContext';

export interface TokenBalance {
  [token: string]: number;
}

export interface ChainBalance {
  [chain: string]: TokenBalance;
}

export interface WalletBalanceData {
  walletAddress: string;
  totalUSDValue: number;
  balances: ChainBalance;
  chainsWithBalance: number;
  supportedChains: string[];
  /** Exact address each non-EVM (Stellar/Solana) balance was read from. */
  walletAddresses?: Record<string, string>;
  /** USD value per chain and token, used to rank assets. */
  usdBalances?: Record<string, TokenBalance>;
  lastUpdated: string;
}

export interface ChainSpecificBalance {
  walletAddress: string;
  chain: string;
  balances: TokenBalance;
  totalUSDValue: number;
  supportedTokens: string[];
  lastUpdated: string;
}

// Balances stay in memory and are scoped to the authenticated owner and backend.
export const useOptimizedBalance = () => {
  const { isAuthenticated, user } = useAuth();
  const client = useQueryClient();
  const [chain, setChain] = useState<string | null>(null);
  // Key by the authenticated user id: two accounts must never read each
  // other's cached balance, even if a wallet address is reused or missing.
  const owner = user?.id || user?.email || user?.phoneNumber || '';
  const environment = getApiBaseUrl();
  const enabled = isAuthenticated && !!user?.walletAddress;
  const allKey = ['wallet-balance', environment, owner] as const;
  const all = useQuery<WalletBalanceData>({
    queryKey: allKey,
    queryFn: async ({ signal }) => {
      const response = await api.get('/token/balance', { params: { refresh: true }, signal });
      if (!response.data.success) throw new Error(response.data.message || 'Unable to load balances');
      return response.data.data;
    },
    enabled,
    // A sent payment changes the balance within seconds; keep the snapshot
    // short-lived and poll so new activity appears without a manual refresh.
    staleTime: 30000,
    gcTime: 300000,
    refetchInterval: 60000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
  });
  const specific = useQuery<ChainSpecificBalance>({
    queryKey: ['chain-balance', environment, owner, chain],
    queryFn: async ({ signal }) => {
      const response = await api.get(`/token/balance/${chain}`, { signal });
      if (!response.data.success) throw new Error(response.data.message || 'Unable to load this network');
      return response.data.data;
    },
    enabled: enabled && !!chain,
    staleTime: 30000,
    gcTime: 300000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
  });
  // Every send flow announces completion with this event; refresh the shared
  // balance query even when the sender has already left the payment page.
  useEffect(() => {
    const onTransactionsUpdated = () => {
      void client.invalidateQueries({ queryKey: ['wallet-balance'] });
      void client.invalidateQueries({ queryKey: ['chain-balance'] });
    };
    window.addEventListener('nexuspay:transactions-updated', onTransactionsUpdated);
    return () =>
      window.removeEventListener('nexuspay:transactions-updated', onTransactionsUpdated);
  }, [client]);
  const fetchAllBalances = useCallback(async (forceRefresh = false) => {
    if (!enabled) return;
    if (forceRefresh) await client.invalidateQueries({ queryKey: ['wallet-balance', environment, owner] });
  }, [client, enabled, environment, owner]);
  const fetchChainBalance = useCallback(async (nextChain: string, forceRefresh = false) => {
    setChain(nextChain);
    if (forceRefresh) await client.invalidateQueries({ queryKey: ['chain-balance', environment, owner, nextChain] });
  }, [client, environment, owner]);
  const clearCache = useCallback(() => {
    client.removeQueries({ queryKey: ['wallet-balance', environment, owner] });
    client.removeQueries({ queryKey: ['chain-balance', environment, owner] });
  }, [client, environment, owner]);
  return {
    balance: enabled ? all.data ?? null : null,
    chainBalance: enabled ? specific.data ?? null : null,
    loading: enabled && (all.isFetching || specific.isFetching),
    error: all.error?.message || specific.error?.message || null,
    fetchAllBalances, fetchChainBalance, refetch: fetchAllBalances, clearCache,
    isCacheValid: !!all.data && !all.isStale,
  };
};
