import api from "./api";

export type ChainId = "ton" | "stellar" | "solana";
export type ChainNetwork = "mainnet" | "testnet";
export type PaymentStatus =
  | "preparing"
  | "submitted"
  | "pending"
  | "confirmed"
  | "failed"
  | "review";

export interface ChainAsset {
  symbol: string;
  name: string;
  kind: "native" | "stellar" | "spl" | "jetton";
  decimals: number;
  transferable: boolean;
}

export interface ChainCapability {
  chain: ChainId;
  id: ChainNetwork;
  name: string;
  testnet: boolean;
  enabled: boolean;
  transfers: boolean;
  explorer: string;
  tokenSymbol: string;
  decimals: number;
  /** Amount held back for fees/reserves, as a decimal string. */
  reserve: string;
  /** Typical network fee, as a decimal string in the chain's native coin. */
  fee?: string;
  minSend: string;
  gasMode: string;
  assets?: ChainAsset[];
}

export interface ChainAccount {
  chain: ChainId;
  network: ChainNetwork;
  address: string;
  addressFriendly: string;
  publicKey: string;
  active: boolean;
}

export interface ChainBalances {
  chain: ChainId;
  network: ChainNetwork;
  address: string;
  addressFriendly: string;
  deployed: boolean;
  balances: {
    symbol: string;
    decimals: number;
    balance: string;
    balanceUnits: string;
  }[];
  lastUpdated: string;
}

export interface ChainFeeQuote {
  recipient: string;
  amount: string;
  tokenSymbol: string;
  feeCurrency: string;
  maxNetworkFee: string;
  totalDebit: string;
  expiresAt: string;
}

export interface ChainPayment {
  id: string;
  chain: ChainId;
  network: ChainNetwork;
  direction: "outgoing" | "incoming";
  sender: string;
  recipient: string;
  amount: string;
  amountUnits: string;
  tokenSymbol: string;
  memo?: string;
  status: PaymentStatus;
  actualNetworkFee?: string;
  transactionHash?: string;
  explorerUrl?: string;
  failureReason?: string;
  failureCode?: string;
  createdAt: string;
}

export interface ChainSendInput {
  recipientIdentifier: string;
  amount: string;
  asset?: string;
  memo?: string;
  password?: string;
  senderAddress?: string;
  expectedRecipientAddress?: string;
  /** Transaction-bound WebAuthn approval, alternative to `password`. */
  passkeyApproval?: { challengeId: string; response: unknown };
}

function path(chain: ChainId, network: ChainNetwork): string {
  return chain === "ton" ? `/ton/${network}` : `/chains/${chain}/${network}`;
}

/** TON responses predate the chain field; stamp it so callers stay uniform. */
function tag<T extends { chain?: ChainId }>(value: T, chain: ChainId): T & { chain: ChainId } {
  return { ...value, chain: value.chain || chain };
}

export function chainRequestKey(fingerprint: unknown): string {
  const storageKey = `nexuspay_chain_request_${JSON.stringify(fingerprint)}`;
  try {
    const key = crypto.randomUUID();
    sessionStorage.setItem(storageKey, key);
    return key;
  } catch {
    return crypto.randomUUID();
  }
}

export function clearChainRequest(): void {
  try {
    Object.keys(sessionStorage)
      .filter(key => key.startsWith("nexuspay_chain_request_"))
      .forEach(key => sessionStorage.removeItem(key));
  } catch {
    /* Storage unavailable. */
  }
}

export const chainsAPI = {
  networks: async (): Promise<ChainCapability[]> =>
    (await api.get<{ data: ChainCapability[] }>("/chains/networks")).data.data,

  account: async (
    chain: ChainId,
    network: ChainNetwork,
    signal?: AbortSignal,
  ): Promise<ChainAccount> =>
    tag(
      (await api.get<{ data: ChainAccount }>(`${path(chain, network)}/account`, { signal })).data
        .data,
      chain,
    ),

  balances: async (
    chain: ChainId,
    network: ChainNetwork,
    signal?: AbortSignal,
  ): Promise<ChainBalances> =>
    tag(
      (await api.get<{ data: ChainBalances }>(`${path(chain, network)}/balances`, { signal }))
        .data.data,
      chain,
    ),

  quote: async (
    chain: ChainId,
    network: ChainNetwork,
    input: { recipientIdentifier: string; amount: string; asset?: string },
    signal?: AbortSignal,
  ): Promise<ChainFeeQuote> =>
    (
      await api.post<{ data: ChainFeeQuote }>(`${path(chain, network)}/quote`, input, {
        signal,
        timeout: 60_000,
      })
    ).data.data,

  send: async (
    chain: ChainId,
    network: ChainNetwork,
    input: ChainSendInput,
    key: string,
  ): Promise<ChainPayment> =>
    tag(
      (
        await api.post<{ data: ChainPayment }>(`${path(chain, network)}/transfers`, input, {
          headers: { "Idempotency-Key": key },
          timeout: 60_000,
        })
      ).data.data,
      chain,
    ),

  history: async (
    chain: ChainId,
    network: ChainNetwork,
    signal?: AbortSignal,
  ): Promise<ChainPayment[]> =>
    (
      await api.get<{ data: ChainPayment[] }>(`${path(chain, network)}/transfers`, { signal })
    ).data.data.map(payment => tag(payment, chain)),

  status: async (
    chain: ChainId,
    network: ChainNetwork,
    id: string,
  ): Promise<ChainPayment> =>
    tag(
      (await api.get<{ data: ChainPayment }>(`${path(chain, network)}/transfers/${id}`)).data.data,
      chain,
    ),
};
