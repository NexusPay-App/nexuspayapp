"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Fingerprint,
  Gift,
  Loader2,
  LockKeyhole,
  RefreshCw,
  Eye,
  EyeOff,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { startRegistration } from "@simplewebauthn/browser";
import { usePaymentNetworks } from "@/hooks/usePaymentNetworks";
import { useCrypto } from "@/hooks/useCrypto";
import { useAuth } from "@/context/AuthContext";
import { cryptoConverter } from "@/lib/crypto-converter";
import { botAPI, isBotNetwork } from "@/lib/botchain";
import { giftErrorCode } from "@/lib/gifts";
import api from "@/lib/api";
import {
  chainsAPI,
  chainRequestKey,
  type ChainCapability,
  type ChainId,
  type ChainNetwork,
  type ChainPayment,
} from "@/lib/chains";
import { approvePaymentWithPasskey } from "@/lib/paymentPasskeys";
import { amountUnits as units } from "@/lib/amounts";
import {
  validateRecipientIdentifier,
  normalizeRecipientPhone,
} from "@/lib/crypto";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

function message(error: unknown): string {
  const failure = error as {
    response?: { data?: { error?: { message?: string }; message?: string } };
    message?: string;
  };
  return (
    failure.response?.data?.error?.message ||
    failure.response?.data?.message ||
    failure.message ||
    "Unable to complete this request. Please try again."
  );
}

const field =
  "w-full rounded-xl border border-white/20 bg-transparent [color-scheme:dark] [&>option]:bg-[#0D1718] px-3.5 py-3 text-sm text-white outline-none transition focus:border-[#39BED3] focus:ring-2 focus:ring-[#0795B0]/20 disabled:opacity-50";
const primary =
  "flex w-full items-center justify-center gap-2 rounded-xl bg-[#0795B0] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#06849C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#39BED3] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0E1617] disabled:cursor-not-allowed disabled:opacity-40";

type SendNetwork = {
  id: string;
  name: string;
  tokens: { symbol: string; name: string; decimals: number }[];
  transfers?: boolean;
  merchantPayments?: boolean;
  gasToken?: string;
  nonEvm?: {
    chain: ChainId;
    network: ChainNetwork;
    reserve: string;
    fee: string;
  };
};

type FeeQuote = {
  recipient: string;
  maxNetworkFee: string;
  feeCurrency: string;
  totalDebit: string;
  expiresAt: string;
};

/** Format a bigint token amount back to a decimal string. */
function formatUnits(value: bigint, decimals: number): string {
  const base = BigInt(10) ** BigInt(decimals);
  const whole = value / base;
  const fraction = (value % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

/**
 * Gift network that can fund a send on this chain. Send ids are either a
 * botchain/EVM name or `family:network` for Stellar/Solana; undefined means
 * the chain has no gifting path, so no gift shortcut is offered.
 */
function giftNetworkForChain(chain: string): string | undefined {
  if (isBotNetwork(chain)) return chain;
  if (["base", "arbitrum", "ethereum", "arc"].includes(chain)) return chain;
  const [family, network] = chain.split(":");
  if (
    (family === "stellar" || family === "solana") &&
    (network === "mainnet" || network === "testnet")
  )
    return network === "testnet" ? `${family}-testnet` : family;
  return undefined;
}

export const SendTokenForm = () => {
  const { user } = useAuth();
  const {
    sendToken,
    sendFormData,
    updateSendForm,
    resetSendForm,
    sendTokenLoading,
    sendTokenData,
  } = useCrypto();
  const { chain, tokenType, amount, recipientIdentifier } = sendFormData;
  const searchParams = useSearchParams();
  useEffect(() => {
    const recipient = searchParams.get("recipient");
    if (recipient) updateSendForm("recipientIdentifier", recipient);
    const chainParam =
      searchParams.get("chain") ||
      searchParams.get("network") ||
      searchParams.get("chainId");
    if (chainParam) updateSendForm("chain", chainParam);
    const tokenParam =
      searchParams.get("token") ||
      searchParams.get("tokenType") ||
      searchParams.get("asset") ||
      searchParams.get("coin");
    if (tokenParam) updateSendForm("tokenType", tokenParam);
  }, [searchParams, updateSendForm]);
  const { networks: legacyNetworks } = usePaymentNetworks(chain);
  // Stellar and Solana are read from their own capability feed; they are not
  // part of the legacy EVM network list. Testnet is included while enabled so
  // faucet funds can be moved during testing.
  const chainNetworks = useQuery<SendNetwork[]>({
    queryKey: ["send-chain-networks"],
    queryFn: async ({ signal }) => {
      const response = await api.get<{ data: ChainCapability[] }>("/chains/networks", {
        signal,
      });
      return response.data.data
        .filter(
          (item) =>
            item.enabled &&
            item.transfers !== false &&
            (item.chain === "stellar" || item.chain === "solana"),
        )
        .map((item) => ({
          id: `${item.chain}:${item.id}`,
          name: item.name,
          tokens: (item.assets || []).map((asset) => ({
            symbol: asset.symbol,
            name: asset.name,
            decimals: asset.decimals,
          })),
          transfers: item.transfers,
          gasToken: item.tokenSymbol,
          nonEvm: {
            chain: item.chain as ChainId,
            network: item.id as ChainNetwork,
            reserve: item.reserve,
            fee: item.fee || "0",
          },
        }));
    },
    staleTime: 300_000,
    retry: 1,
  });
  const networks: SendNetwork[] = [...legacyNetworks, ...(chainNetworks.data || [])];
  const network = networks.find((item) => item.id === chain);
  const nonEvm = network?.nonEvm;
  const tokens = network?.tokens || [];
  const token = tokens.find((item) => item.symbol === tokenType);
  const native = isBotNetwork(chain) && tokenType === "BOT";
  // BOT on BOT networks; the native coin on Stellar/Solana; the network's gas
  // token (USDC on Arc) elsewhere; ETH by default.
  const gasLabel = nonEvm
    ? network?.gasToken ?? "XLM"
    : isBotNetwork(chain)
      ? "BOT"
      : network?.gasToken ?? "ETH";
  const [error, setError] = useState("");
  const [review, setReview] = useState(false);
  const [giftCta, setGiftCta] = useState(false);
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmationMethod, setConfirmationMethod] = useState<
    "passkey" | "password"
  >("password");
  const [passwordReady, setPasswordReady] = useState(false);
  const [setupMode, setSetupMode] = useState<"idle" | "password">("idle");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupError, setSetupError] = useState("");
  const [showResult, setShowResult] = useState(false);
  const [chainResult, setChainResult] = useState<ChainPayment | null>(null);
  const [chainResultUsd, setChainResultUsd] = useState<string | null>(null);
  const [sendResultUsd, setSendResultUsd] = useState<string | null>(null);
  useEffect(() => {
    if (!chainResult) {
      setChainResultUsd(null);
      return;
    }
    let active = true;
    void cryptoConverter
      .convertCryptoToFiat(Number(chainResult.amount), chainResult.tokenSymbol, "USD")
      .then((result) => {
        if (!active) return;
        setChainResultUsd(
          result.fiatAmount.toLocaleString("en-US", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          }),
        );
      })
      .catch(() => {
        if (active) setChainResultUsd(null);
      });
    return () => {
      active = false;
    };
  }, [chainResult]);

  useEffect(() => {
    if (!showResult || !sendTokenData?.data) {
      setSendResultUsd(null);
      return;
    }
    const payment = sendTokenData.data as { amount?: string; tokenSymbol?: string };
    if (!payment.amount || !payment.tokenSymbol) {
      setSendResultUsd(null);
      return;
    }
    let active = true;
    void cryptoConverter
      .convertCryptoToFiat(Number(payment.amount), payment.tokenSymbol, "USD")
      .then((result) => {
        if (!active) return;
        setSendResultUsd(
          result.fiatAmount.toLocaleString("en-US", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          }),
        );
      })
      .catch(() => {
        if (active) setSendResultUsd(null);
      });
    return () => {
      active = false;
    };
  }, [showResult, sendTokenData]);
  const [maxLoading, setMaxLoading] = useState(false);
  const [gasReserve, setGasReserve] = useState("");
  const sending = useRef(false);
  const requestKey = useRef("");
  const maxRequest = useRef<AbortController | null>(null);
  const chainPoll = useRef<{ id: string; attempts: number }>({
    id: "",
    attempts: 0,
  });

  const wallet = useQuery({
    queryKey: ["send-balance", user?.walletAddress, chain],
    enabled: !!user && !!network,
    queryFn: async ({ signal }) => {
      if (nonEvm) {
        const data = await chainsAPI.balances(nonEvm.chain, nonEvm.network, signal);
        return {
          address: data.address,
          balances: Object.fromEntries(
            data.balances.map((row) => [row.symbol, row.balance]),
          ) as Record<string, string>,
        };
      }
      if (isBotNetwork(chain)) {
        const data = await botAPI.balance(chain, signal);
        return {
          address: data.address,
          balances: Object.fromEntries(
            data.balances.map((row) => [row.symbol, row.balance]),
          ) as Record<string, string>,
        };
      }
      const response = await api.get(`/token/balance/${chain}`, {
        signal,
        params: { refresh: true },
      });
      if (!response.data.success || !response.data.data.exactBalances)
        throw new Error(
          "Your balance could not be verified. Refresh to try again.",
        );
      return {
        address: response.data.data.walletAddress as string,
        balances: response.data.data.exactBalances as Record<string, string>,
      };
    },
    staleTime: 15_000,
    refetchInterval: review || showResult ? false : 30_000,
    retry: 1,
  });
  const passkeys = useQuery<{ id: string }[]>({
    queryKey: ["account-passkeys", user?.id],
    queryFn: async () => (await api.get("/auth/passkeys")).data.data,
    enabled: !!user?.id,
    staleTime: 60_000,
    retry: 1,
  });
  const hasPasskey = !!passkeys.data?.length;
  const passwordSet = !!user?.hasPassword || passwordReady;
  const canConfirm = passwordSet || hasPasskey;
  const queryClient = useQueryClient();

  // A chain transfer is recorded once it is broadcast, before the ledger
  // confirms it. Reconcile it until the card can show the real outcome.
  useEffect(() => {
    const payment = chainResult;
    if (
      !payment ||
      payment.status === "confirmed" ||
      payment.status === "failed"
    )
      return;
    if (chainPoll.current.id !== payment.id)
      chainPoll.current = { id: payment.id, attempts: 0 };
    if (chainPoll.current.attempts >= 40) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      chainPoll.current.attempts += 1;
      try {
        const next = await chainsAPI.status(
          payment.chain,
          payment.network,
          payment.id,
        );
        if (cancelled) return;
        setChainResult(next);
        if (next.status === "confirmed") {
          window.dispatchEvent(new Event("nexuspay:transactions-updated"));
          void queryClient.invalidateQueries({ queryKey: ["send-balance"] });
          // Home's asset list keeps its own query; refresh it so the new
          // balance and dollar value appear without waiting for the poll.
          void queryClient.invalidateQueries({ queryKey: ["wallet-balance"] });
        }
      } catch {
        // Transient read failure; the next tick retries.
      }
    }, 3000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [chainResult, queryClient]);

  // Configure a first credential without leaving the pending payment.
  const savePassword = async () => {
    if (setupBusy) return;
    if (newPassword !== confirmNewPassword) {
      setSetupError("Passwords do not match.");
      return;
    }
    setSetupBusy(true);
    setSetupError("");
    try {
      await api.post("/auth/settings/password", { password: newPassword });
      setPasswordReady(true);
      setPassword(newPassword);
      setNewPassword("");
      setConfirmNewPassword("");
      setSetupMode("idle");
      setConfirmationMethod("password");
    } catch (failure) {
      setSetupError(message(failure));
    } finally {
      setSetupBusy(false);
    }
  };

  const enrollPasskey = async () => {
    if (setupBusy) return;
    setSetupBusy(true);
    setSetupError("");
    try {
      // A password lets the server confirm this request even when the sign-in
      // is older than the fresh-auth window.
      const currentPassword = password || (passwordReady ? newPassword : "");
      const options = (
        await api.post(
          "/auth/passkeys/register/options",
          currentPassword ? { currentPassword } : {},
        )
      ).data.data;
      const response = await startRegistration({ optionsJSON: options.options });
      await api.post("/auth/passkeys/register/verify", {
        challengeId: options.challengeId,
        response,
      });
      await queryClient.invalidateQueries({
        queryKey: ["account-passkeys", user?.id],
      });
      setConfirmationMethod("passkey");
      setSetupMode("idle");
    } catch (failure) {
      const e = failure as {
        name?: string;
        cause?: { name?: string };
        response?: { status?: number; data?: { error?: { code?: string } } };
      };
      if (
        e.response?.data?.error?.code === "REAUTH_REQUIRED" ||
        e.response?.status === 403
      ) {
        setSetupMode("password");
        setSetupError("Create a password first, then add your passkey.");
      } else if (
        e.name === "NotAllowedError" ||
        e.cause?.name === "NotAllowedError"
      ) {
        setSetupError("Passkey setup was cancelled. You can try again.");
      } else {
        setSetupError(message(failure));
      }
    } finally {
      setSetupBusy(false);
    }
  };

  const balance = wallet.isError ? undefined : wallet.data?.balances[tokenType];
  const decimals = token?.decimals ?? 6;
  const amountUnits = units(amount, decimals);
  const balanceUnits = balance === undefined ? null : units(balance, decimals);
  const overBalance =
    amountUnits !== null && balanceUnits !== null && amountUnits > balanceUnits;
  const recipient = normalizeRecipientPhone(recipientIdentifier.trim());
  const stellarAddress = /^G[A-Z2-7]{55}$/;
  const solanaAddress = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const phoneOrEmail =
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) ||
    /^\+\d{8,15}$/.test(recipient);
  const validRecipient = nonEvm
    ? phoneOrEmail ||
      (nonEvm.chain === "stellar"
        ? stellarAddress.test(recipient)
        : solanaAddress.test(recipient))
    : validateRecipientIdentifier(recipient) && !stellarAddress.test(recipient);
  const fee = useQuery<FeeQuote>({
    queryKey: [
      "send-fee",
      user?.walletAddress,
      chain,
      tokenType,
      amount,
      recipient,
    ],
    enabled: review && (isBotNetwork(chain) || !!nonEvm) && !sendTokenLoading,
    queryFn: async ({ signal }) => {
      if (nonEvm) {
        const quote = await chainsAPI.quote(
          nonEvm.chain,
          nonEvm.network,
          { recipientIdentifier: recipient, amount, asset: tokenType },
          signal,
        );
        return {
          recipient: quote.recipient,
          maxNetworkFee: quote.maxNetworkFee,
          feeCurrency: quote.feeCurrency,
          totalDebit: quote.totalDebit,
          expiresAt: quote.expiresAt,
        };
      }
      if (!isBotNetwork(chain)) throw new Error("Unsupported network");
      const quote = await botAPI.quote(
        chain,
        { recipientIdentifier: recipient, amount, tokenSymbol: tokenType },
        signal,
      );
      return {
        recipient: quote.recipient,
        maxNetworkFee: quote.maxNetworkFee,
        feeCurrency: quote.feeCurrency,
        totalDebit: quote.totalBotDebit,
        expiresAt: quote.expiresAt,
      };
    },
    retry: false,
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
  const feeRequired = isBotNetwork(chain);
  const feeNeeded = feeRequired || !!nonEvm;
  const feeReady =
    !feeNeeded ||
    (!!fee.data &&
      !fee.isError &&
      !fee.isFetching &&
      Date.parse(fee.data.expiresAt) > Date.now());
  // The recipient has no NexusPay account: offer the gift flow instead. This
  // applies to every giftable chain, so a refused Stellar/Solana/EVM send can
  // still go through as a claimable gift without re-entering the details.
  const giftNetwork = giftNetworkForChain(chain);
  const recipientMissing =
    !!giftNetwork &&
    (giftCta ||
      (fee.isError && giftErrorCode(fee.error) === "RECIPIENT_NOT_FOUND"));
  const giftHref = `/gift?recipient=${encodeURIComponent(recipient)}&amount=${encodeURIComponent(amount)}&network=${encodeURIComponent(giftNetwork ?? "")}`;
  const canReview =
    !!network &&
    network.transfers !== false &&
    !!token &&
    !!wallet.data?.address &&
    balanceUnits !== null &&
    amountUnits !== null &&
    amountUnits > BigInt(0) &&
    !overBalance &&
    validRecipient &&
    !maxLoading;

  useEffect(() => {
    if (tokens.length && !tokens.some((item) => item.symbol === tokenType))
      updateSendForm(
        "tokenType",
        tokens.find((item) => item.symbol === network?.gasToken)?.symbol ||
          tokens.find((item) => item.symbol === "USDT")?.symbol ||
          tokens[0].symbol,
      );
  }, [tokens, tokenType, updateSendForm, network?.gasToken]);
  useEffect(() => () => maxRequest.current?.abort(), []);

  const change = (name: keyof typeof sendFormData, value: string) => {
    maxRequest.current?.abort();
    setMaxLoading(false);
    setGasReserve("");
    setError("");
    setGiftCta(false);
    if (name === "chain" || name === "tokenType") updateSendForm("amount", "");
    updateSendForm(name, value);
  };

  const useMax = async () => {
    if (native && !validRecipient) {
      setError(
        "Enter the recipient first so we can estimate the BOT network fee.",
      );
      return;
    }
    const controller = new AbortController();
    maxRequest.current?.abort();
    maxRequest.current = controller;
    setMaxLoading(true);
    setError("");
    try {
      if (native && isBotNetwork(chain)) {
        const quote = await botAPI.max(chain, recipient, controller.signal);
        if (controller.signal.aborted) return;
        updateSendForm("amount", quote.amount);
        setGasReserve(quote.gasReserve);
      } else {
        const fresh = await wallet.refetch();
        if (controller.signal.aborted) return;
        const available = fresh.data?.balances[tokenType];
        if (fresh.isError || available === undefined)
          throw new Error(
            "Your balance could not be verified. Refresh to try again.",
          );
        if (nonEvm && tokenType === network?.gasToken) {
          // Native sends keep the account reserve and the network fee in-wallet.
          const availableUnits = units(available, decimals) ?? BigInt(0);
          const kept =
            (units(nonEvm.reserve, decimals) ?? BigInt(0)) +
            (units(nonEvm.fee, decimals) ?? BigInt(0));
          const spendable = availableUnits - kept;
          updateSendForm(
            "amount",
            spendable > BigInt(0) ? formatUnits(spendable, decimals) : "0",
          );
        } else {
          updateSendForm("amount", available);
        }
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(message(failure));
    } finally {
      if (maxRequest.current === controller) setMaxLoading(false);
    }
  };

  const openReview = (event: FormEvent) => {
    event.preventDefault();
    if (!canReview) return;
    setError("");
    updateSendForm("recipientIdentifier", recipient);
    updateSendForm("amount", amount.replace(/^0+(?=\d)/, ""));
    setPasswordVisible(false);
    setConfirmationMethod(hasPasskey ? "passkey" : "password");
    if (nonEvm)
      requestKey.current = chainRequestKey({
        chain,
        tokenType,
        recipient,
        amount,
      });
    setReview(true);
  };

  const confirm = async (event: FormEvent) => {
    event.preventDefault();
    if (
      sending.current ||
      (confirmationMethod === "passkey" ? !hasPasskey : !password.trim()) ||
      !wallet.data?.address
    )
      return;
    if (!feeReady) {
      setError("Refresh the network fee before confirming.");
      void fee.refetch();
      return;
    }
    if (nonEvm) {
      sending.current = true;
      setError("");
      try {
        const passkeyApproval =
          confirmationMethod === "passkey"
            ? await approvePaymentWithPasskey({
                kind: "send",
                recipientIdentifier: recipient,
                amount,
                senderAddress: wallet.data.address,
                chain: `${nonEvm.chain}:${nonEvm.network}`,
                tokenSymbol: tokenType,
              })
            : undefined;
        const payment = await chainsAPI.send(
          nonEvm.chain,
          nonEvm.network,
          {
            recipientIdentifier: recipient,
            amount,
            asset: tokenType,
            senderAddress: wallet.data.address,
            ...(confirmationMethod === "password" ? { password } : {}),
            ...(passkeyApproval ? { passkeyApproval } : {}),
            ...(fee.data?.recipient
              ? { expectedRecipientAddress: fee.data.recipient }
              : {}),
          },
          requestKey.current ||
            chainRequestKey({ chain, tokenType, recipient, amount }),
        );
        setReview(false);
        setChainResult(payment);
        window.dispatchEvent(new Event("nexuspay:transactions-updated"));
        void queryClient.invalidateQueries({ queryKey: ["wallet-balance"] });
        void queryClient.invalidateQueries({ queryKey: ["chain-balance"] });
        void wallet.refetch();
      } catch (failure) {
        setError(message(failure));
      } finally {
        setPasswordVisible(false);
        setPassword("");
        sending.current = false;
      }
      return;
    }
    sending.current = true;
    setError("");
    try {
      const maxNetworkFee = feeRequired ? fee.data!.maxNetworkFee : undefined;
      const passkeyApproval =
        confirmationMethod === "passkey"
          ? await approvePaymentWithPasskey({
              kind: "send",
              recipientIdentifier: recipient,
              amount,
              senderAddress: wallet.data.address,
              chain,
              tokenSymbol: tokenType,
              ...(maxNetworkFee ? { maxNetworkFee } : {}),
            })
          : undefined;
      const response = await sendToken({
        recipientIdentifier: recipient,
        amount,
        senderAddress: wallet.data.address,
        chain,
        tokenSymbol: tokenType,
        ...(confirmationMethod === "password" ? { password } : {}),
        ...(passkeyApproval ? { passkeyApproval } : {}),
        ...(maxNetworkFee ? { maxNetworkFee } : {}),
      });
      if (!response?.success)
        throw new Error(
          response?.message ||
            "Payment could not be submitted. Check your transaction history before retrying.",
        );
      setReview(false);
      setShowResult(true);
      void wallet.refetch();
    } catch (failure) {
      setError(message(failure));
      if (
        isBotNetwork(chain) &&
        giftErrorCode(failure) === "RECIPIENT_NOT_FOUND"
      )
        setGiftCta(true);
    } finally {
      setPasswordVisible(false);
      setPassword("");
      sending.current = false;
    }
  };

  if (chainResult) {
    const confirmed = chainResult.status === "confirmed";
    const failed = chainResult.status === "failed";
    return (
      <section className="w-full text-white" aria-live="polite">
        <div
          className={`mb-6 flex h-12 w-12 items-center justify-center rounded-full ${failed ? "bg-red-400/10 text-red-300" : confirmed ? "bg-emerald-400/10 text-emerald-300" : "bg-[#0795B0]/15 text-[#39BED3]"}`}
        >
          {confirmed ? (
            <Check size={24} />
          ) : failed ? (
            <span className="text-2xl">×</span>
          ) : (
            <Loader2 className="animate-spin" size={24} />
          )}
        </div>
        <h2 className="text-2xl font-semibold">
          {confirmed
            ? "Payment confirmed"
            : failed
              ? "Payment failed"
              : "Payment submitted"}
        </h2>
        <p className="mt-2 text-sm leading-6 text-white/55">
          {confirmed
            ? `Your transfer is complete and confirmed${network?.name ? ` on ${network.name}` : ""}.`
            : failed
              ? chainResult.failureReason || "The transfer could not be completed."
              : "Waiting for network confirmation. You can safely leave this page and follow the payment in your history."}
        </p>
        <p className="mt-7 break-all text-3xl font-semibold tracking-tight">
          {chainResult.amount}{" "}
          <span className="text-lg text-white/50">
            {chainResult.tokenSymbol}
          </span>
        </p>
        {chainResultUsd && (
          <p className="mt-1 text-sm text-white/45">
            ≈ ${chainResultUsd} USD
          </p>
        )}
        <p className="mt-3 break-all text-sm text-white/65">
          To {chainResult.recipient}
        </p>
        <p className="mt-1 text-sm text-white/40">
          {network?.name || chainResult.chain}
        </p>
        {confirmed && chainResult.transactionHash && (
          <p className="mt-2 break-all font-mono text-[11px] text-white/30">
            {chainResult.transactionHash}
          </p>
        )}
        {chainResult.actualNetworkFee && (
          <p className="mt-4 text-sm text-white/65">
            Network fee paid: {chainResult.actualNetworkFee} {gasLabel}
          </p>
        )}
        {chainResult.explorerUrl && (
          <a
            className="mt-5 inline-flex items-center gap-1 text-sm text-[#39BED3]"
            href={chainResult.explorerUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            View on explorer <ArrowUpRight size={16} />
          </a>
        )}
        <Link href="/home" className={`${primary} mt-8`}>
          Back to wallet
        </Link>
        {(confirmed || failed) && (
          <button
            type="button"
            onClick={() => {
              resetSendForm();
              setChainResult(null);
              void wallet.refetch();
              setError("");
            }}
            className="mt-4 w-full text-sm text-white/60"
          >
            Make another payment
          </button>
        )}
      </section>
    );
  }

  if (showResult && sendTokenData) {
    const payment = sendTokenData.data;
    const status = payment.botStatus || payment.transaction?.status;
    const confirmed =
      status === "confirmed" || status === "success" || status === "completed";
    const failed = status === "failed";
    return (
      <section className="w-full text-white" aria-live="polite">
        <div
          className={`mb-6 flex h-12 w-12 items-center justify-center rounded-full ${failed ? "bg-red-400/10 text-red-300" : "bg-[#0795B0]/15 text-[#39BED3]"}`}
        >
          {confirmed ? (
            <Check size={24} />
          ) : failed ? (
            <span className="text-2xl">×</span>
          ) : (
            <Loader2 className="animate-spin" size={24} />
          )}
        </div>
        <h2 className="text-2xl font-semibold">
          {confirmed
            ? "Payment confirmed"
            : failed
              ? "Payment failed"
              : "Payment submitted"}
        </h2>
        <p className="mt-2 text-sm leading-6 text-white/55">
          {confirmed
            ? "Your transfer is complete."
            : failed
              ? sendTokenData.message
              : "Waiting for network confirmation. You can safely leave this page and follow the payment in your history."}
        </p>
        <p className="mt-7 break-all text-3xl font-semibold tracking-tight">
          {payment.amount}{" "}
          <span className="text-lg text-white/50">{payment.tokenSymbol}</span>
        </p>
        {sendResultUsd && (
          <p className="mt-1 text-sm text-white/45">
            ≈ ${sendResultUsd} USD
          </p>
        )}
        <p className="mt-3 break-all text-sm text-white/65">
          To {payment.recipient.identifier || payment.recipient.address}
        </p>
        <p className="mt-1 text-sm text-white/40">
          {networks.find((item) => item.id === payment.chain)?.name ||
            payment.chain}
        </p>
        {payment.actualNetworkFee && (
          <p className="mt-4 text-sm text-white/65">
            Network fee paid: {payment.actualNetworkFee} BOT
          </p>
        )}
        {payment.explorerUrl && (
          <a
            className="mt-5 inline-flex items-center gap-1 text-sm text-[#39BED3]"
            href={payment.explorerUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            View on explorer <ArrowUpRight size={16} />
          </a>
        )}
        <Link href="/home" className={`${primary} mt-8`}>
          Back to wallet
        </Link>
        {(confirmed || failed) && (
          <button
            type="button"
            onClick={() => {
              resetSendForm();
              setShowResult(false);
              void wallet.refetch();
              setGasReserve("");
              setError("");
            }}
            className="mt-4 w-full text-sm text-white/60"
          >
            Make another payment
          </button>
        )}
      </section>
    );
  }

  return (
    <section className="w-full text-white">
      <form onSubmit={openReview} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="chain"
              className="mb-2 block text-xs font-medium text-white/55"
            >
              Network
            </label>
            <select
              id="chain"
              className={field}
              value={chain}
              onChange={(event) => change("chain", event.target.value)}
              disabled={!networks.length}
            >
              {!networks.length && <option>Loading networks…</option>}
              {networks.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                  {item.transfers === false ? " · Unavailable" : ""}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor="tokenType"
              className="mb-2 block text-xs font-medium text-white/55"
            >
              Asset
            </label>
            <select
              id="tokenType"
              className={field}
              value={tokenType}
              onChange={(event) => change("tokenType", event.target.value)}
              disabled={!tokens.length}
            >
              {!tokens.length && <option>Loading…</option>}
              {tokens.map((item) => (
                <option key={item.symbol} value={item.symbol}>
                  {item.symbol}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label
            htmlFor="recipientIdentifier"
            className="mb-2 block text-sm font-medium"
          >
            Recipient
          </label>
          <input
            id="recipientIdentifier"
            className={field}
            value={recipientIdentifier}
            onChange={(event) =>
              change("recipientIdentifier", event.target.value)
            }
            placeholder="Phone, email or wallet address"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={254}
            required
            aria-describedby="recipient-help"
          />
          <p
            id="recipient-help"
            className="mt-2 text-xs leading-5 text-white/40"
          >
            Use a NexusPay phone or email, or an address on{" "}
            {network?.name || "this network"}.
          </p>
        </div>
        <div className="rounded-2xl border border-white/20 bg-transparent p-4 focus-within:border-[#0795B0]/70">
          <label
            htmlFor="amount"
            className="block text-sm font-medium text-white/65"
          >
            Amount
          </label>
          <div className="mt-2 flex items-center gap-3">
            <input
              id="amount"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              className="min-w-0 flex-1 bg-transparent py-1 text-3xl font-medium tracking-tight text-white outline-none placeholder:text-white/20 sm:text-4xl"
              placeholder="0.00"
              value={amount}
              onChange={(event) => {
                if (
                  /^\d*\.?\d*$/.test(event.target.value) &&
                  event.target.value.length <= 80
                )
                  change("amount", event.target.value);
              }}
              required
              aria-describedby="available-balance amount-error"
              aria-invalid={overBalance || (!!amount && amountUnits === null)}
            />
            <span className="text-base font-medium text-white/60">
              {tokenType}
            </span>
          </div>
          <div className="mt-3 flex items-start justify-between gap-3 border-t border-white/5 pt-3">
            <div
              className="min-w-0 text-xs leading-5 text-white/50"
              id="available-balance"
              aria-live="polite"
            >
              {wallet.isPending ? (
                "Checking balance…"
              ) : balance === undefined ? (
                "Balance unavailable"
              ) : (
                <>
                  Available{" "}
                  <span className="break-all text-white/80">
                    {balance} {tokenType}
                  </span>
                </>
              )}
              <button
                type="button"
                aria-label="Refresh available balance"
                title="Refresh balance"
                disabled={wallet.isFetching || maxLoading}
                onClick={() => void wallet.refetch()}
                className="ml-2 inline-flex align-middle text-white/40 hover:text-[#39BED3] disabled:opacity-40"
              >
                <RefreshCw
                  size={12}
                  className={wallet.isFetching ? "animate-spin" : ""}
                />
              </button>
            </div>
            <button
              type="button"
              onClick={useMax}
              disabled={
                balanceUnits === null ||
                balanceUnits <= BigInt(0) ||
                maxLoading ||
                wallet.isFetching
              }
              className="flex shrink-0 items-center gap-1 rounded-md bg-[#0795B0]/15 px-2.5 py-1 text-xs font-semibold text-[#4BC9DE] hover:bg-[#0795B0]/25 disabled:opacity-40"
            >
              {maxLoading && <Loader2 size={12} className="animate-spin" />}
              {maxLoading ? "Estimating…" : "Max"}
            </button>
          </div>
        </div>
        <div className="space-y-2 text-xs leading-5">
          <p
            id="amount-error"
            className="text-red-300"
            role={overBalance ? "alert" : undefined}
          >
            {overBalance
              ? `Amount exceeds your available ${tokenType} balance.`
              : amount && amountUnits === null
                ? `Use up to ${decimals} decimal places.`
                : !wallet.isPending &&
                    balanceUnits !== null &&
                    balanceUnits <= BigInt(0)
                  ? `No ${tokenType} available on this network.`
                  : ""}
          </p>
          <p className="text-white/45">
            {gasReserve
              ? `${gasReserve} BOT kept for network fees. The final fee may change.`
              : `Network fee paid separately in ${gasLabel}. ${native ? "Max keeps a fee reserve in your wallet." : "Keep a little available for gas."}`}
          </p>
          {network?.transfers === false && (
            <p role="alert" className="text-amber-200">
              Sending on this network is currently unavailable.
            </p>
          )}
          {error && !review && (
            <p
              role="alert"
              className="rounded-lg bg-red-400/10 p-3 text-sm text-red-200"
            >
              {error}
            </p>
          )}
          {recipientMissing && !review && (
            <Link
              href={giftHref}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#39BED3]/50 bg-[#0795B0]/10 px-5 py-3 text-sm font-semibold text-[#6AD8E8] transition hover:bg-[#0795B0]/20"
            >
              <Gift size={16} />
              Send as a gift instead — they can claim without a NexusPay account
            </Link>
          )}
        </div>
        <button type="submit" className={primary} disabled={!canReview}>
          Review payment <ArrowRight size={16} />
        </button>
      </form>
      <Dialog
        open={review}
        onOpenChange={(open) => {
          if (!sending.current) {
            setReview(open);
            setPasswordVisible(false);
            setPassword("");
            setError("");
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-2xl border-white/10 bg-gradient-to-br from-[#102729] to-[#0D1718] p-6 text-white sm:p-7">
          <DialogTitle className="text-xl">Review payment</DialogTitle>
          <DialogDescription className="text-sm text-white/50">
            Check the recipient and network before confirming.
          </DialogDescription>
          <div className="my-3">
            <p className="break-all text-3xl font-semibold tracking-tight">
              {amount}{" "}
              <span className="text-lg text-white/45">{tokenType}</span>
            </p>
          </div>
          <dl className="space-y-4 border-y border-white/10 py-5 text-sm">
            <div>
              <dt className="text-xs text-white/45">To</dt>
              <dd className="mt-1 break-all">{recipient}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-white/45">Network</dt>
              <dd>{network?.name}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-white/45">Network fee estimate</dt>
              <dd className="text-right">
                {feeNeeded
                  ? fee.isFetching
                    ? "Estimating…"
                    : fee.isError
                      ? "Unavailable"
                      : fee.data
                        ? `${fee.data.maxNetworkFee} ${fee.data.feeCurrency} maximum`
                        : "Estimating…"
                  : `Calculated at send · ${gasLabel}`}
              </dd>
            </div>
            {feeRequired && fee.data && !fee.isError && (
              <>
                <div className="flex justify-between gap-4">
                  <dt className="text-white/45">Maximum BOT from wallet</dt>
                  <dd className="break-all text-right">
                    {fee.data.totalDebit} BOT
                  </dd>
                </div>
                <p className="text-xs leading-5 text-white/45">
                  The actual fee may be lower. You’ll see the final fee after
                  confirmation.
                </p>
              </>
            )}
            {feeNeeded && fee.isError && (
              <p role="alert" className="text-sm text-red-200">
                {message(fee.error)}
              </p>
            )}
            {recipientMissing && (
              <Link
                href={giftHref}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#39BED3]/50 bg-[#0795B0]/10 px-5 py-3 text-sm font-semibold text-[#6AD8E8] transition hover:bg-[#0795B0]/20"
              >
                <Gift size={16} />
                Send as a gift instead — they can claim without a NexusPay
                account
              </Link>
            )}
            {feeNeeded && (
              <button
                type="button"
                onClick={() => void fee.refetch()}
                disabled={fee.isFetching || sendTokenLoading}
                className="text-xs text-[#39BED3] disabled:opacity-50"
              >
                Refresh fee estimate
              </button>
            )}
          </dl>
          <form onSubmit={confirm} className="mt-2 space-y-4">
            {hasPasskey && passwordSet && (
              <div className="flex gap-2 rounded-xl border border-white/10 p-1">
                <button
                  type="button"
                  aria-pressed={confirmationMethod === "passkey"}
                  onClick={() => {
                    setConfirmationMethod("passkey");
                    setError("");
                  }}
                  className={`flex-1 rounded-lg px-3 py-2 text-sm ${confirmationMethod === "passkey" ? "bg-[#0795B0]/20 text-[#6AD8E8]" : "text-white/50"}`}
                >
                  <Fingerprint size={15} className="mr-2 inline" />
                  Passkey
                </button>
                <button
                  type="button"
                  aria-pressed={confirmationMethod === "password"}
                  onClick={() => {
                    setConfirmationMethod("password");
                    setError("");
                  }}
                  className={`flex-1 rounded-lg px-3 py-2 text-sm ${confirmationMethod === "password" ? "bg-[#0795B0]/20 text-white" : "text-white/50"}`}
                >
                  <LockKeyhole size={14} className="mr-2 inline" />
                  Password
                </button>
              </div>
            )}
            {confirmationMethod === "password" && passwordSet && (
              <div>
                <label
                  htmlFor="send-password"
                  className="mb-2 flex items-center gap-2 text-sm text-white/70"
                >
                  <LockKeyhole size={14} />
                  NexusPay password
                </label>
                <div className="relative">
                  <input
                    id="send-password"
                    type={passwordVisible ? "text" : "password"}
                    autoComplete="current-password"
                    className={`${field} pr-12`}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    disabled={sendTokenLoading}
                    required
                  />
                  <button
                    type="button"
                    aria-label={
                      passwordVisible ? "Hide password" : "Show password"
                    }
                    aria-pressed={passwordVisible}
                    onClick={() => setPasswordVisible((value) => !value)}
                    className="absolute inset-y-0 right-0 flex w-12 items-center justify-center text-white/55 hover:text-white"
                  >
                    {passwordVisible ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>
            )}
            {!canConfirm && (
              <div className="rounded-xl border border-[#39BED3]/40 bg-[#0795B0]/10 p-4">
                <p className="text-sm font-medium text-white">
                  Set up confirmation to finish this payment
                </p>
                <p className="mt-1 text-xs leading-5 text-white/55">
                  Create a password or add a passkey now. Your amount, recipient
                  and network stay filled in — no need to start over.
                </p>
                {setupMode === "password" ? (
                  <div
                    className="mt-3 space-y-2"
                    onKeyDown={(event) => {
                      if (
                        event.key === "Enter" &&
                        event.target instanceof HTMLInputElement
                      ) {
                        event.preventDefault();
                        void savePassword();
                      }
                    }}
                  >
                    <input
                      type="password"
                      autoComplete="new-password"
                      className={field}
                      placeholder="New password (12+ chars, A-z, 0-9)"
                      value={newPassword}
                      onChange={(event) => setNewPassword(event.target.value)}
                      disabled={setupBusy}
                    />
                    <input
                      type="password"
                      autoComplete="new-password"
                      className={field}
                      placeholder="Confirm password"
                      value={confirmNewPassword}
                      onChange={(event) =>
                        setConfirmNewPassword(event.target.value)
                      }
                      disabled={setupBusy}
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void savePassword()}
                        disabled={
                          setupBusy ||
                          !newPassword ||
                          newPassword !== confirmNewPassword
                        }
                        className={`${primary} w-auto px-4`}
                      >
                        {setupBusy ? (
                          <Loader2 size={16} className="animate-spin" />
                        ) : (
                          <LockKeyhole size={15} />
                        )}
                        Save password
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSetupMode("idle");
                          setSetupError("");
                        }}
                        disabled={setupBusy}
                        className="rounded-xl px-4 py-3 text-sm text-white/60"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSetupMode("password");
                        setSetupError("");
                      }}
                      className={`${primary} w-auto px-4`}
                    >
                      <LockKeyhole size={15} />
                      Create a password
                    </button>
                    <button
                      type="button"
                      onClick={() => void enrollPasskey()}
                      disabled={setupBusy}
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/20 px-4 py-3 text-sm font-semibold text-white/85 transition hover:bg-white/5 disabled:opacity-40"
                    >
                      {setupBusy ? (
                        <Loader2 size={16} className="animate-spin" />
                      ) : (
                        <Fingerprint size={16} />
                      )}
                      Add a passkey
                    </button>
                  </div>
                )}
                {setupError && (
                  <p role="alert" className="mt-2 text-xs text-red-200">
                    {setupError}
                  </p>
                )}
              </div>
            )}
            {error && (
              <p
                role="alert"
                className="rounded-lg bg-red-400/10 p-3 text-sm text-red-200"
              >
                {error}
              </p>
            )}
            <button
              type="submit"
              className={primary}
              disabled={
                sendTokenLoading ||
                (confirmationMethod === "passkey"
                  ? !hasPasskey
                  : !password.trim() || !passwordSet) ||
                !feeReady
              }
            >
              {sendTokenLoading ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  Submitting payment…
                </>
              ) : confirmationMethod === "passkey" ? (
                <>
                  <Fingerprint size={17} />
                  Confirm with passkey
                </>
              ) : (
                "Confirm and send"
              )}
            </button>
            <button
              type="button"
              disabled={sendTokenLoading}
              onClick={() => {
                setReview(false);
                setPasswordVisible(false);
                setPassword("");
                setError("");
              }}
              className="w-full py-1 text-sm text-white/50 disabled:opacity-40"
            >
              Edit payment
            </button>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
};
