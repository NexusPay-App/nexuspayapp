import { useState, useCallback, useEffect, useRef } from 'react';
import { useApi } from './useApi';
import { transactionAPI, hydrateTransaction } from '../lib/transactions';
import {
  TransactionHistoryResponse,
  TransactionHistoryFilters,
  Transaction
} from '../types/transaction-types';

const INITIAL_LIMIT = 5;

/**
 * Key for user-visible filters only (page excluded).
 * Page changes come from load-more and must not retrigger a full reload.
 */
function listFilterKey(filters: TransactionHistoryFilters) {
  return JSON.stringify({
    limit: filters.limit ?? INITIAL_LIMIT,
    status: filters.status ?? '',
    type: filters.type ?? '',
    chain: filters.chain ?? '',
    tokenType: filters.tokenType ?? '',
    dateFrom: filters.dateFrom ?? '',
    dateTo: filters.dateTo ?? '',
  });
}

export const useTransactionHistory = () => {
  const transactionHistoryApi = useApi<TransactionHistoryResponse>();

  // useApi.execute is a new function every render — pin it so loadPage stays stable.
  const executeRef = useRef(transactionHistoryApi.execute);
  executeRef.current = transactionHistoryApi.execute;

  const [filters, setFilters] = useState<TransactionHistoryFilters>({
    page: 1,
    limit: INITIAL_LIMIT,
  });

  const [allTransactions, setAllTransactions] = useState<Transaction[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const lastRequestTime = useRef(0);
  const loadGeneration = useRef(0);
  // Intentional actions (filter change, load more, refresh) skip the 2s client limiter.
  const bypassRateLimit = useRef(false);
  const aliveRef = useRef(true);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // loadPage refers to itself for retry scheduling; pin the latest instance.
  const loadPageRef = useRef<
    (pageFilters: TransactionHistoryFilters, options?: { append?: boolean }) => Promise<unknown>
  >(async () => null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (retryTimer.current) clearTimeout(retryTimer.current);
    };
  }, []);

  const loadPage = useCallback(
    async (pageFilters: TransactionHistoryFilters, options?: { append?: boolean }) => {
      const now = Date.now();
      if (!bypassRateLimit.current && now - lastRequestTime.current < 2000) {
        // Do NOT bump loadGeneration here: an in-flight response must not be
        // discarded just because a duplicate trigger was throttled (StrictMode
        // double-effects would otherwise strand the first response and never
        // retry, leaving summary totals with zero rendered rows).
        const wait = 2000 - (now - lastRequestTime.current) + 25;
        console.warn(`⏰ Rate limiting: retrying history load in ${wait}ms`);
        if (retryTimer.current) clearTimeout(retryTimer.current);
        retryTimer.current = setTimeout(() => {
          if (!aliveRef.current) return;
          bypassRateLimit.current = true;
          void loadPageRef.current(pageFilters, options);
        }, wait);
        return null;
      }
      if (retryTimer.current) {
        clearTimeout(retryTimer.current);
        retryTimer.current = null;
      }
      const generation = ++loadGeneration.current;
      bypassRateLimit.current = false;
      lastRequestTime.current = now;

      try {
        const response = await executeRef.current(
          () => transactionAPI.getHistory(pageFilters),
          { showSuccessToast: false, showErrorToast: true },
        );
        if (generation !== loadGeneration.current) return null;
        if (response?.success) {
          const rows = (response.data.transactions || []).map(hydrateTransaction);
          setAllTransactions((prev) => {
            const merged = options?.append ? [...prev, ...rows] : rows;
            // Unique ids are the contract for render keys; a merged batch
            // (or raced refresh) must never put the same row in twice.
            const seen = new Set<string>();
            return merged.filter((row: Transaction) => {
              if (!row.id) return true;
              if (seen.has(row.id)) return false;
              seen.add(row.id);
              return true;
            });
          });
          setHasMore(Boolean(response.data.summary?.hasNext));
          return response;
        }
        return null;
      } catch (error) {
        if (generation === loadGeneration.current) {
          console.error('Failed to load transaction history:', error);
        }
        return null;
      }
    },
    [],
  );
  loadPageRef.current = loadPage;

  // Full reload when any non-page filter changes, or when an explicit refresh is requested.
  // Always starts at page 1 so a prior load-more page never sticks under a new filter.
  // listKey intentionally omits `page` so load-more appends never retrigger this effect.
  const listKey = listFilterKey(filters);
  useEffect(() => {
    void loadPage({ ...filters, page: 1 }, { append: false });
    setFilters((prev) => (prev.page === 1 ? prev : { ...prev, page: 1 }));
  }, [listKey, reloadNonce, loadPage]);

  const loadMore = useCallback(async () => {
    if (isLoadingMore || !hasMore) return;
    setIsLoadingMore(true);
    try {
      const nextPage = (filters.page || 1) + 1;
      bypassRateLimit.current = true;
      const response = await loadPage({ ...filters, page: nextPage }, { append: true });
      if (response?.success) {
        // Page is excluded from listFilterKey, so this will not retrigger a full reload.
        setFilters((prev) => ({ ...prev, page: nextPage }));
      }
    } finally {
      setIsLoadingMore(false);
    }
  }, [filters, hasMore, isLoadingMore, loadPage]);

  const refreshTransactions = useCallback(async () => {
    bypassRateLimit.current = true;
    setFilters((prev) => ({ ...prev, page: 1 }));
    await loadPage({ ...filters, page: 1 }, { append: false });
  }, [filters, loadPage]);

  const updateFilters = useCallback((newFilters: Partial<TransactionHistoryFilters>) => {
    bypassRateLimit.current = true;
    setFilters((prev) => ({ ...prev, ...newFilters, page: 1 }));
  }, []);

  const clearFilters = useCallback(() => {
    bypassRateLimit.current = true;
    setFilters({ page: 1, limit: INITIAL_LIMIT });
  }, []);

  // After a successful send, home/history should refetch without a full remount.
  useEffect(() => {
    const onTransactionsUpdated = () => {
      bypassRateLimit.current = true;
      setFilters((prev) => ({ ...prev, page: 1 }));
      setReloadNonce((n) => n + 1);
    };
    window.addEventListener('nexuspay:transactions-updated', onTransactionsUpdated);
    return () => window.removeEventListener('nexuspay:transactions-updated', onTransactionsUpdated);
  }, []);

  // Pending transfers confirm server-side after the send screen is closed, so
  // poll while visible; returning to the tab refreshes immediately.
  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') {
        bypassRateLimit.current = true;
        setReloadNonce((n) => n + 1);
      }
    };
    const timer = setInterval(refreshIfVisible, 20000);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, []);

  return {
    transactions: allTransactions,
    summary: transactionHistoryApi.data?.data?.summary,
    filtersInfo: transactionHistoryApi.data?.data?.filters,

    loading: transactionHistoryApi.loading,
    loadingMore: isLoadingMore,
    error: transactionHistoryApi.error,

    loadMore,
    refreshTransactions,
    updateFilters,
    clearFilters,

    currentFilters: filters,
    hasMore,
  };
};
