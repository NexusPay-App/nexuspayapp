"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  Loader2,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import AppHeader from "@/components/layout/AppHeader";
import AuthGuard from "@/components/auth/AuthGuard";
import { useAuth } from "@/context/AuthContext";
import {
  stockTradable,
  stocksAPI,
  type StablecoinSymbol,
  type StockAssetView,
  type StockBalances,
  type StockConsent,
  type StockCorporateAction,
  type StockDisclosure,
  type StockOrder,
  type StockQuote,
  type StockSide,
  type StockTradingStatus,
} from "@/lib/stocks";
import { chainRequestKey, clearChainRequest } from "@/lib/chains";

const DISCLOSURE_KEY = "nexuspay_stock_disclosure_v1";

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

function usd(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  });
}

function statusLabel(order: StockOrder): string {
  if (order.status === "confirmed") return "Confirmed";
  if (order.status === "failed") return "Failed";
  if (order.status === "review") return "Checking outcome";
  return "Pending";
}

function sparklinePoints(points: number[] | undefined): string {
  if (!points || points.length < 2) return "";
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;
  return points
    .map((p, i) => {
      const x = (i / (points.length - 1)) * 46 + 1;
      const y = 18 - ((p - min) / range) * 16;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

function statusTone(order: StockOrder): string {
  if (order.status === "confirmed") return "text-emerald-300";
  if (order.status === "failed") return "text-red-300";
  if (order.status === "review") return "text-amber-200";
  return "text-[#6AD8E8]";
}

function StockWorkspace() {
  const { user } = useAuth();
  const [disclosure, setDisclosure] = useState<StockDisclosure | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [attestationChecked, setAttestationChecked] = useState(false);
  const [consentSubmitting, setConsentSubmitting] = useState(false);
  const [trading, setTrading] = useState<StockTradingStatus | null>(null);
  const [consent, setConsent] = useState<StockConsent | null>(null);
  const [corporateActions, setCorporateActions] = useState<StockCorporateAction[]>([]);
  const [assets, setAssets] = useState<StockAssetView[]>([]);
  const [balances, setBalances] = useState<StockBalances | null>(null);
  const [disclosureLoading, setDisclosureLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [side, setSide] = useState<StockSide>("check-in");
  const [symbol, setSymbol] = useState("");
  const [stablecoin, setStablecoin] = useState<StablecoinSymbol>("USDC");
  const [amount, setAmount] = useState("");
  const [quote, setQuote] = useState<StockQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<StockOrder | null>(null);
  const [history, setHistory] = useState<StockOrder[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const selected = useMemo(
    () => assets.find(asset => asset.symbol === symbol) ?? assets[0] ?? null,
    [assets, symbol],
  );
  const holding = useMemo(
    () => balances?.holdings.find(item => item.symbol === selected?.symbol) ?? null,
    [balances, selected?.symbol],
  );
  const stableBalance = useMemo(
    () =>
      balances?.stablecoins.find(item => item.symbol === stablecoin)?.balance ?? "0",
    [balances, stablecoin],
  );
  const tradable = stockTradable(selected) && (trading?.enabled ?? true);
  const maxAmount =
    side === "check-in" ? stableBalance : holding?.balance ?? "0";
  const activeOrderId =
    result && result.status !== "confirmed" && result.status !== "failed" ? result.id : null;

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    // Market data (asset list) resolves first so the page renders immediately;
    // balances follow without blocking the asset grid.
    void stocksAPI
      .market()
      .then(market => {
        setAssets(market.assets);
        if (market.trading) setTrading(market.trading);
        setSymbol(current => current || market.assets[0]?.symbol || "");
        setLoading(false);
      })
      .catch(failure => {
        setError(message(failure));
        setLoading(false);
      });
    void stocksAPI
      .balances()
      .then(nextBalances => {
        setBalances(nextBalances);
      })
      .catch(() => {
        /* Balances are best-effort; the asset grid already rendered. */
      });
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      setHistory(await stocksAPI.history());
    } catch {
      /* History is best-effort; the order screen already reports outages. */
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    setDisclosureLoading(true);
    Promise.all([
      stocksAPI.disclosure(),
      stocksAPI.tradingStatus(),
      stocksAPI.consent(),
      stocksAPI.corporateActions().catch(() => null),
    ])
      .then(([disclosureNext, tradingNext, consentNext, actionsNext]) => {
        if (!alive) return;
        setDisclosure(disclosureNext);
        setTrading(tradingNext);
        setConsent(consentNext);
        if (actionsNext) setCorporateActions(actionsNext.actions || []);
        try {
          const local = localStorage.getItem(DISCLOSURE_KEY) === disclosureNext.version;
          setAccepted(local && consentNext.accepted);
        } catch {
          setAccepted(consentNext.accepted);
        }
      })
      .catch(failure => {
        if (alive) setError(message(failure));
      })
      .finally(() => {
        if (alive) setDisclosureLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!accepted) return;
    void load();
    void loadHistory();
  }, [accepted, load, loadHistory]);

  useEffect(() => {
    if (!activeOrderId) return;
    let alive = true;
    let attempts = 0;
    const timer = setInterval(() => {
      if (++attempts > 36) {
        clearInterval(timer);
        return;
      }
      void stocksAPI
        .status(activeOrderId)
        .then(next => {
          if (!alive) return;
          setResult(next);
          if (next.status === "confirmed" || next.status === "failed") {
            void load();
            void loadHistory();
          }
        })
        .catch(() => {
          /* Next tick retries. */
        });
    }, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [activeOrderId, load, loadHistory]);

  async function acceptDisclosure() {
    if (!disclosure || !attestationChecked) return;
    setConsentSubmitting(true);
    setError("");
    try {
      const next = await stocksAPI.acceptConsent({
        disclosureVersion: disclosure.version,
        notRestrictedPerson: true,
      });
      setConsent(next);
      try {
        localStorage.setItem(DISCLOSURE_KEY, disclosure.version);
      } catch {
        /* Storage unavailable; the server record is authoritative. */
      }
      setAccepted(true);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setConsentSubmitting(false);
    }
  }

  function resetTrade() {
    setQuote(null);
    setPassword("");
    setResult(null);
    setError("");
    clearChainRequest();
  }

  function pick(sideValue: StockSide, symbolValue?: string) {
    setSide(sideValue);
    if (symbolValue) setSymbol(symbolValue);
    setAmount("");
    resetTrade();
  }

  async function openQuote(event: FormEvent) {
    event.preventDefault();
    if (!selected || !tradable || !amount.trim() || quoting) return;
    setQuoting(true);
    setError("");
    setResult(null);
    try {
      const next = await stocksAPI.quote({
        symbol: selected.symbol,
        side,
        stablecoin,
        amount,
      });
      setQuote(next);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setQuoting(false);
    }
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (!quote || !password.trim() || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const key = chainRequestKey({
        scope: "stocks",
        side: quote.side,
        symbol: quote.symbol,
        stablecoin: quote.stablecoin,
        amount: quote.inputAmount,
      });
      const order = await stocksAPI.order(
        {
          symbol: quote.symbol,
          side: quote.side,
          stablecoin: quote.stablecoin,
          amount: quote.inputAmount,
          // Re-quotes on submit; refuse anything worse than the reviewed floor.
          minOutAmount: quote.minimumReceived,
          password: password.trim(),
        },
        key,
      );
      setResult(order);
      setQuote(null);
      setPassword("");
      clearChainRequest();
      void load();
      void loadHistory();
    } catch (failure) {
      const status = (failure as { response?: { status?: number } }).response?.status;
      setError(
        !status || status >= 500
          ? "We couldn't confirm whether this swap was submitted. Check activity before trying again."
          : message(failure),
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (!accepted && (disclosureLoading || !disclosure)) {
    return (
      <div className="flex items-center gap-3 py-8 text-sm text-white/55">
        <Loader2 className="animate-spin" size={18} /> Loading tokenized stocks…
      </div>
    );
  }

  if (!accepted && disclosure) {
    return (
      <section className="w-full rounded-2xl border border-white/10 bg-white/[0.03] p-6">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#0795B0]/15 text-[#39BED3]">
            <ShieldAlert size={20} />
          </span>
          <div>
            <h2 className="text-lg font-semibold">Before you trade</h2>
            <p className="text-xs text-white/45">
              Read this once. It applies to every tokenized-stock order.
            </p>
          </div>
        </div>
        <ul className="mt-5 space-y-3 text-sm leading-6 text-white/70">
          {disclosure.points.map(point => (
            <li key={point} className="flex gap-3">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#39BED3]" />
              <span>{point}</span>
            </li>
          ))}
        </ul>
        <label className="mt-4 flex items-start gap-2 text-xs text-white/70">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={attestationChecked}
            onChange={event => setAttestationChecked(event.target.checked)}
          />
          <span>{disclosure.attestation || "I confirm I am not a US person and I am not a resident of a restricted jurisdiction."}</span>
        </label>
        <button
          type="button"
          onClick={() => void acceptDisclosure()}
          disabled={!attestationChecked || consentSubmitting}
          className={`${primary} mt-6`}
        >
          <Check size={16} /> {consentSubmitting ? "Saving…" : "I understand and want to continue"}
        </button>
        {!disclosure.enabled && (
          <p className="mt-4 rounded-lg bg-amber-400/10 p-3 text-sm text-amber-200">
            Tokenized stocks are switched off on this deployment.
          </p>
        )}
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-wide text-white/40">Stock portfolio</p>
            <p className="mt-1 text-3xl font-semibold">
              {usd(balances?.totalValueUsd ?? 0)}
            </p>
            <p className="mt-1 text-xs text-white/40">
              {balances ? `${balances.solBalance} SOL available for fees` : "Loading wallet…"}
            </p>
            {balances?.address && (
              <p className="mt-1 break-all font-mono text-[11px] text-white/35">
                Holding address (Solana mainnet): {balances.address}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {balances?.stablecoins.map(item => (
              <span
                key={item.symbol}
                className="rounded-lg border border-white/10 px-3 py-2 text-xs text-white/60"
              >
                {item.balance} {item.symbol}
              </span>
            ))}
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs text-white/70 hover:border-[#39BED3] disabled:opacity-40"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
            </button>
          </div>
        </div>
      </section>

      {trading && !trading.enabled && (
        <p role="alert" className="rounded-lg bg-red-400/10 p-3 text-sm text-red-200">
          Tokenized-stock trading is paused{trading.reason ? `: ${trading.reason}` : "."} Nothing was submitted.
        </p>
      )}

      {corporateActions.length > 0 && (
        <section className="rounded-2xl border border-amber-400/20 bg-amber-400/5 p-4">
          <p className="text-sm font-medium text-amber-200">Pending corporate action</p>
          <ul className="mt-2 space-y-1 text-xs text-white/70">
            {corporateActions.map(action => (
              <li key={action.symbol}>
                {action.symbol}: multiplier {action.currentMultiplier.toFixed(4)} →{" "}
                {action.pendingMultiplier?.toFixed(4)} on {new Date(action.effectiveAt || "").toLocaleString()}
                {action.imminent ? " (soon)" : ""}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {assets.length === 0 && loading ? (
          Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="rounded-2xl border border-white/10 p-4 animate-pulse">
              <div className="flex items-center gap-2">
                <div className="h-7 w-7 rounded-full bg-white/10" />
                <div className="space-y-1.5 flex-1">
                  <div className="h-4 w-16 rounded bg-white/10" />
                  <div className="h-3 w-24 rounded bg-white/5" />
                </div>
              </div>
              <div className="mt-3 h-6 w-20 rounded bg-white/10" />
              <div className="mt-2 h-3 w-12 rounded bg-white/5" />
            </div>
          ))
        ) : (
        null
        )}
        {assets.length > 0 && assets.map(asset => {
          const held = balances?.holdings.find(item => item.symbol === asset.symbol);
          const active = asset.symbol === selected?.symbol;
          const blocked = !asset.available || asset.tradingHalted || asset.paused;
          return (
            <button
              key={asset.symbol}
              type="button"
              onClick={() => pick(side, asset.symbol)}
              className={`rounded-2xl border p-4 text-left transition ${
                active
                  ? "border-[#39BED3] bg-[#0795B0]/10"
                  : "border-white/10 hover:border-white/25"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {asset.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={asset.image} alt={asset.symbol} className="w-7 h-7 rounded-full shrink-0" />
                  ) : (
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-[11px] font-semibold text-[#39BED3] shrink-0">
                      {asset.symbol.slice(0, 2)}
                    </span>
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{asset.symbol}</p>
                    <p className="text-xs text-white/40 truncate">{asset.name}</p>
                  </div>
                </div>
                {(() => {
                  const up = (asset.change24h ?? 0) >= 0;
                  const pts = sparklinePoints(asset.sparkline);
                  return (
                    <div className="flex items-center gap-2 shrink-0">
                      {pts ? (
                        <svg width="48" height="20" viewBox="0 0 48 20" fill="none" className="shrink-0">
                          <polyline
                            points={pts}
                            className={up ? "stroke-emerald-400" : "stroke-rose-400"}
                            strokeWidth="1.75"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      ) : null}
                      {asset.change24h !== null && asset.change24h !== undefined ? (
                        <span
                          className={`text-xs font-medium tabular-nums ${
                            up ? "text-emerald-400" : "text-rose-400"
                          }`}
                        >
                          {up ? "+" : ""}
                          {Number(asset.change24h).toFixed(2)}%
                        </span>
                      ) : null}
                    </div>
                  );
                })()}
              </div>
              <p className="mt-3 text-lg font-medium">{usd(asset.priceUsd)}</p>
              {asset.change24h !== null && asset.change24h !== undefined && (
                <p className="text-xs text-white/40">
                  24h: {Number(asset.change24h) >= 0 ? "+" : ""}
                  {Number(asset.change24h).toFixed(2)}%
                </p>
              )}
              {asset.closedMarket && (
                <p className="mt-2 text-xs text-amber-200">Underlying market is closed; prices may diverge.</p>
              )}
              {asset.priceStale && (
                <p className="mt-2 text-xs text-amber-200">Price is stale; trading is paused for this token.</p>
              )}
              <p className="text-xs text-white/40">
                {held ? `${held.balance} held` : "No position"}
              </p>
              {(asset.paused || asset.tradingHalted || !asset.available) && (
                <p className="mt-2 text-xs text-amber-200">
                  {asset.paused ? "Paused by issuer" : asset.tradingHalted ? "Trading halted" : "Data unavailable"}
                </p>
              )}
              {blocked ? null : (
                <span className="mt-2 inline-block text-xs text-[#52D4E7]">Trade →</span>
              )}
            </button>
          );
        })}
      </section>

      <div className="flex gap-2" role="tablist" aria-label="Order side">
        {(
          [
            ["check-in", "Check in · buy stock"],
            ["check-out", "Check out · sell stock"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={side === value}
            onClick={() => pick(value)}
            className={`rounded-full px-4 py-2 text-sm font-medium transition ${
              side === value
                ? "bg-[#0795B0] text-white"
                : "border border-white/15 text-white/60 hover:border-[#39BED3] hover:text-white"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {selected && !tradable && (
        <p role="alert" className="rounded-lg bg-amber-400/10 p-3 text-sm text-amber-200">
          {selected.paused
            ? `${selected.symbol} is paused by the issuer. Check-in and check-out are disabled until transfers resume.`
            : selected.tradingHalted
              ? `${selected.symbol} trading is halted right now.`
              : selected.unavailableReason || `${selected.symbol} is unavailable right now.`}
        </p>
      )}

      {result ? (
        <section aria-live="polite" className="w-full rounded-2xl border border-white/10 p-6">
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
                  ? result.side === "check-in"
                    ? "Stock acquired"
                    : "Position sold"
                  : result.status === "failed"
                    ? "Order failed"
                    : "Order submitted"}
              </h2>
              <p className="text-xs text-white/45">{statusLabel(result)}</p>
            </div>
          </div>
          <dl className="mt-5 space-y-3 border-y border-white/10 py-4 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-white/45">
                {result.side === "check-in" ? "Paid" : "Sold"}
              </dt>
              <dd>
                {result.inputAmount} {result.side === "check-in" ? result.stablecoin : result.symbol}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-white/45">Received</dt>
              <dd>
                {result.outputAmount} {result.side === "check-in" ? result.symbol : result.stablecoin}
              </dd>
            </div>
          </dl>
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
              View on Solscan <ArrowUpRight size={15} />
            </a>
          )}
          <button
            type="button"
            onClick={() => {
              resetTrade();
              setAmount("");
            }}
            className={`${primary} mt-6`}
          >
            Place another order
          </button>
        </section>
      ) : (
        <section className="w-full">
          <form onSubmit={openQuote} className="space-y-4">
            <div>
              <label htmlFor="stock-symbol" className="mb-2 block text-sm font-medium">
                Stock
              </label>
              <select
                id="stock-symbol"
                className={field}
                value={selected?.symbol ?? ""}
                onChange={event => pick(side, event.target.value)}
              >
                {assets.map(asset => (
                  <option key={asset.symbol} value={asset.symbol} disabled={!asset.available}>
                    {asset.symbol} — {asset.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="stock-stable" className="mb-2 block text-sm font-medium">
                {side === "check-in" ? "Pay with" : "Receive"}
              </label>
              <select
                id="stock-stable"
                className={field}
                value={stablecoin}
                onChange={event => {
                  setStablecoin(event.target.value as StablecoinSymbol);
                  setAmount("");
                  resetTrade();
                }}
              >
                <option value="USDC">USDC</option>
                <option value="USDT">USDT</option>
              </select>
            </div>

            <div className="rounded-2xl border border-white/20 p-4 focus-within:border-[#0795B0]/70">
              <label htmlFor="stock-amount" className="block text-sm font-medium text-white/65">
                {side === "check-in" ? `Amount in ${stablecoin}` : `Shares of ${selected?.symbol ?? ""}`}
              </label>
              <div className="mt-2 flex items-center gap-3">
                <input
                  id="stock-amount"
                  type="text"
                  inputMode="decimal"
                  className="min-w-0 flex-1 bg-transparent py-1 text-3xl font-medium tracking-tight outline-none placeholder:text-white/20"
                  placeholder="0.00"
                  value={amount}
                  disabled={!tradable}
                  onChange={event => {
                    if (/^\d*\.?\d*$/.test(event.target.value)) {
                      setAmount(event.target.value);
                      setQuote(null);
                    }
                  }}
                  required
                />
                <span className="text-base font-medium text-white/60">
                  {side === "check-in" ? stablecoin : selected?.symbol}
                </span>
              </div>
              <div className="mt-3 flex items-center justify-between gap-3 border-t border-white/5 pt-3 text-xs text-white/50">
                <span>
                  Available{" "}
                  <span className="text-white/80">
                    {maxAmount} {side === "check-in" ? stablecoin : selected?.symbol}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAmount(maxAmount);
                    setQuote(null);
                  }}
                  disabled={!tradable}
                  className="rounded-md bg-[#0795B0]/15 px-2.5 py-1 font-semibold text-[#4BC9DE] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Max
                </button>
              </div>
            </div>

            {selected && (
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">
                      {selected.symbol} · {selected.name}
                    </p>
                    <p className="mt-1 text-xs text-white/40">
                      Price {usd(selected.priceUsd)}
                      {selected.change24h !== null && selected.change24h !== undefined && (
                        <>
                          {" "}· 24h{" "}
                          <span
                            className={
                              Number(selected.change24h) >= 0
                                ? "text-emerald-400"
                                : "text-rose-400"
                            }
                          >
                            {Number(selected.change24h) >= 0 ? "+" : ""}
                            {Number(selected.change24h).toFixed(2)}%
                          </span>
                        </>
                      )}
                      {" "}· multiplier {selected.multiplier.toFixed(4)}×
                    </p>
                    <p className="mt-1 text-xs text-white/40">
                      {selected.marketSession
                        ? `Market session: ${selected.marketSession}`
                        : selected.closedMarket
                          ? "Underlying market is closed; prices may diverge."
                          : "Underlying market is open."}
                      {selected.priceStale ? " · Price is stale; trading paused." : ""}
                      {selected.paused ? " · Paused by issuer." : ""}
                      {selected.tradingHalted ? " · Trading halted." : ""}
                    </p>
                  </div>
                  {(() => {
                    const pts = sparklinePoints(selected.sparkline);
                    const up = (selected.change24h ?? 0) >= 0;
                    if (!pts) return null;
                    return (
                      <svg
                        width="120"
                        height="40"
                        viewBox="0 0 48 20"
                        fill="none"
                        className="shrink-0"
                        preserveAspectRatio="none"
                      >
                        <polyline
                          points={pts}
                          className={up ? "stroke-emerald-400" : "stroke-rose-400"}
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          fill="none"
                        />
                      </svg>
                    );
                  })()}
                </div>
                {(selected.marketCap || selected.volume24h || selected.high24h || selected.low24h) && (
                  <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
                    {selected.marketCap ? (
                      <div className="rounded-xl border border-white/10 bg-black/10 p-3">
                        <p className="text-white/45">Market cap</p>
                        <p className="font-medium tabular-nums">
                          ${Number(selected.marketCap).toLocaleString("en-US", { maximumFractionDigits: 0 })}
                        </p>
                      </div>
                    ) : null}
                    {selected.volume24h ? (
                      <div className="rounded-xl border border-white/10 bg-black/10 p-3">
                        <p className="text-white/45">24h volume</p>
                        <p className="font-medium tabular-nums">
                          ${Number(selected.volume24h).toLocaleString("en-US", { maximumFractionDigits: 0 })}
                        </p>
                      </div>
                    ) : null}
                    {selected.high24h ? (
                      <div className="rounded-xl border border-white/10 bg-black/10 p-3">
                        <p className="text-white/45">24h high</p>
                        <p className="font-medium tabular-nums">{usd(selected.high24h)}</p>
                      </div>
                    ) : null}
                    {selected.low24h ? (
                      <div className="rounded-xl border border-white/10 bg-black/10 p-3">
                        <p className="text-white/45">24h low</p>
                        <p className="font-medium tabular-nums">{usd(selected.low24h)}</p>
                      </div>
                    ) : null}
                  </div>
                )}
                <p className="mt-2 text-xs text-white/40">
                  default slippage 0.50% · balances are shown net of the multiplier.
                </p>
              </div>
            )}

            {error && (
              <p role="alert" className="rounded-lg bg-red-400/10 p-3 text-sm text-red-200">
                {error}
              </p>
            )}

            <button
              type="submit"
              className={primary}
              disabled={!tradable || !amount.trim() || quoting || loading}
            >
              {quoting ? (
                <>
                  <Loader2 className="animate-spin" size={16} /> Getting a quote…
                </>
              ) : (
                <>
                  Review order <ChevronDown className="-rotate-90" size={16} />
                </>
              )}
            </button>
          </form>

          {quote && (
            <div className="mt-6 rounded-2xl border border-[#0795B0]/40 p-5">
              <h2 className="text-lg font-semibold">Review {quote.symbol} {quote.side}</h2>
              <dl className="mt-4 space-y-3 border-y border-white/10 py-4 text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="text-white/45">You pay</dt>
                  <dd>
                    {quote.inputAmount} {quote.inputSymbol}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-white/45">You receive (estimated)</dt>
                  <dd>
                    {quote.outputAmount} {quote.outputSymbol}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-white/45">Minimum received</dt>
                  <dd>
                    {quote.minimumReceived} {quote.outputSymbol}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-white/45">Slippage / price impact</dt>
                  <dd>
                    {(quote.slippageBps / 100).toFixed(2)}% /{" "}
                    {quote.priceImpactPct.toFixed(2)}%
                  </dd>
                </div>
                <p className="text-xs leading-5 text-white/40">
                  Quotes are indicative and expire at{" "}
                  {new Date(quote.expiresAt).toLocaleTimeString()}. Your minimum is enforced when
                  the order is submitted.
                </p>
              </dl>
              <form onSubmit={confirm} className="mt-4 space-y-3">
                <label htmlFor="stock-password" className="block text-sm text-white/70">
                  NexusPay password
                </label>
                <input
                  id="stock-password"
                  type="password"
                  autoComplete="current-password"
                  className={field}
                  value={password}
                  onChange={event => setPassword(event.target.value)}
                  disabled={submitting}
                  required
                />
                {!user?.hasPassword && (
                  <p className="text-xs text-amber-200">
                    Set an account password in Settings before trading.
                  </p>
                )}
                {error && (
                  <p role="alert" className="rounded-lg bg-red-400/10 p-3 text-sm text-red-200">
                    {error}
                  </p>
                )}
                <button type="submit" className={primary} disabled={submitting || !password.trim()}>
                  {submitting ? (
                    <>
                      <Loader2 className="animate-spin" size={16} /> Submitting…
                    </>
                  ) : (
                    "Confirm order"
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuote(null);
                    setPassword("");
                  }}
                  disabled={submitting}
                  className="w-full py-1 text-sm text-white/50 disabled:opacity-40"
                >
                  Edit order
                </button>
              </form>
            </div>
          )}
        </section>
      )}

      <section>
        <div className="mb-3 flex items-center justify-between">
          <p className="text-sm text-white/50">Recent stock orders</p>
          <button
            type="button"
            onClick={() => void loadHistory()}
            disabled={historyLoading}
            className="inline-flex items-center gap-2 text-xs text-[#39BED3] disabled:opacity-40"
          >
            <RefreshCw size={13} className={historyLoading ? "animate-spin" : ""} /> Refresh
          </button>
        </div>
        {history.length ? (
          <ul className="divide-y divide-white/5 rounded-2xl border border-white/10">
            {history.map(order => (
              <li key={order.id} className="flex items-start justify-between gap-4 p-4">
                <div className="min-w-0">
                  <p className="truncate text-sm">
                    {order.side === "check-in" ? "Bought" : "Sold"} {order.symbol}
                  </p>
                  <p className="mt-1 text-xs text-white/40">
                    {new Date(order.createdAt).toLocaleString()} ·{" "}
                    <span className={statusTone(order)}>{statusLabel(order)}</span>
                  </p>
                  {order.failureReason && (
                    <p className="mt-1 text-xs text-amber-200">{order.failureReason}</p>
                  )}
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-sm font-medium">
                    {order.side === "check-in" ? "+" : "−"}
                    {order.outputAmount} {order.side === "check-in" ? order.symbol : order.stablecoin}
                  </p>
                  <p className="text-xs text-white/40">
                    {order.inputAmount} {order.side === "check-in" ? order.stablecoin : order.symbol}
                  </p>
                  {order.explorerUrl && (
                    <a
                      href={order.explorerUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-flex items-center gap-1 text-xs text-[#39BED3]"
                    >
                      Solscan <ArrowUpRight size={12} />
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-2xl border border-white/10 p-6 text-sm text-white/45">
            {historyLoading ? "Loading orders…" : "No tokenized-stock orders yet."}
          </p>
        )}
      </section>
    </div>
  );
}

export default function StocksPage() {
  return (
    <AuthGuard>
      <main className="min-h-dvh bg-gradient-to-br from-[#102729] to-[#0D1718] text-white">
        <AppHeader />
        <div className="mx-auto w-full max-w-[112rem] px-4 py-5 sm:px-6 sm:py-8 md:w-[92%] lg:w-[86%] lg:px-8 2xl:w-[82%]">
          <Link
            href="/home"
            aria-label="Back to wallet"
            className="mb-5 inline-flex items-center gap-2 text-sm text-white/55 transition hover:text-white"
          >
            <ArrowLeft size={16} /> Wallet
          </Link>
          <div className="mb-6 flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#0795B0]/15 text-[#39BED3]">
              <TrendingUp size={20} />
            </span>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                Tokenized stocks
              </h1>
              <p className="text-sm text-white/45">
                Check in with USDC or USDT, check out back to stablecoin. Solana mainnet.
              </p>
            </div>
          </div>
          <StockWorkspace />
        </div>
      </main>
    </AuthGuard>
  );
}
