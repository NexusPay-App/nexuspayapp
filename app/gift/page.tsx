"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Fingerprint,
  Gift as GiftIcon,
  Loader2,
  LockKeyhole,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import toast from "react-hot-toast";
import AuthGuard from "@/components/auth/AuthGuard";
import AppHeader from "@/components/layout/AppHeader";
import { useAuth } from "@/context/AuthContext";
import api from "@/lib/api";
import { approvePaymentWithPasskey } from "@/lib/paymentPasskeys";
import { botAPI } from "@/lib/botchain";
import { amountUnits } from "@/lib/amounts";
import { normalizeRecipientPhone } from "@/lib/crypto";
import {
  formatGiftCodeInput,
  giftAPI,
  giftBalance,
  giftErrorMessage,
  giftExplorerTxUrl,
  giftFamily,
  giftStatusLabels,
  isGiftActive,
  type CreatedGift,
  type GiftBalance,
  type GiftNetworkDescriptor,
  type GiftNetworkToken,
} from "@/lib/gifts";

const field =
  "w-full rounded-xl border border-white/20 bg-transparent [color-scheme:dark] px-3.5 py-3 text-sm text-white outline-none transition focus:border-[#39BED3] focus:ring-2 focus:ring-[#0795B0]/20 disabled:opacity-50";
const primary =
  "flex w-full items-center justify-center gap-2 rounded-xl bg-[#0795B0] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#06849C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#39BED3] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0E1617] disabled:cursor-not-allowed disabled:opacity-40";

/** Gifts address a phone or email — never a wallet address. */
function validGiftRecipient(raw: string): boolean {
  const value = raw.trim();
  if (!value || value.length > 254) return false;
  if (value.includes("@"))
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  return /^\+[1-9]\d{7,14}$/.test(normalizeRecipientPhone(value));
}

function truncateAddress(address: string): string {
  return address.length > 12
    ? `${address.slice(0, 6)}…${address.slice(-4)}`
    : address;
}

function timeLeft(expiresAt: string): string {
  const remaining = Date.parse(expiresAt) - Date.now();
  if (!Number.isFinite(remaining) || remaining <= 0) return "Expired";
  const minutes = Math.floor(remaining / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ${hours % 24}h left`;
  if (hours > 0) return `${hours}h ${minutes % 60}m left`;
  return `${Math.max(minutes, 1)}m left`;
}

function Countdown({ expiresAt }: { expiresAt: string }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span className="inline-flex items-center gap-1.5">
      <Clock size={13} />
      {timeLeft(expiresAt)}
    </span>
  );
}

function statusPillClass(status: CreatedGift["status"]): string {
  switch (status) {
    case "pending":
      return "border-[#39BED3]/40 bg-[#0795B0]/15 text-[#6AD8E8]";
    case "claimed":
      return "border-emerald-400/40 bg-emerald-400/10 text-emerald-200";
    case "failed":
    case "refunded":
    case "refunding":
      return "border-amber-400/40 bg-amber-400/10 text-amber-200";
    default:
      return "border-white/20 bg-white/5 text-white/70";
  }
}

const GiftContent = () => {
  const { user } = useAuth();
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmationMethod, setConfirmationMethod] = useState<
    "passkey" | "password"
  >("password");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<CreatedGift | null>(null);
  const [networks, setNetworks] = useState<GiftNetworkDescriptor[]>([]);
  const [network, setNetwork] = useState("botchain");
  const [token, setToken] = useState<GiftNetworkToken | null>(null);
  const [balance, setBalance] = useState<GiftBalance | null>(null);
  const [balanceChecked, setBalanceChecked] = useState(false);
  const [senderAddress, setSenderAddress] = useState<string | undefined>();
  const [accountFailure, setAccountFailure] = useState("");
  // Set by the send form when it hands an unregistered recipient over.
  const networkPreset = useRef<string | null>(null);

  const passkeys = useQuery<{ id: string }[]>({
    queryKey: ["account-passkeys", user?.id],
    queryFn: async () => (await api.get("/auth/passkeys")).data.data,
    enabled: !!user?.id,
    staleTime: 60_000,
    retry: 1,
  });
  const hasPasskey = !!passkeys.data?.length;
  const passwordSet = !!user?.hasPassword;
  const canConfirm = hasPasskey || passwordSet;
  // Prefer the passkey when the account has one, matching the Send flow.
  useEffect(() => {
    setConfirmationMethod(hasPasskey ? "passkey" : "password");
  }, [hasPasskey]);

  const activeDescriptor =
    networks.find((item) => item.network === network) || null;
  const decimals = token?.decimals ?? 6;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const presetRecipient = params.get("recipient");
    const presetAmount = params.get("amount");
    const presetNetwork = params.get("network");
    if (presetRecipient) setRecipient(presetRecipient);
    if (presetAmount && /^\d*\.?\d+$/.test(presetAmount))
      setAmount(presetAmount);
    if (presetNetwork) networkPreset.current = presetNetwork;
  }, []);

  // The giftable universe comes from the server; an older backend falls back
  // to the original botchain-only picker.
  useEffect(() => {
    const abort = new AbortController();
    (async () => {
      try {
        const list = await giftAPI.networks(abort.signal);
        if (abort.signal.aborted || !list.length) return;
        const wanted = networkPreset.current;
        const selected = wanted
          ? list.find((item) => item.network === wanted)
          : list[0];
        setNetworks(list);
        if (!selected) {
          // The hand-off named a network this deployment does not gift on;
          // leave the picker empty instead of defaulting to a mainnet.
          setNetwork("");
          setToken(null);
          setError(
            "Gifting is unavailable on the network you came from. Choose a network below.",
          );
          return;
        }
        setNetwork(selected.network);
        setToken(
          selected.tokens.find((item) => item.default) ||
            selected.tokens[0] ||
            null,
        );
      } catch {
        if (abort.signal.aborted) return;
        // Never quietly fall back to a mainnet picker when the hand-off named
        // another network — the sender could fund the wrong chain.
        if (networkPreset.current && networkPreset.current !== "botchain") {
          setError("Gifting is unavailable right now. Try again in a moment.");
          return;
        }
        const fallback: GiftNetworkDescriptor = {
          network: "botchain",
          family: "botchain",
          label: "BOT Chain",
          tokens: [{ symbol: "USDT", decimals: 6, default: true }],
          enabled: true,
        };
        setNetworks([fallback]);
        setToken(fallback.tokens[0]);
      }
    })();
    return () => abort.abort();
  }, []);

  // Balance for the selected network + asset (null = no source; the server
  // still enforces caps and sufficiency when the gift is created).
  useEffect(() => {
    if (!token) return;
    const abort = new AbortController();
    setBalance(null);
    setBalanceChecked(false);
    (async () => {
      const result = await giftBalance(network, token, abort.signal);
      if (abort.signal.aborted) return;
      setBalance(result);
      setBalanceChecked(true);
    })();
    return () => abort.abort();
  }, [network, token]);

  // Botchain keeps an explicit sender address on the gift; other chains
  // resolve it server-side from the authenticated wallet.
  useEffect(() => {
    if (giftFamily(network) !== "botchain") {
      setSenderAddress(undefined);
      setAccountFailure("");
      return;
    }
    const abort = new AbortController();
    (async () => {
      try {
        const info = await botAPI.account("botchain", abort.signal);
        if (abort.signal.aborted) return;
        setSenderAddress(info.address);
        setAccountFailure("");
      } catch {
        if (!abort.signal.aborted)
          setAccountFailure(
            "Your BOT Chain account could not be loaded. You can still create the gift.",
          );
      }
    })();
    return () => abort.abort();
  }, [network]);

  // Keep the code fresh while funds settle or a claim finishes.
  useEffect(() => {
    if (!created || !isGiftActive(created.status)) return;
    let stopped = false;
    const timer = setInterval(async () => {
      try {
        const view = await giftAPI.lookup(created.code);
        if (stopped) return;
        setCreated((previous) =>
          previous ? { ...previous, ...view, code: previous.code } : previous,
        );
      } catch {
        // Transient read failure: keep the last known status.
      }
    }, 4_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [created?.id, created?.code, created?.status]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting || !network || !token) return;
    setError("");
    const trimmed = recipient.trim();
    if (/^0x[a-fA-F0-9]{40}$/.test(trimmed)) {
      setError(
        "Gifts go to a phone number or email — not a wallet address. The recipient claims to their own wallet.",
      );
      return;
    }
    if (!validGiftRecipient(trimmed)) {
      setError(
        "Enter a valid phone number in international format (for example +254712345678) or an email address.",
      );
      return;
    }
    const cleanAmount = amount.trim().replace(/^0+(?=\d)/, "");
    const units = amountUnits(cleanAmount, decimals);
    if (units === null || units <= BigInt(0)) {
      setError(
        `Enter a positive gift amount with up to ${decimals} decimal place${decimals === 1 ? "" : "s"}.`,
      );
      return;
    }
    if (balance?.balanceUnits !== undefined) {
      let available: bigint | null = null;
      try {
        available = BigInt(balance.balanceUnits);
      } catch {
        available = null;
      }
      if (available !== null && units > available) {
        setError(`Amount exceeds your available ${token?.symbol ?? ""} balance.`);
        return;
      }
    }
    if (!canConfirm) {
      setError("Set up a passkey or password in Settings before creating a gift.");
      return;
    }
    if (confirmationMethod === "password" && !password) {
      setError("Confirm this gift with your NexusPay password.");
      return;
    }
    setSubmitting(true);
    try {
      const identifier = normalizeRecipientPhone(trimmed);
      const passkeyApproval =
        confirmationMethod === "passkey"
          ? await approvePaymentWithPasskey({
              kind: "gift",
              recipientIdentifier: identifier,
              amount: cleanAmount,
              chain: network,
              tokenSymbol: token?.symbol,
              ...(giftFamily(network) === "botchain" && senderAddress
                ? { senderAddress }
                : {}),
            })
          : undefined;
      const gift = await giftAPI.create({
        recipientIdentifier: identifier,
        amount: cleanAmount,
        network,
        tokenSymbol: token?.symbol,
        senderAddress:
          giftFamily(network) === "botchain" ? senderAddress : undefined,
        ...(confirmationMethod === "password" ? { password } : {}),
        ...(passkeyApproval ? { passkeyApproval } : {}),
      });
      setCreated(gift);
      setPassword("");
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("nexuspay:transactions-updated"));
      }
      toast.success("Gift created — share the code with your recipient.");
    } catch (failure) {
      setError(giftErrorMessage(failure));
    } finally {
      setSubmitting(false);
    }
  };

  const copy = async (text: string, successMessage: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(successMessage);
    } catch {
      toast.error("Couldn't copy. Select and copy the text instead.");
    }
  };

  const shareCode = async () => {
    if (!created) return;
    const text = `Your NexusPay gift code: ${created.code}\nClaim it at ${window.location.origin}/claim`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "NexusPay gift", text });
        return;
      }
      await copy(text, "Claim message copied.");
    } catch {
      /* Share dismissed. */
    }
  };

  const reset = () => {
    setCreated(null);
    setRecipient("");
    setAmount("");
    setError("");
  };

  if (created) {
    const claimable = created.status === "pending";
    const txUrl =
      created.claimTxHash || created.refundTxHash
        ? giftExplorerTxUrl(
            (created.claimTxHash || created.refundTxHash) as string,
            created.network,
          )
        : undefined;
    return (
      <main className="min-h-dvh bg-gradient-to-br from-[#102729] to-[#0D1718] text-white">
        <AppHeader />
        <div className="mx-auto w-full max-w-[112rem] px-4 py-5 sm:px-6 sm:py-8 md:w-[92%] lg:w-[86%] lg:px-8 2xl:w-[82%]">
          <Link
            href="/crypto"
            className="mb-5 inline-flex items-center gap-2 text-sm text-white/55 transition hover:text-white"
          >
            <ArrowLeft size={16} /> Send
          </Link>
          <div className="mb-5">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Your gift is on its way
            </h1>
            <p className="mt-1 text-sm text-white/50">
              {created.amount} {created.tokenSymbol} for{" "}
              {created.recipientHint}
            </p>
          </div>
          <div className="mx-auto max-w-2xl space-y-4">
          <div
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium ${statusPillClass(created.status)}`}
            role="status"
          >
            {isGiftActive(created.status) &&
              created.status !== "pending" && (
                <Loader2 size={13} className="animate-spin" />
              )}
            {giftStatusLabels[created.status]}
          </div>
          <div className="rounded-2xl border border-white/15 bg-white/[0.03] p-5 sm:p-6">
            <p className="text-xs font-medium uppercase tracking-wide text-white/45">
              One-time claim code
            </p>
            <p className="mt-3 break-all font-mono text-2xl font-semibold tracking-[0.18em] text-[#6AD8E8] sm:text-3xl">
              {created.code}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => copy(created.code, "Code copied.")}
                className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-white/80 transition hover:bg-white/5"
              >
                <Copy size={14} /> Copy code
              </button>
              <button
                type="button"
                onClick={shareCode}
                className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-white/80 transition hover:bg-white/5"
              >
                Share with recipient
              </button>
              <Link
                href={`/claim?code=${encodeURIComponent(created.code)}`}
                className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-white/80 transition hover:bg-white/5"
              >
                Open claim page
              </Link>
            </div>
            <p className="mt-4 text-xs leading-5 text-white/45">
              The recipient enters this code at{" "}
              <span className="text-white/70">/claim</span> to claim to their
              NexusPay account or any wallet.{" "}
              {created.status === "pending" && created.expiresAt && (
                <>
                  Unclaimed gifts expire and return to you automatically —{" "}
                  <span className="text-white/70">
                    <Countdown expiresAt={created.expiresAt} />
                  </span>
                </>
              )}
              {(created.status === "funding_amount" ||
                created.status === "funding_gas") && (
                <>
                  Funds are still being secured; the code becomes claimable in
                  a moment.
                </>
              )}
            </p>
            {created.status === "claimed" && (
              <div className="mt-4 rounded-xl border border-emerald-400/25 bg-emerald-400/5 p-3 text-sm text-emerald-100">
                <Check size={15} className="mr-1.5 inline" />
                Claimed
                {created.claimDestination
                  ? ` to ${truncateAddress(created.claimDestination)}`
                  : ""}
                {txUrl && (
                  <>
                    {" · "}
                    <a
                      href={txUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="underline hover:text-white"
                    >
                      View transaction
                    </a>
                  </>
                )}
              </div>
            )}
            {(created.status === "refunded" ||
              created.status === "refunding") && (
              <div className="mt-4 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3 text-sm text-amber-100">
                This gift expired before it was claimed — the funds are
                returning to you.
                {txUrl && (
                  <>
                    {" "}
                    <a
                      href={txUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="underline hover:text-white"
                    >
                      View transaction
                    </a>
                  </>
                )}
              </div>
            )}
            {created.status === "failed" && created.failureReason && (
              <div className="mt-4 rounded-xl border border-red-400/25 bg-red-400/5 p-3 text-sm text-red-200">
                {created.failureReason}
              </div>
            )}
            {created.status === "claiming" && (
              <p className="mt-4 text-sm text-white/60">
                A claim is being processed — this page updates automatically.
              </p>
            )}
          </div>
          <div className="mt-5 flex flex-col gap-2 sm:flex-row">
            <button type="button" onClick={reset} className={primary}>
              Create another gift
            </button>
            <Link
              href="/home"
              className="flex w-full items-center justify-center rounded-xl border border-white/15 px-5 py-3 text-sm font-semibold text-white/70 transition hover:bg-white/5 sm:w-auto"
            >
              Done
            </Link>
          </div>
        </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-dvh bg-gradient-to-br from-[#102729] to-[#0D1718] text-white">
      <AppHeader />
      <div className="mx-auto w-full max-w-[112rem] px-4 py-5 sm:px-6 sm:py-8 md:w-[92%] lg:w-[86%] lg:px-8 2xl:w-[82%]">
        <Link
          href="/crypto"
          className="mb-5 inline-flex items-center gap-2 text-sm text-white/55 transition hover:text-white"
        >
          <ArrowLeft size={16} /> Send
        </Link>
        <div className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Send a gift
          </h1>
          <p className="mt-1 text-sm text-white/50">
            Send {token?.symbol ?? "crypto"} to a phone number or email — even
            if they don&apos;t have NexusPay yet. They claim it with a one-time
            code.
          </p>
        </div>
        <div className="mx-auto max-w-2xl">
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label
              htmlFor="gift-recipient"
              className="mb-2 block text-sm font-medium"
            >
              Recipient
            </label>
            <input
              id="gift-recipient"
              className={field}
              value={recipient}
              onChange={(event) => {
                setRecipient(event.target.value);
                setError("");
              }}
              placeholder="Phone or email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={254}
              required
            />
            <p className="mt-2 text-xs leading-5 text-white/40">
              Only people without a NexusPay account can claim a gift. If they
              already have one, send to their phone, email or wallet directly.
            </p>
          </div>
          <div>
            <span className="mb-2 block text-sm font-medium">
              Network &amp; asset
            </span>
            <div className="flex flex-wrap gap-2">
              {networks.map((item) => (
                <button
                  key={item.network}
                  type="button"
                  onClick={() => {
                    if (item.network === network) return;
                    setNetwork(item.network);
                    setToken(
                      item.tokens.find((option) => option.default) ||
                        item.tokens[0] ||
                        null,
                    );
                    setError("");
                  }}
                  className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                    item.network === network
                      ? "border-[#0795B0] bg-[#0795B0]/15 text-[#6AD8E8]"
                      : "border-white/15 text-white/70 hover:bg-white/5"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            {(activeDescriptor?.tokens.length ?? 0) > 1 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {(activeDescriptor?.tokens ?? []).map((option) => (
                  <button
                    key={option.symbol}
                    type="button"
                    onClick={() => {
                      setToken(option);
                      setError("");
                    }}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                      option.symbol === token?.symbol
                        ? "border-[#0795B0] bg-[#0795B0]/15 text-[#6AD8E8]"
                        : "border-white/15 text-white/70 hover:bg-white/5"
                    }`}
                  >
                    {option.symbol}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="rounded-2xl border border-white/20 bg-transparent p-4 focus-within:border-[#0795B0]/70">
            <label
              htmlFor="gift-amount"
              className="block text-sm font-medium text-white/65"
            >
              Amount
            </label>
            <div className="mt-2 flex items-center gap-3">
              <input
                id="gift-amount"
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
                  ) {
                    setAmount(event.target.value);
                    setError("");
                  }
                }}
                required
                aria-describedby="gift-balance"
              />
              <span className="text-base font-medium text-white/60">
                {token?.symbol ?? "USDT"}
              </span>
            </div>
            <p
              id="gift-balance"
              className="mt-3 border-t border-white/5 pt-3 text-xs leading-5 text-white/50"
            >
              {!balanceChecked
                ? "Checking balance…"
                : balance
                  ? `Available ${balance.balance} ${token?.symbol ?? ""}`
                  : "Balance unavailable for this network"}
            </p>
          </div>
          <div>
            <span className="mb-2 flex items-center gap-2 text-sm font-medium">
              <Fingerprint size={14} className="text-white/50" />
              Confirm it&apos;s you
            </span>
            {hasPasskey && passwordSet && (
              <div className="mb-3 flex gap-2 rounded-xl border border-white/10 p-1">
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
            {confirmationMethod === "passkey" && hasPasskey && (
              <p className="rounded-xl border border-white/15 px-3.5 py-3 text-sm text-white/65">
                You&apos;ll confirm this gift with your passkey — fingerprint,
                face or device PIN.
              </p>
            )}
            {confirmationMethod === "password" && passwordSet && (
              <div>
                <label
                  htmlFor="gift-password"
                  className="mb-2 flex items-center gap-2 text-sm font-medium"
                >
                  <LockKeyhole size={14} className="text-white/50" />
                  NexusPay password
                </label>
                <div className="relative">
                  <input
                    id="gift-password"
                    type={passwordVisible ? "text" : "password"}
                    autoComplete="current-password"
                    className={`${field} pr-12`}
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      setError("");
                    }}
                    disabled={submitting}
                    required
                  />
                  <button
                    type="button"
                    aria-label={
                      passwordVisible ? "Hide password" : "Show password"
                    }
                    onClick={() => setPasswordVisible((value) => !value)}
                    className="absolute inset-y-0 right-0 flex w-12 items-center justify-center text-white/55 hover:text-white"
                  >
                    {passwordVisible ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>
            )}
            {!canConfirm && (
              <p className="rounded-lg bg-amber-400/10 p-3 text-sm text-amber-200">
                Set up a passkey or password in Settings before creating a
                gift.
              </p>
            )}
            {canConfirm && (
              <p className="mt-2 text-xs leading-5 text-white/40">
                Gift creation is confirmed with your{" "}
                {confirmationMethod === "passkey" ? "passkey" : "password"}.
                {senderAddress && (
                  <>
                    {" "}
                    Debited from{" "}
                    <span className="font-mono text-white/60">
                      {truncateAddress(senderAddress)}
                    </span>
                  </>
                )}
              </p>
            )}
          </div>
          {accountFailure && (
            <p className="rounded-lg bg-amber-400/10 p-3 text-sm text-amber-200">
              {accountFailure}
            </p>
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
            disabled={submitting || !token || !canConfirm}
          >
            {submitting ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                Creating gift…
              </>
            ) : (
              <>
                <GiftIcon size={17} />
                Create gift code
              </>
            )}
          </button>
          <p className="text-center text-xs leading-5 text-white/40">
            The recipient has 48 hours to claim. Unclaimed funds return to you
            automatically.
          </p>
        </form>
        </div>
      </div>
    </main>
  );
};

export default function GiftPage() {
  return (
    <AuthGuard redirectTo="/login?next=/gift">
      <GiftContent />
    </AuthGuard>
  );
}
