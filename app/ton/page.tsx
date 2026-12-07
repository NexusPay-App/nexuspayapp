"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Copy,
  Loader2,
  RefreshCw,
  Send,
  Wallet,
} from "lucide-react";
import AppHeader from "@/components/layout/AppHeader";
import AuthGuard from "@/components/auth/AuthGuard";
import { useAuth } from "@/context/AuthContext";
import {
  clearTonRequest,
  tonAPI,
  tonRequestKey,
  type TonAccount,
  type TonBalances,
  type TonCapability,
  type TonFeeQuote,
  type TonNetwork,
  type TonPayment,
} from "@/lib/ton";

type Tab = "send" | "receive" | "activity";

const field =
  "w-full rounded-xl border border-white/20 bg-transparent [color-scheme:dark] [&>option]:bg-[#0D1718] px-3.5 py-3 text-sm text-white outline-none transition focus:border-[#39BED3] focus:ring-2 focus:ring-[#0795B0]/20 disabled:opacity-50";
const primary =
  "flex w-full items-center justify-center gap-2 rounded-xl bg-[#0795B0] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#06849C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#39BED3] disabled:cursor-not-allowed disabled:opacity-40";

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

/** Exact decimal-string → nanoTON conversion, without floating point. */
function toUnits(value: string, decimals = 9): bigint | null {
  if (!/^\d*\.?\d*$/.test(value) || !value.trim()) return null;
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > decimals) return null;
  try {
    return (
      BigInt(whole || "0") * BigInt(10) ** BigInt(decimals) +
      BigInt(fraction.padEnd(decimals, "0") || "0")
    );
  } catch {
    return null;
  }
}

function fromUnits(units: bigint, decimals = 9): string {
  const text = units.toString().padStart(decimals + 1, "0");
  return `${text.slice(0, -decimals)}.${text.slice(-decimals)}`.replace(/\.?0+$/, "");
}

function shortAddress(value: string): string {
  return value.length > 18 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
}

function statusLabel(payment: TonPayment): string {
  if (payment.status === "confirmed") return "Confirmed";
  if (payment.status === "failed") return "Failed";
  if (payment.status === "review") return "Checking outcome";
  return "Pending";
}

function statusTone(payment: TonPayment): string {
  if (payment.status === "confirmed") return "text-emerald-300";
  if (payment.status === "failed") return "text-red-300";
  if (payment.status === "review") return "text-amber-200";
  return "text-[#6AD8E8]";
}

function TonWorkspace() {
  const { user } = useAuth();
  const [capabilities, setCapabilities] = useState<TonCapability[]>([]);
  const [network, setNetwork] = useState<TonNetwork>("mainnet");
  const [tab, setTab] = useState<Tab>("send");
  const [booted, setBooted] = useState(false);
  const [account, setAccount] = useState<TonAccount | null>(null);
  const [balances, setBalances] = useState<TonBalances | null>(null);
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletError, setWalletError] = useState("");

  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [memo, setMemo] = useState("");
  const [password, setPassword] = useState("");
  const [quote, setQuote] = useState<TonFeeQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [review, setReview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<TonPayment | null>(null);

  const [history, setHistory] = useState<TonPayment[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const selected = useMemo(
    () => capabilities.find((item) => item.id === network) || null,
    [capabilities, network],
  );
  const available = useMemo(() => capabilities.filter((item) => item.enabled), [capabilities]);
  const balanceText = balances?.balances[0]?.balance ?? "";
  const balanceUnits = toUnits(balanceText) ?? BigInt(0);
  const amountUnits = toUnits(amount);
  const overBalance = amountUnits !== null && amountUnits > balanceUnits;
  const activePaymentId =
    result && result.status !== "confirmed" && result.status !== "failed" ? result.id : null;

  useEffect(() => {
    let alive = true;
    tonAPI
      .networks()
      .then((list) => {
        if (!alive) return;
        setCapabilities(list);
        const first =
          list.find((item) => item.enabled && item.transfers) ||
          list.find((item) => item.enabled);
        if (first) setNetwork(first.id);
      })
      .catch(() => {
        if (alive) setError("Could not reach the TON service on this deployment.");
      })
      .finally(() => {
        if (alive) setBooted(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const loadWallet = useCallback(async (target: TonNetwork) => {
    setWalletLoading(true);
    setWalletError("");
    try {
      const [nextAccount, nextBalances] = await Promise.all([
        tonAPI.account(target),
        tonAPI.balances(target),
      ]);
      setAccount(nextAccount);
      setBalances(nextBalances);
    } catch (failure) {
      setAccount(null);
      setBalances(null);
      setWalletError(message(failure));
    } finally {
      setWalletLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async (target: TonNetwork) => {
    setHistoryLoading(true);
    try {
      setHistory(await tonAPI.history(target));
    } catch {
      /* History is best-effort; the account view already surfaces outages. */
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selected?.enabled) return;
    void loadWallet(network);
  }, [network, selected?.enabled, loadWallet]);

  useEffect(() => {
    if (tab === "activity" && selected?.enabled) void loadHistory(network);
  }, [tab, network, selected?.enabled, loadHistory]);

  // Submitted payments settle on chain; poll until the backend reconciles them
  // instead of leaving a spinner that never resolves.
  useEffect(() => {
    if (!activePaymentId) return;
    let alive = true;
    let attempts = 0;
    const timer = setInterval(() => {
      if (++attempts > 36) {
        clearInterval(timer);
        return;
      }
      void tonAPI
        .status(network, activePaymentId)
        .then((next) => {
          if (alive) setResult(next);
        })
        .catch(() => {
          /* Transient RPC hiccup; the next tick retries. */
        });
    }, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [activePaymentId, network]);

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      setError("Couldn't copy. Select and copy the address manually.");
    }
  }

  function resetPayment() {
    setReview(false);
    setQuote(null);
    setPassword("");
    setError("");
    clearTonRequest();
  }

  async function openReview(event: FormEvent) {
    event.preventDefault();
    if (!selected?.transfers || amountUnits === null || overBalance) return;
    setError("");
    setResult(null);
    setQuoteLoading(true);
    try {
      const nextQuote = await tonAPI.quote(network, {
        recipientIdentifier: recipient.trim(),
        amount,
      });
      setQuote(nextQuote);
      setReview(true);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setQuoteLoading(false);
    }
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (submitting || !quote || !password.trim()) return;
    setSubmitting(true);
    setError("");
    try {
      const key = tonRequestKey({
        network,
        recipient: recipient.trim(),
        amount,
        memo: memo.trim(),
      });
      const payment = await tonAPI.send(
        network,
        {
          recipientIdentifier: recipient.trim(),
          amount,
          ...(memo.trim() ? { memo: memo.trim() } : {}),
          password,
          expectedRecipientAddress: quote.recipient,
        },
        key,
      );
      setResult(payment);
      setReview(false);
      setQuote(null);
      setPassword("");
      clearTonRequest();
      void loadWallet(network);
      void loadHistory(network);
    } catch (failure) {
      // A transport failure after signing may still have broadcast. Never invite
      // a fresh payment attempt for those; the ledger is the source of truth.
      const status = (failure as { response?: { status?: number } }).response?.status;
      setError(
        !status || status >= 500
          ? "We couldn't confirm whether this payment was broadcast. Check Activity before sending again."
          : message(failure),
      );
    } finally {
      setSubmitting(false);
    }
  }

  function useMax() {
    if (balanceUnits <= BigInt(10_000_000)) return;
    setAmount(fromUnits(balanceUnits - BigInt(10_000_000)));
  }

  if (!booted) {
    return (
      <div className="flex items-center gap-3 py-16 text-sm text-white/55">
        <Loader2 className="animate-spin" size={18} /> Loading TON…
      </div>
    );
  }

  if (!available.length) {
    return (
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
        <h2 className="text-xl font-semibold">TON is not enabled on this deployment</h2>
        <p className="mt-3 text-sm leading-6 text-white/60">
          The backend is reachable, but no TON network is switched on. Enable it with{" "}
          <code className="rounded bg-black/40 px-1.5 py-0.5">TON_ENABLED=true</code>,{" "}
          <code className="rounded bg-black/40 px-1.5 py-0.5">TON_API_KEY</code> and{" "}
          <code className="rounded bg-black/40 px-1.5 py-0.5">TON_TRANSFERS_ENABLED=true</code>{" "}
          (plus <code className="rounded bg-black/40 px-1.5 py-0.5">TON_DEPOSIT_INDEXING_ENABLED=true</code>{" "}
          for incoming transfers), then restart the API.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="ton-network" className="text-xs text-white/50">
          Network
        </label>
        <select
          id="ton-network"
          className={`${field} w-auto py-2`}
          value={network}
          onChange={(event) => {
            setNetwork(event.target.value as TonNetwork);
            resetPayment();
            setResult(null);
          }}
        >
          {available.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void loadWallet(network)}
          disabled={walletLoading}
          className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs text-white/70 hover:border-[#39BED3] disabled:opacity-40"
        >
          <RefreshCw size={14} className={walletLoading ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      {walletError && (
        <p role="alert" className="rounded-lg bg-amber-400/10 p-3 text-sm text-amber-200">
          {walletError}
        </p>
      )}

      <div className="flex gap-5 border-b border-white/10 text-sm" role="tablist">
        {(
          [
            ["send", "Send"],
            ["receive", "Receive"],
            ["activity", "Activity"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => {
              setTab(id);
              setError("");
            }}
            className={`border-b-2 pb-3 transition ${
              tab === id
                ? "border-[#39BED3] text-white"
                : "border-transparent text-white/40 hover:text-white/70"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "receive" && (
        <section className="text-center">
          <p className="text-sm text-white/50">
            Balance:{" "}
            <span className="text-white">
              {balanceText || "0"} TON
            </span>
            {balances && !balances.deployed && (
              <span className="ml-2 text-xs text-white/35">(activates on first receive)</span>
            )}
          </p>
          {account ? (
            <div className="mt-5 flex flex-col items-center gap-4">
              <div className="w-fit rounded-xl bg-white p-4">
                <QRCodeSVG
                  value={account.addressFriendly}
                  size={200}
                  level="H"
                  className="size-44 sm:size-56"
                  title={`TON receiving address: ${account.addressFriendly}`}
                />
              </div>
              <button
                type="button"
                onClick={() => void copy(account.addressFriendly)}
                className="flex w-full items-center justify-center gap-3 rounded-xl border border-white/20 p-3 transition hover:border-[#39BED3]"
              >
                <span className="min-w-0 break-all font-mono text-xs leading-6 sm:text-sm">
                  {account.addressFriendly}
                </span>
                <Copy size={18} className="shrink-0 text-[#52D4E7]" />
              </button>
              <a
                href={`${selected?.explorer}/address/${account.address}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-[#52D4E7] hover:underline"
              >
                View on explorer
              </a>
              <p className="max-w-md text-xs leading-5 text-white/40">
                Send only TON on The Open Network to this address. It is deliberately
                non-bounceable; do not use it as the recipient for a contract transfer.
                Sending another chain&apos;s assets here cannot be recovered.
              </p>
            </div>
          ) : (
            <p className="py-10 text-sm text-white/45">
              {walletLoading ? "Preparing your TON address…" : "Address unavailable."}
            </p>
          )}
        </section>
      )}

      {tab === "send" && (
        <section className="max-w-xl">
          {result ? (
            <div aria-live="polite" className="rounded-2xl border border-white/10 p-6">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#0795B0]/15 text-[#39BED3]">
                  {result.status === "failed" ? (
                    <span className="text-xl">×</span>
                  ) : result.status === "confirmed" ? (
                    <Check size={20} />
                  ) : (
                    <Loader2 className="animate-spin" size={20} />
                  )}
                </span>
                <div>
                  <h2 className="text-lg font-semibold">
                    {result.status === "confirmed"
                      ? "Payment confirmed"
                      : result.status === "failed"
                        ? "Payment failed"
                        : "Payment submitted"}
                  </h2>
                  <p className="text-xs text-white/45">{statusLabel(result)}</p>
                </div>
              </div>
              <p className="mt-5 break-all text-2xl font-semibold">
                {result.amount} <span className="text-base text-white/50">TON</span>
              </p>
              <p className="mt-2 break-all text-sm text-white/55">To {result.recipient}</p>
              {result.failureReason && (
                <p className="mt-3 rounded-lg bg-amber-400/10 p-3 text-sm text-amber-200">
                  {result.failureReason}
                </p>
              )}
              {result.explorerUrl && (
                <a
                  href={result.explorerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-4 inline-flex items-center gap-1 text-sm text-[#39BED3]"
                >
                  View on explorer <ArrowUpRight size={15} />
                </a>
              )}
              <button
                type="button"
                onClick={() => {
                  setResult(null);
                  setAmount("");
                  setRecipient("");
                  setMemo("");
                }}
                className={`${primary} mt-6`}
              >
                <Send size={16} /> Make another payment
              </button>
            </div>
          ) : (
            <form onSubmit={openReview} className="space-y-4">
              <div>
                <label htmlFor="ton-recipient" className="mb-2 block text-sm font-medium">
                  Recipient
                </label>
                <input
                  id="ton-recipient"
                  className={field}
                  value={recipient}
                  onChange={(event) => {
                    setRecipient(event.target.value);
                    setError("");
                  }}
                  placeholder="Phone, email or TON address"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={254}
                  required
                />
                <p className="mt-2 text-xs text-white/40">
                  Phone or email must belong to a registered NexusPay user. Only TON
                  addresses are accepted here.
                </p>
              </div>
              <div className="rounded-2xl border border-white/20 p-4 focus-within:border-[#0795B0]/70">
                <label htmlFor="ton-amount" className="block text-sm font-medium text-white/65">
                  Amount
                </label>
                <div className="mt-2 flex items-center gap-3">
                  <input
                    id="ton-amount"
                    type="text"
                    inputMode="decimal"
                    className="min-w-0 flex-1 bg-transparent py-1 text-3xl font-medium tracking-tight outline-none placeholder:text-white/20"
                    placeholder="0.00"
                    value={amount}
                    onChange={(event) => {
                      if (/^\d*\.?\d*$/.test(event.target.value)) setAmount(event.target.value);
                    }}
                    required
                  />
                  <span className="text-base font-medium text-white/60">TON</span>
                </div>
                <div className="mt-3 flex items-center justify-between gap-3 border-t border-white/5 pt-3 text-xs text-white/50">
                  <span>
                    Available{" "}
                    <span className="text-white/80">{balanceText || "0"} TON</span>
                  </span>
                  <button
                    type="button"
                    onClick={useMax}
                    disabled={balanceUnits <= BigInt(10_000_000)}
                    className="rounded-md bg-[#0795B0]/15 px-2.5 py-1 font-semibold text-[#4BC9DE] disabled:opacity-40"
                  >
                    Max
                  </button>
                </div>
              </div>
              <div>
                <label htmlFor="ton-memo" className="mb-2 block text-sm font-medium">
                  Memo <span className="text-white/35">(optional)</span>
                </label>
                <input
                  id="ton-memo"
                  className={field}
                  value={memo}
                  onChange={(event) => setMemo(event.target.value)}
                  placeholder="Shown to the recipient"
                  maxLength={120}
                />
              </div>
              <div className="space-y-1 text-xs leading-5 text-white/45">
                <p>Network fee is subsidized and reserved from your TON balance (~0.01 TON).</p>
                {overBalance && (
                  <p role="alert" className="text-red-300">
                    Amount exceeds your available TON balance.
                  </p>
                )}
                {amount && amountUnits === null && (
                  <p className="text-red-300">Use up to 9 decimal places.</p>
                )}
                {!selected?.transfers && (
                  <p role="alert" className="text-amber-200">
                    Sending is not enabled on this network.
                  </p>
                )}
                {error && !review && (
                  <p role="alert" className="rounded-lg bg-red-400/10 p-3 text-sm text-red-200">
                    {error}
                  </p>
                )}
              </div>
              <button
                type="submit"
                className={primary}
                disabled={
                  !selected?.transfers ||
                  !recipient.trim() ||
                  amountUnits === null ||
                  amountUnits <= BigInt(0) ||
                  overBalance ||
                  quoteLoading ||
                  walletLoading
                }
              >
                {quoteLoading ? (
                  <>
                    <Loader2 className="animate-spin" size={16} /> Estimating fee…
                  </>
                ) : (
                  <>
                    Review payment <ArrowUpRight size={16} />
                  </>
                )}
              </button>
            </form>
          )}

          {review && quote && (
            <div className="mt-6 rounded-2xl border border-[#0795B0]/40 p-5">
              <h2 className="text-lg font-semibold">Review TON payment</h2>
              <dl className="mt-4 space-y-3 border-y border-white/10 py-4 text-sm">
                <div>
                  <dt className="text-xs text-white/45">To</dt>
                  <dd className="mt-1 break-all">{quote.recipient}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-white/45">Amount</dt>
                  <dd>
                    {quote.amount} TON
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-white/45">Maximum network fee</dt>
                  <dd>{quote.maxNetworkFee} TON</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-white/45">Total reserved</dt>
                  <dd>{quote.totalDebit} TON</dd>
                </div>
                <p className="text-xs leading-5 text-white/40">
                  The final fee is usually lower. The quote expires at{" "}
                  {new Date(quote.expiresAt).toLocaleTimeString()}.
                </p>
              </dl>
              <form onSubmit={confirm} className="mt-4 space-y-3">
                <label htmlFor="ton-password" className="block text-sm text-white/70">
                  NexusPay password
                </label>
                <input
                  id="ton-password"
                  type="password"
                  autoComplete="current-password"
                  className={field}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={submitting}
                  required
                />
                {!user?.hasPassword && (
                  <p className="text-xs text-amber-200">
                    Set an account password in Settings before sending on TON.
                  </p>
                )}
                {error && (
                  <p role="alert" className="rounded-lg bg-red-400/10 p-3 text-sm text-red-200">
                    {error}
                  </p>
                )}
                <button
                  type="submit"
                  className={primary}
                  disabled={submitting || !password.trim()}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="animate-spin" size={16} /> Submitting…
                    </>
                  ) : (
                    "Confirm and send"
                  )}
                </button>
                <button
                  type="button"
                  onClick={resetPayment}
                  disabled={submitting}
                  className="w-full py-1 text-sm text-white/50 disabled:opacity-40"
                >
                  Edit payment
                </button>
              </form>
            </div>
          )}
        </section>
      )}

      {tab === "activity" && (
        <section>
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm text-white/50">Recent TON activity</p>
            <button
              type="button"
              onClick={() => void loadHistory(network)}
              disabled={historyLoading}
              className="inline-flex items-center gap-2 text-xs text-[#39BED3] disabled:opacity-40"
            >
              <RefreshCw size={13} className={historyLoading ? "animate-spin" : ""} /> Refresh
            </button>
          </div>
          {history.length ? (
            <ul className="divide-y divide-white/5 rounded-2xl border border-white/10">
              {history.map((payment) => (
                <li key={payment.id} className="flex items-start justify-between gap-4 p-4">
                  <div className="min-w-0">
                    <p className="truncate text-sm">
                      {payment.direction === "incoming" ? "Received" : "Sent"}{" "}
                      <span className="text-white/50">·</span> {shortAddress(payment.recipient)}
                    </p>
                    <p className="mt-1 text-xs text-white/40">
                      {new Date(payment.createdAt).toLocaleString()} ·{" "}
                      <span className={statusTone(payment)}>{statusLabel(payment)}</span>
                    </p>
                    {payment.failureReason && (
                      <p className="mt-1 text-xs text-amber-200">{payment.failureReason}</p>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-medium">
                      {payment.direction === "incoming" ? "+" : "−"}
                      {payment.amount} TON
                    </p>
                    {payment.explorerUrl && (
                      <a
                        href={payment.explorerUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 inline-flex items-center gap-1 text-xs text-[#39BED3]"
                      >
                        Explorer <ArrowUpRight size={12} />
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-2xl border border-white/10 p-6 text-sm text-white/45">
              {historyLoading ? "Loading activity…" : "No TON payments yet."}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

export default function TonPage() {
  return (
    <AuthGuard>
      <main className="min-h-dvh bg-gradient-to-br from-[#102729] to-[#0D1718] text-white">
        <AppHeader />
        <div className="mx-auto w-full max-w-[112rem] px-4 py-5 sm:px-6 sm:py-8 md:w-[92%] lg:w-[86%] lg:px-8 2xl:w-[82%]">
          <Link
            href="/home"
            className="mb-5 inline-flex items-center gap-2 text-sm text-white/55 transition hover:text-white"
          >
            <ArrowLeft size={16} /> Wallet
          </Link>
          <div className="mb-6 flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#0795B0]/15 text-[#39BED3]">
              <Wallet size={20} />
            </span>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">TON</h1>
              <p className="text-sm text-white/45">
                Send, receive and track payments on The Open Network.
              </p>
            </div>
          </div>
          <TonWorkspace />
        </div>
      </main>
    </AuthGuard>
  );
}
