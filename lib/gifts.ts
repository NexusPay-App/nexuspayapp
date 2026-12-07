import api from "./api";
import { amountUnits } from "./amounts";

export type GiftStatus =
  | "funding_amount"
  | "funding_gas"
  | "pending"
  | "claiming"
  | "claimed"
  | "refunding"
  | "refunded"
  | "failed";

export type GiftFamily = "botchain" | "evm" | "ton" | "solana" | "stellar";

export interface GiftNetworkToken {
  symbol: string;
  decimals: number;
  default?: boolean;
}

export interface GiftNetworkDescriptor {
  network: string;
  family: GiftFamily;
  label: string;
  tokens: GiftNetworkToken[];
  enabled: boolean;
}

export interface GiftView {
  id: string;
  status: GiftStatus;
  amount: string;
  tokenSymbol: string;
  network: string;
  recipientHint: string;
  expiresAt: string | null;
  createdAt: string;
  claimDestination?: string;
  claimTxHash?: string;
  refundTxHash?: string;
  failureReason?: string;
}

export interface CreatedGift extends GiftView {
  code: string;
  claimUrl: string;
}

interface GiftEnvelope<T> {
  success: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

function isHttpError(error: unknown): boolean {
  return !!(error as { response?: unknown })?.response;
}

/** Wrap a transport failure so callers can branch on `error.code`. */
function toGiftError(error: unknown): Error & { code?: string } {
  const failure = error as {
    response?: { data?: { error?: { code?: string; message?: string } } };
    message?: string;
  };
  return Object.assign(
    new Error(
      failure.response?.data?.error?.message ||
        failure.message ||
        "Something went wrong. Please try again.",
    ),
    { code: failure.response?.data?.error?.code, original: error },
  );
}

function envelopeError<T>(envelope: GiftEnvelope<T>): Error & { code?: string } {
  return Object.assign(
    new Error(envelope.error?.message || "Gift request failed."),
    { code: envelope.error?.code || "GIFT_REQUEST_FAILED" },
  );
}

export function giftErrorMessage(error: unknown): string {
  const failure = error as {
    response?: { data?: { error?: { message?: string } } };
    message?: string;
  };
  return (
    failure.response?.data?.error?.message ||
    failure.message ||
    "Something went wrong. Please try again."
  );
}

export function giftErrorCode(error: unknown): string | undefined {
  const failure = error as {
    response?: { data?: { error?: { code?: string } } };
    code?: string;
  };
  return failure.response?.data?.error?.code || failure.code;
}

export const giftAPI = {
  networks: async (signal?: AbortSignal): Promise<GiftNetworkDescriptor[]> => {
    try {
      const response = await api.get<GiftEnvelope<GiftNetworkDescriptor[]>>(
        "/gifts/networks",
        { signal, timeout: 15_000 },
      );
      if (!response.data.success || !response.data.data)
        throw envelopeError(response.data);
      return response.data.data;
    } catch (error) {
      if (isHttpError(error)) throw toGiftError(error);
      throw error;
    }
  },
  create: async (
    input: {
      recipientIdentifier: string;
      amount: string;
      network: string;
      tokenSymbol?: string;
      senderAddress?: string;
      password?: string;
      passkeyApproval?: unknown;
    },
    signal?: AbortSignal,
  ): Promise<CreatedGift> => {
    try {
      const response = await api.post<GiftEnvelope<CreatedGift>>(
        "/gifts",
        input,
        { signal, timeout: 60_000 },
      );
      if (!response.data.success || !response.data.data)
        throw envelopeError(response.data);
      return response.data.data;
    } catch (error) {
      if (isHttpError(error)) throw toGiftError(error);
      throw error;
    }
  },
  lookup: async (code: string, signal?: AbortSignal): Promise<GiftView> => {
    try {
      const response = await api.get<GiftEnvelope<GiftView>>(
        "/gifts/lookup",
        { params: { code }, signal, timeout: 30_000 },
      );
      if (!response.data.success || !response.data.data)
        throw envelopeError(response.data);
      return response.data.data;
    } catch (error) {
      if (isHttpError(error)) throw toGiftError(error);
      throw error;
    }
  },
  claimExternal: async (input: {
    code: string;
    address: string;
  }): Promise<GiftView> => {
    try {
      const response = await api.post<GiftEnvelope<GiftView>>(
        "/gifts/claim/external",
        input,
        { timeout: 60_000 },
      );
      if (!response.data.success || !response.data.data)
        throw envelopeError(response.data);
      return response.data.data;
    } catch (error) {
      if (isHttpError(error)) throw toGiftError(error);
      throw error;
    }
  },
  claimWallet: async (input: { code: string }): Promise<GiftView> => {
    try {
      const response = await api.post<GiftEnvelope<GiftView>>(
        "/gifts/claim/wallet",
        input,
        { timeout: 60_000 },
      );
      if (!response.data.success || !response.data.data)
        throw envelopeError(response.data);
      return response.data.data;
    } catch (error) {
      if (isHttpError(error)) throw toGiftError(error);
      throw error;
    }
  },
  list: async (signal?: AbortSignal): Promise<GiftView[]> => {
    try {
      const response = await api.get<GiftEnvelope<GiftView[]>>("/gifts", {
        signal,
      });
      if (!response.data.success || !response.data.data)
        throw envelopeError(response.data);
      return response.data.data;
    } catch (error) {
      if (isHttpError(error)) throw toGiftError(error);
      throw error;
    }
  },
};

/** Uppercase alphanumerics only, capped at the 12 characters a code holds. */
export function stripGiftCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
}

/** Live-format typed input as XXXX-XXXX-XXXX. */
export function formatGiftCodeInput(raw: string): string {
  const clean = stripGiftCode(raw);
  return [clean.slice(0, 4), clean.slice(4, 8), clean.slice(8, 12)]
    .filter((part) => part.length > 0)
    .join("-");
}

export function isGiftActive(status: GiftStatus): boolean {
  return (
    status === "funding_amount" ||
    status === "funding_gas" ||
    status === "pending" ||
    status === "claiming" ||
    status === "refunding"
  );
}

export const giftStatusLabels: Record<GiftStatus, string> = {
  funding_amount: "Securing funds…",
  funding_gas: "Securing network fee…",
  pending: "Ready to claim",
  claiming: "Claim in progress…",
  claimed: "Claimed",
  refunding: "Expiring — returning to sender…",
  refunded: "Returned to sender",
  failed: "Could not be completed",
};

/** Which stack a gift network belongs to (drives address rules and explorers). */
export function giftFamily(network: string): GiftFamily {
  if (network.startsWith("botchain")) return "botchain";
  if (network.startsWith("ton")) return "ton";
  if (network.startsWith("solana")) return "solana";
  if (network.startsWith("stellar")) return "stellar";
  return "evm";
}

const EXPLORERS: Record<string, string> = {
  botchain: "https://scan.botchain.ai",
  "botchain-testnet": "https://scan.botchain.ai",
  base: "https://basescan.org",
  arbitrum: "https://arbiscan.io",
  ethereum: "https://etherscan.io",
  arc: "https://explorer.arc.io",
  ton: "https://tonscan.org",
  "ton-testnet": "https://testnet.tonscan.org",
  solana: "https://explorer.solana.com",
  "solana-testnet": "https://explorer.solana.com",
  stellar: "https://stellar.expert/explorer/public",
  "stellar-testnet": "https://stellar.expert/explorer/testnet",
};

export function giftExplorerTxUrl(hash: string, network = "botchain"): string {
  const explorer = EXPLORERS[network] || EXPLORERS.botchain;
  const cluster =
    network === "solana-testnet" ? "?cluster=testnet" : "";
  return `${explorer}/tx/${hash}${cluster}`;
}

const EVM_ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const TON_RAW_ADDRESS = /^-?\d+:[0-9a-fA-F]{64}$/;
const TON_FRIENDLY_ADDRESS = /^[A-Za-z0-9_-]{48}$/;
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const STELLAR_ADDRESS = /^G[A-Z2-7]{55}$/;

/**
 * Client-side claim destination check. The server validates authoritatively;
 * this only improves the first-run UX (placeholder, message, maxLength).
 */
export function validateClaimAddress(network: string, raw: string): boolean {
  const value = raw.trim();
  switch (giftFamily(network)) {
    case "botchain":
    case "evm":
      return EVM_ADDRESS.test(value);
    case "ton":
      return TON_RAW_ADDRESS.test(value) || TON_FRIENDLY_ADDRESS.test(value);
    case "solana":
      return SOLANA_ADDRESS.test(value);
    case "stellar":
      return STELLAR_ADDRESS.test(value);
  }
}

export function claimAddressPlaceholder(network: string): string {
  switch (giftFamily(network)) {
    case "botchain":
    case "evm":
      return "0x…";
    case "ton":
      return "EQ… or 0:…";
    case "solana":
      return "Base58 address";
    case "stellar":
      return "G…";
  }
}

export function claimAddressError(network: string): string {
  switch (giftFamily(network)) {
    case "botchain":
    case "evm":
      return "Enter a valid wallet address (0x…, 40 hex characters).";
    case "ton":
      return "Enter a valid TON address (0:… raw or EQ… friendly).";
    case "solana":
      return "Enter a valid Solana address (32–44 base58 characters).";
    case "stellar":
      return "Enter a valid Stellar address (G…, 56 characters).";
  }
}

export function claimAddressMaxLength(network: string): number {
  switch (giftFamily(network)) {
    case "botchain":
    case "evm":
      return 42;
    case "ton":
      return 48;
    case "solana":
      return 44;
    case "stellar":
      return 56;
  }
}

export interface GiftBalance {
  /** Human-readable units, e.g. "1.5". */
  balance: string;
  /** Exact base units when the source provides them — enables strict checks. */
  balanceUnits?: string;
}

interface BalanceRow {
  symbol?: string;
  decimals?: number;
  balance?: string;
  balanceUnits?: string;
}

/**
 * Best-effort balance for the selected gift network. Returns null when the
 * deployment has no balance source for that chain (the server still enforces
 * caps and sufficiency on submit).
 */
export async function giftBalance(
  network: string,
  token: GiftNetworkToken,
  signal?: AbortSignal,
): Promise<GiftBalance | null> {
  const family = giftFamily(network);
  const serviceNetwork = network.endsWith("-testnet") ? "testnet" : "mainnet";
  try {
    if (family === "botchain") {
      const response = await api.get<{ data: { balances: BalanceRow[] } }>(
        `/botchain/${network}/balances`,
        { signal },
      );
      const row = response.data.data.balances.find(
        (item) => item.symbol === token.symbol,
      );
      if (!row) return null;
      return {
        balance: row.balance ?? "0",
        balanceUnits: row.balanceUnits,
      };
    }
    if (family === "ton") {
      const response = await api.get<{ data: { balances: BalanceRow[] } }>(
        `/ton/${serviceNetwork}/balances`,
        { signal },
      );
      const row = response.data.data.balances.find(
        (item) => item.symbol === token.symbol,
      );
      if (!row) return null;
      const units = amountUnits(row.balance ?? "0", row.decimals ?? token.decimals);
      return {
        balance: row.balance ?? "0",
        balanceUnits: units !== null ? units.toString() : undefined,
      };
    }
    if (family === "solana" || family === "stellar") {
      const response = await api.get<{ data: { balances: BalanceRow[] } }>(
        `/chains/${family}/${serviceNetwork}/balances`,
        { signal },
      );
      const row = response.data.data.balances.find(
        (item) => item.symbol === token.symbol,
      );
      if (!row) return null;
      return {
        balance: row.balance ?? "0",
        balanceUnits: row.balanceUnits,
      };
    }
    // EVM: /token/balance reports primary chains as human-readable numbers.
    const response = await api.get<{
      data: {
        balances?: Record<string, Record<string, number>>;
        supportedChains?: string[];
      };
    }>("/token/balance", { signal });
    const supported = response.data.data.supportedChains;
    if (supported && !supported.includes(network)) return null;
    const value = response.data.data.balances?.[network]?.[token.symbol];
    if (typeof value !== "number") {
      // Missing key means a zero balance on this endpoint.
      return { balance: "0", balanceUnits: "0" };
    }
    const text = String(value);
    const units = amountUnits(text, token.decimals);
    return {
      balance: text,
      balanceUnits: units !== null ? units.toString() : undefined,
    };
  } catch {
    return null;
  }
}
