'use client';
import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { botAPI, isBotNetwork, type BotCapability } from '@/lib/botchain';
interface PaymentNetwork { id: string; name: string; chainId: number; tokens: { symbol: string; name: string; decimals: number }[]; transfers?: boolean; merchantPayments?: boolean; gasToken?: string; }
const BOT_TOKEN_NAMES: Record<string, { name: string; decimals: number }> = {
  USDT: { name: 'Tether USD', decimals: 6 },
  BOT: { name: 'BOT Chain', decimals: 18 },
  WBOT: { name: 'Wrapped BOT', decimals: 18 },
};
const DEFAULT_BOT_TOKENS: string[] = ['USDT', 'BOT', 'WBOT'];
function toPaymentNetwork(capability: BotCapability): PaymentNetwork {
  const source = capability.tokens?.length
    ? capability.tokens.map(token => ({ symbol: token.symbol, decimals: token.decimals }))
    : DEFAULT_BOT_TOKENS.map(symbol => ({ symbol, decimals: BOT_TOKEN_NAMES[symbol].decimals }));
  // Every token the network declares stays selectable (gas + asset tokens).
  const tokens = source.map(token => ({
    symbol: token.symbol,
    name: BOT_TOKEN_NAMES[token.symbol]?.name || token.symbol,
    decimals: token.decimals,
  }));
  return { id: capability.id, name: capability.name, chainId: capability.chainId, tokens, transfers: capability.transfers, merchantPayments: capability.merchantPayments };
}
/**
 * Legacy chain list plus capability-driven BOT networks. Only enabled BOT
 * networks are selectable, so a disabled network never appears as an option.
 * The two fetches are held in separate state so arrival order cannot drop one.
 * Visible chains are limited to Arbitrum, Base, Ethereum, Arc, and Botchain; the rest stay
 * commented in SUPPORTED_CHAINS / filter lists rather than deleted.
 */
const VISIBLE_LEGACY_CHAIN_IDS = new Set(['arbitrum', 'base', 'ethereum', 'arc']);

export function usePaymentNetworks(chain: string) {
  const [legacy, setLegacy] = useState<PaymentNetwork[]>([]);
  const [bot, setBot] = useState<PaymentNetwork[]>([]);
  useEffect(() => {
    const abort = new AbortController();
    api.get('/token/networks', { signal: abort.signal }).then(r => setLegacy((r.data.data || []).filter((n: PaymentNetwork) => VISIBLE_LEGACY_CHAIN_IDS.has(n.id) && n.transfers !== false))).catch(() => {});
    botAPI.networks().then(list => setBot(list.filter(n => n.enabled && n.transfers !== false).map(toPaymentNetwork))).catch(() => { /* BOT unavailable: legacy networks remain usable. */ });
    return () => { abort.abort(); };
  }, []);
  const networks = [
    // Only supported chains: Arbitrum, Base, Ethereum, Arc, plus capability-driven
    // Stellar/Solana (incl. testnets) and Botchain networks.
    ...legacy,
    ...bot,
  ];
  const selected = networks.find(n => n.id === chain);
  return { networks, tokens: selected?.tokens || [], isBot: isBotNetwork(chain) && !!selected };
}
