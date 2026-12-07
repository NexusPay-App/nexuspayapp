import api from "./api";

/**
 * Whether an order may be placed for this token right now. The issuer can pause
 * transfers on a mint; while it is paused the trade controls must be disabled,
 * not merely annotated, because the backend rejects the order anyway.
 */
export function stockTradable(
  asset: Pick<StockAssetView, "available" | "tradingHalted" | "paused"> | null | undefined,
): boolean {
  return !!asset && asset.available && !asset.tradingHalted && !asset.paused;
}

export type StockSide = "check-in" | "check-out";
export type StablecoinSymbol = "USDC" | "USDT";
export type StockOrderStatus =
  | "preparing"
  | "submitted"
  | "pending"
  | "confirmed"
  | "failed"
  | "review";

export interface StockAssetView {
  symbol: string;
  name: string;
  mint: string;
  decimals: number;
  available: boolean;
  priceUsd: number | null;
  priceAsOf?: string;
  priceStale?: boolean;
  multiplier: number;
  multiplierSource: "on-chain" | "xstocks-api";
  pendingMultiplier?: number;
  activationDateTime?: string;
  tradingHalted: boolean;
  paused: boolean;
  marketOpen?: boolean;
  marketSession?: string;
  nextMarketChangeAt?: string;
  closedMarket?: boolean;
  unavailableReason?: string;
  change24h?: number | null;
  sparkline?: number[];
  image?: string;
  marketCap?: number;
  volume24h?: number;
  high24h?: number;
  low24h?: number;
}

export interface StockHolding {
  symbol: string;
  name: string;
  decimals: number;
  rawUnits: string;
  balanceUnits: string;
  balance: string;
  multiplier: number;
  priceUsd: number | null;
  valueUsd: number | null;
  change24h?: number | null;
  sparkline?: number[];
  image?: string;
  marketCap?: number;
  volume24h?: number;
  high24h?: number;
  low24h?: number;
  marketOpen?: boolean;
  marketSession?: string;
  closedMarket?: boolean;
  priceStale?: boolean;
  priceAsOf?: string;
}

export interface StockBalances {
  network: "mainnet";
  address: string;
  solBalance: string;
  stablecoins: { symbol: StablecoinSymbol; balance: string; balanceUnits: string }[];
  holdings: StockHolding[];
  totalValueUsd: number;
}

export interface StockQuote {
  side: StockSide;
  symbol: string;
  name: string;
  network: "mainnet";
  stablecoin: StablecoinSymbol;
  priceUsd: number;
  priceAsOf?: string;
  multiplier: number;
  slippageBps: number;
  priceImpactPct: number;
  notionalUsd?: number;
  marketOpen?: boolean;
  marketSession?: string;
  nextMarketChangeAt?: string;
  solSponsored?: boolean;
  inputSymbol: string;
  inputAmount: string;
  outputSymbol: string;
  outputAmount: string;
  minimumReceived: string;
  expiresAt: string;
  indicative: true;
}

export interface StockOrder {
  id: string;
  network: "mainnet";
  side: StockSide;
  symbol: string;
  stablecoin: StablecoinSymbol;
  inputAmount: string;
  outputAmount: string;
  priceUsd?: number;
  multiplier?: number;
  status: StockOrderStatus;
  transactionHash?: string;
  explorerUrl?: string;
  failureReason?: string;
  failureCode?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface StockDisclosure {
  version: string;
  points: readonly string[];
  attestation?: string;
  enabled: boolean;
}

export interface StockConsent {
  accepted: boolean;
  disclosureVersion: string;
  acceptedAt?: string;
  notRestrictedPerson: boolean;
  attestation: string;
}

export interface StockTradingStatus {
  enabled: boolean;
  reason?: string;
  updatedAt?: string;
  source: "environment" | "database" | "default";
  stocksEnabled?: boolean;
  stagingMode?: boolean;
}

export interface StockCorporateAction {
  symbol: string;
  currentMultiplier: number;
  pendingMultiplier?: number;
  effectiveAt?: string;
  hoursUntilActivation?: number;
  reason?: string;
  imminent: boolean;
}

export interface StockMarket {
  network: "mainnet";
  stablecoins: { symbol: StablecoinSymbol; name: string; decimals: number }[];
  assets: StockAssetView[];
  trading?: StockTradingStatus;
}

export interface StockOrderInput {
  symbol: string;
  side: StockSide;
  stablecoin: StablecoinSymbol;
  amount: string;
  slippageBps?: number;
  minOutAmount?: string;
}

export const stocksAPI = {
  disclosure: async (): Promise<StockDisclosure> =>
    (await api.get<{ data: StockDisclosure }>("/stocks/disclosure")).data.data,

  tradingStatus: async (): Promise<StockTradingStatus> =>
    (await api.get<{ data: StockTradingStatus }>("/stocks/status")).data.data,

  consent: async (): Promise<StockConsent> =>
    (await api.get<{ data: StockConsent }>("/stocks/consent")).data.data,

  acceptConsent: async (input: { disclosureVersion?: string; notRestrictedPerson: boolean }) =>
    (
      await api.post<{ data: StockConsent }>("/stocks/consent", input, { timeout: 10_000 })
    ).data.data,

  corporateActions: async (): Promise<{ alertHours: number; checkedAt: string; actions: StockCorporateAction[] }> =>
    (await api.get<{ data: { alertHours: number; checkedAt: string; actions: StockCorporateAction[] } }>("/stocks/corporate-actions")).data.data,

  market: async (signal?: AbortSignal): Promise<StockMarket> =>
    (await api.get<{ data: StockMarket }>("/stocks/assets", { signal })).data.data,

  balances: async (signal?: AbortSignal): Promise<StockBalances> =>
    (await api.get<{ data: StockBalances }>("/stocks/balances", { signal })).data.data,

  quote: async (input: StockOrderInput, signal?: AbortSignal): Promise<StockQuote> =>
    (
      await api.post<{ data: StockQuote }>("/stocks/quote", input, {
        signal,
        timeout: 60_000,
      })
    ).data.data,

  order: async (
    input: StockOrderInput & { password: string },
    key: string,
  ): Promise<StockOrder> =>
    (
      await api.post<{ data: StockOrder }>("/stocks/orders", input, {
        headers: { "Idempotency-Key": key },
        timeout: 90_000,
      })
    ).data.data,

  history: async (signal?: AbortSignal): Promise<StockOrder[]> =>
    (await api.get<{ data: StockOrder[] }>("/stocks/orders", { signal })).data.data,

  status: async (id: string): Promise<StockOrder> =>
    (await api.get<{ data: StockOrder }>(`/stocks/orders/${id}`)).data.data,
};
