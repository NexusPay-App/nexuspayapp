import api from "./api";

export type TonNetwork = "mainnet" | "testnet";

export interface TonCapability {
  id: TonNetwork;
  name: string;
  testnet: boolean;
  enabled: boolean;
  transfers: boolean;
  merchantPayments: boolean;
  deposits: boolean;
  explorer: string;
  gasMode: string;
  tokens: { symbol: "TON"; decimals: number; address: null }[];
}

export interface TonAccount {
  network: TonNetwork;
  address: string;
  addressFriendly: string;
  publicKey: string;
  walletVersion: string;
  gasMode: string;
}

export interface TonBalances {
  network: TonNetwork;
  address: string;
  addressFriendly: string;
  deployed: boolean;
  balances: {
    symbol: "TON";
    decimals: number;
    balance: string;
    balanceUnits: string;
  }[];
  lastUpdated: string;
}

export interface TonFeeQuote {
  recipient: string;
  amount: string;
  tokenSymbol: "TON";
  feeCurrency: string;
  maxNetworkFee: string;
  totalDebit: string;
  expiresAt: string;
}

export type TonPaymentStatus =
  | "preparing"
  | "submitted"
  | "pending"
  | "confirmed"
  | "failed"
  | "review";

export interface TonPayment {
  id: string;
  network: TonNetwork;
  direction: "outgoing" | "incoming";
  sender: string;
  recipient: string;
  amount: string;
  amountUnits: string;
  tokenSymbol: "TON";
  memo?: string;
  status: TonPaymentStatus;
  actualNetworkFee?: string;
  transactionHash?: string;
  explorerUrl?: string;
  failureReason?: string;
  failureCode?: string;
  createdAt: string;
}

export interface TonSendInput {
  recipientIdentifier: string;
  amount: string;
  memo?: string;
  password: string;
  expectedRecipientAddress?: string;
}

const storageKey = "nexuspay_ton_request";

/**
 * Stable idempotency key for one reviewed payment. Retrying the same details
 * reuses the key so the backend deduplicates; editing any detail starts a new
 * payment key.
 */
export function tonRequestKey(fingerprint: unknown): string {
  const serialized = JSON.stringify(fingerprint);
  try {
    const previous = JSON.parse(sessionStorage.getItem(storageKey) || "null");
    if (previous?.fingerprint === serialized && typeof previous.key === "string" && previous.key)
      return previous.key as string;
    const key = crypto.randomUUID();
    sessionStorage.setItem(storageKey, JSON.stringify({ fingerprint: serialized, key }));
    return key;
  } catch {
    return crypto.randomUUID();
  }
}

export function clearTonRequest(): void {
  try {
    sessionStorage.removeItem(storageKey);
  } catch {
    /* Storage unavailable. */
  }
}

export const tonAPI = {
  networks: async (): Promise<TonCapability[]> =>
    (await api.get<{ data: TonCapability[] }>("/ton/networks")).data.data,

  account: async (network: TonNetwork, signal?: AbortSignal): Promise<TonAccount> =>
    (await api.get<{ data: TonAccount }>(`/ton/${network}/account`, { signal })).data.data,

  balances: async (network: TonNetwork, signal?: AbortSignal): Promise<TonBalances> =>
    (await api.get<{ data: TonBalances }>(`/ton/${network}/balances`, { signal })).data.data,

  quote: async (
    network: TonNetwork,
    input: { recipientIdentifier: string; amount: string },
    signal?: AbortSignal,
  ): Promise<TonFeeQuote> =>
    (
      await api.post<{ data: TonFeeQuote }>(`/ton/${network}/quote`, input, {
        signal,
        timeout: 60_000,
      })
    ).data.data,

  send: async (network: TonNetwork, input: TonSendInput, key: string): Promise<TonPayment> =>
    (
      await api.post<{ data: TonPayment }>(`/ton/${network}/transfers`, input, {
        headers: { "Idempotency-Key": key },
        timeout: 60_000,
      })
    ).data.data,

  history: async (network: TonNetwork, signal?: AbortSignal): Promise<TonPayment[]> =>
    (await api.get<{ data: TonPayment[] }>(`/ton/${network}/transfers`, { signal })).data.data,

  status: async (network: TonNetwork, id: string): Promise<TonPayment> =>
    (await api.get<{ data: TonPayment }>(`/ton/${network}/transfers/${id}`)).data.data,
};
