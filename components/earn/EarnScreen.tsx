"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpFromLine,
  CheckCircle2,
  ChevronDown,
  Clock3,
  ExternalLink,
  Info,
  Loader2,
  ShieldCheck,
  Sprout,
} from "lucide-react";
import AppHeader from "@/components/layout/AppHeader";
import {
  earnAPI,
  earnErrorMessage,
  newIdempotencyKey,
  type EarnActionResult,
  type EarnPosition,
  type EarnVault,
} from "@/lib/earn";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

const field =
  "w-full rounded-xl border border-white/20 bg-transparent [color-scheme:dark] px-3.5 py-3 text-sm text-white outline-none focus:border-[#39BED3] focus:ring-2 focus:ring-[#0795B0]/20 disabled:opacity-50";
const primary =
  "flex w-full items-center justify-center gap-2 rounded-xl bg-[#0795B0] px-5 py-3 text-sm font-semibold text-white hover:bg-[#06849C] disabled:cursor-not-allowed disabled:opacity-40";
const secondary =
  "flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-5 py-3 text-sm font-semibold text-white hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40";

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});
const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

const CHAIN_LABEL: Record<EarnVault["chain"], string> = {
  solana: "Solana",
  stellar: "Stellar",
  base: "Base",
  ethereum: "Ethereum",
  arbitrum: "Arbitrum",
  arc: "Arc",
};

type Mode = "deposit" | "withdraw";
type Tab = "vaults" | "positions" | "history";

function statusPill(vault: EarnVault) {
  if (vault.status === "paused") return { label: "Paused", className: "bg-white/10 text-white/60" };
  if (vault.status === "low_liquidity")
    return { label: "Low liquidity", className: "bg-amber-400/10 text-amber-300" };
  // A healthy vault that is still closed is "Closed" (not "Low liquidity"):
  // the protocol may simply not be enabled or a kill switch may be on.
  if (!vault.depositsOpen) return { label: "Closed", className: "bg-amber-400/10 text-amber-300" };
  return { label: "Open", className: "bg-emerald-400/10 text-emerald-300" };
}

/** Mirrors the payments history status pills. */
function historyStatus(status: string) {
  const statuses: Record<string, { label: string; style: string }> = {
    confirmed: { label: "Success", style: "text-emerald-300 bg-emerald-400/10" },
    submitted: { label: "Confirming", style: "text-[#39BED3] bg-[#0795B0]/10" },
    pending: { label: "Pending", style: "text-amber-300 bg-amber-400/10" },
    failed: { label: "Failed", style: "text-red-300 bg-red-400/10" },
    review: { label: "In review", style: "text-amber-300 bg-amber-400/10" },
  };
  return statuses[status] || { label: status, style: "text-white/60 bg-white/5" };
}

/** Liquidity is `null` when the protocol publishes no scalar figure. */
function liquidityLabel(value: number | null) {
  return value === null ? "—" : `$${compact.format(value)}`;
}

/** Compact USD for card metadata, so large TVL values never wrap mid-number. */
function compactUsd(value: number) {
  return `$${compact.format(value)}`;
}

export default function EarnScreen() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("vaults");
  const [chain, setChain] = useState<"all" | EarnVault["chain"]>("all");
  const [dialog, setDialog] = useState<{ mode: Mode; vault: EarnVault } | null>(null);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<EarnActionResult | null>(null);
  const [showDisclosure, setShowDisclosure] = useState(false);

  const vaults = useQuery({
    queryKey: ["earn-vaults"],
    queryFn: earnAPI.vaults,
    staleTime: 60_000,
    placeholderData: (previous: any) => previous,
  });
  const positions = useQuery({
    queryKey: ["earn-positions"],
    queryFn: earnAPI.positions,
    staleTime: 15_000,
    placeholderData: (previous: any) => previous,
  });
  const history = useQuery({
    queryKey: ["earn-history"],
    queryFn: earnAPI.history,
    staleTime: 15_000,
    placeholderData: (previous: any) => previous,
  });
  const disclosure = useQuery({
    queryKey: ["earn-disclosure"],
    queryFn: earnAPI.disclosure,
    staleTime: 60 * 60_000,
    placeholderData: (previous: any) => previous,
  });

  const positionByVault = useMemo(() => {
    const map = new Map<string, EarnPosition>();
    for (const position of positions.data || []) map.set(position.vaultId, position);
    return map;
  }, [positions.data]);

  const totalValue = (positions.data || []).reduce((sum, position) => sum + position.valueUsd, 0);
  const totalYield = (positions.data || []).reduce(
    (sum, position) => sum + position.accruedYieldUsd,
    0,
  );

  const chains = useMemo(() => {
    const seen = new Set<EarnVault["chain"]>();
    for (const vault of vaults.data || []) seen.add(vault.chain);
    return [...seen];
  }, [vaults.data]);

  const visibleVaults = (vaults.data || []).filter(
    vault => chain === "all" || vault.chain === chain,
  );

  function openDialog(mode: Mode, vault: EarnVault) {
    setDialog({ mode, vault });
    setAmount("");
    setError("");
    setResult(null);
  }

  function closeDialog() {
    if (busy) return;
    setDialog(null);
    setError("");
    setResult(null);
  }

  async function submit() {
    if (!dialog || busy) return;
    setBusy(true);
    setError("");
    try {
      const trimmed = amount.trim();
      if (!/^\d+(\.\d{1,7})$/.test(trimmed) || Number(trimmed) <= 0) {
        throw new Error("Enter an amount greater than zero.");
      }
      const payload = {
        vaultId: dialog.vault.id,
        amount: trimmed,
        idempotencyKey: newIdempotencyKey(dialog.mode),
      };
      const action = dialog.mode === "deposit" ? earnAPI.deposit : earnAPI.withdraw;
      const response = await action(payload);
      setResult(response);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["earn-positions"] }),
        queryClient.invalidateQueries({ queryKey: ["earn-history"] }),
        queryClient.invalidateQueries({ queryKey: ["earn-vaults"] }),
      ]);
    } catch (caught) {
      setError(earnErrorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  const loading = vaults.isLoading;

  return (
    <main className="min-h-dvh bg-gradient-to-br from-[#102729] to-[#0D1718] text-white">
      <AppHeader />
      <div className="mx-auto w-full max-w-[112rem] px-4 py-5 sm:px-6 sm:py-8 md:w-[92%] lg:w-[86%] lg:px-8 2xl:w-[82%]">
        <div className="mb-5 flex items-center justify-between">
          <Link
            href="/home"
            className="inline-flex items-center gap-2 text-sm text-white/55 transition hover:text-white"
          >
            <ArrowLeft size={16} />
            Wallet
          </Link>
          <span className="rounded-full border border-[#39BED3]/30 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-[#39BED3]">
            Beta
          </span>
        </div>

        <h1 className="mb-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">Earn</h1>
        <p className="mb-6 text-sm text-white/50">
          Supply stablecoins to audited lending protocols. Variable APY, withdraw when you want.
        </p>

        <section className="mb-6 grid grid-cols-3 gap-2 sm:gap-3">
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3 sm:p-4">
            <p className="text-[11px] text-white/50 sm:text-xs">Earn balance</p>
            <p className="mt-1 text-lg font-semibold tabular-nums sm:text-2xl">
              {usd.format(totalValue)}
            </p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3 sm:p-4">
            <p className="text-[11px] text-white/50 sm:text-xs">Yield earned</p>
            <p className="mt-1 text-lg font-semibold tabular-nums text-emerald-300 sm:text-2xl">
              {usd.format(totalYield)}
            </p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3 sm:p-4">
            <p className="text-[11px] text-white/50 sm:text-xs">Positions</p>
            <p className="mt-1 text-lg font-semibold tabular-nums sm:text-2xl">
              {positions.data?.length || 0}
            </p>
          </div>
        </section>

        <div
          className="mb-5 grid grid-cols-3 gap-1 border-b border-white/10"
          role="group"
          aria-label="Earn view"
        >
          {(
            [
              ["vaults", "Vaults"],
              ["positions", "Positions"],
              ["history", "History"],
            ] as [Tab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
              className={`border-b-2 px-1 py-3 text-xs font-medium transition sm:text-sm ${
                tab === id
                  ? "border-[#39BED3] text-white"
                  : "border-transparent text-white/50 hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/10 bg-white/[0.03] py-16 text-sm text-white/50">
            <Loader2 size={18} className="animate-spin" />
            Loading Earn…
          </div>
        ) : vaults.isError ? (
          <div className="rounded-2xl border border-amber-400/20 bg-amber-400/5 p-4 text-sm text-amber-200">
            <p className="flex items-center gap-2 font-medium">
              <AlertTriangle size={16} /> Earn is unavailable right now
            </p>
            <p className="mt-1 text-amber-200/70">{earnErrorMessage(vaults.error)}</p>
          </div>
        ) : tab === "vaults" ? (
          <>
            {chains.length > 1 && (
              <div className="mb-4 flex flex-wrap gap-2">
                {(["all", ...chains] as const).map(id => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setChain(id)}
                    className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                      chain === id
                        ? "border-[#39BED3] bg-[#39BED3]/10 text-[#7FE3F1]"
                        : "border-white/10 text-white/55 hover:text-white"
                    }`}
                  >
                    {id === "all" ? "All chains" : CHAIN_LABEL[id]}
                  </button>
                ))}
              </div>
            )}

            <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
              {visibleVaults.map(vault => {
                const pill = statusPill(vault);
                const position = positionByVault.get(vault.id);
                return (
                  <article
                    key={vault.id}
                    className="flex flex-col rounded-2xl border border-white/10 bg-white/[0.03] p-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-[11px] uppercase tracking-wide text-white/40">
                          {vault.protocolName} · {CHAIN_LABEL[vault.chain]}
                        </p>
                        <h2 className="mt-1 text-base font-semibold">{vault.name}</h2>
                        {vault.curator && (
                          <p className="text-xs text-white/40">Curated by {vault.curator}</p>
                        )}
                      </div>
                      <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${pill.className}`}>
                        {pill.label}
                      </span>
                    </div>

                    <div className="mt-4 flex items-end justify-between">
                      <div>
                        <p className="text-2xl font-semibold text-[#7FE3F1]">
                          {vault.apy ? `${vault.apy.total.toFixed(2)}%` : "—"}
                        </p>
                        <p className="text-[11px] text-white/40">
                          {vault.apy
                            ? `Variable · base ${vault.apy.base.toFixed(2)}%${
                                vault.apy.incentive > 0
                                  ? ` + ${vault.apy.incentive.toFixed(2)}% incentives`
                                  : ""
                              }`
                            : "APY not published on chain"}
                        </p>
                      </div>
                      <div className="shrink-0 text-right text-[11px] text-white/40">
                        <p>{compactUsd(vault.tvlUsd)} TVL</p>
                        <p>{liquidityLabel(vault.availableLiquidityUsd)} withdrawable</p>
                      </div>
                    </div>

                    {position && (
                      <div className="mt-3 rounded-xl border border-white/10 bg-black/10 px-3 py-2 text-xs text-white/60">
                        Your position{" "}
                        <span className="font-semibold text-white">
                          {position.assets} {vault.asset}
                        </span>{" "}
                        · {usd.format(position.valueUsd)}
                      </div>
                    )}

                    {!vault.depositsOpen && vault.blockedReason && (
                      <p className="mt-3 text-[11px] leading-relaxed text-amber-200/80">
                        {vault.blockedReason}
                      </p>
                    )}

                    <div className="mt-4 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        className={primary}
                        disabled={!vault.depositsOpen || vault.status !== "active"}
                        title={vault.blockedReason ?? undefined}
                        onClick={() => openDialog("deposit", vault)}
                      >
                        <ArrowDownToLine size={16} />
                        Deposit
                      </button>
                      <button
                        type="button"
                        className={secondary}
                        disabled={!position || vault.status === "paused"}
                        onClick={() => openDialog("withdraw", vault)}
                      >
                        <ArrowUpFromLine size={16} />
                        Withdraw
                      </button>
                    </div>
                  </article>
                );
              })}
              {!visibleVaults.length && (
                <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-sm text-white/50">
                  No Earn vaults are available on this chain yet.
                </p>
              )}
            </div>
          </>
        ) : tab === "positions" ? (
          <div className="rounded-2xl border border-white/10 bg-white/[0.03]">
            <div className="border-b border-white/5 px-4 py-4 sm:px-5">
              <h2 className="text-base font-semibold text-white">Your positions</h2>
              <p className="mt-0.5 text-xs text-white/45">
                Live value and accrued yield per vault.
              </p>
            </div>
            {positions.data?.length ? (
              <ul className="divide-y divide-white/5">
                {positions.data.map(position => (
                  <li
                    key={position.vaultId}
                    className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-white">
                        {position.vaultName}
                      </span>
                      <span className="mt-1 block text-xs text-white/45">
                        {position.protocolName} · {CHAIN_LABEL[position.chain]} ·{" "}
                        {position.apy ? `${position.apy.total.toFixed(2)}% variable` : "APY —"}
                      </span>
                    </span>
                    <span className="flex items-center gap-4 sm:gap-6">
                      <span className="text-right">
                        <span className="block text-sm font-medium tabular-nums text-white">
                          {position.assets} {position.asset}
                        </span>
                        <span className="mt-1 block text-xs text-white/45">
                          {usd.format(position.valueUsd)}
                        </span>
                      </span>
                      <span className="text-right">
                        <span className="block text-sm font-medium tabular-nums text-emerald-300">
                          +{usd.format(position.accruedYieldUsd)}
                        </span>
                        <span className="mt-1 block text-xs text-white/45">yield</span>
                      </span>
                      <button
                        type="button"
                        className="shrink-0 rounded-xl border border-white/15 px-3 py-2 text-xs font-semibold text-white/80 hover:bg-white/5"
                        onClick={() => {
                          const vault = (vaults.data || []).find(item => item.id === position.vaultId);
                          if (vault) openDialog("withdraw", vault);
                        }}
                      >
                        Withdraw
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="flex items-center gap-4 px-5 py-8">
                <Sprout className="h-8 w-8 text-[#39BED3]" />
                <div>
                  <p className="text-sm font-medium text-white">No Earn positions yet</p>
                  <p className="mt-1 text-sm text-white/50">Pick a vault to start.</p>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border border-white/10 bg-white/[0.03]">
            <div className="border-b border-white/5 px-4 py-4 sm:px-5">
              <h2 className="text-base font-semibold text-white">Earn activity</h2>
              <p className="mt-0.5 text-xs text-white/45">
                Deposits, withdrawals and daily yield. Explorer links open the chain receipt.
              </p>
            </div>
            {history.data?.length ? (
              <ul className="divide-y divide-white/5">
                {history.data.map(row => {
                  const status = historyStatus(row.status);
                  return (
                    <li key={row.id}>
                      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3.5 sm:px-5">
                        <span className="flex min-w-0 items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0795B0]/10 text-[#39BED3]">
                            {row.type === "withdraw" ? (
                              <ArrowUpFromLine size={16} />
                            ) : row.type === "yield" ? (
                              <Sprout size={16} />
                            ) : (
                              <ArrowDownToLine size={16} />
                            )}
                          </span>
                          <span className="min-w-0">
                            <span className="block text-sm font-medium capitalize text-white">
                              {row.type}
                            </span>
                            <span className="mt-1 block text-xs text-white/45">
                              {new Date(row.createdAt).toLocaleString("en-US", {
                                month: "short",
                                day: "numeric",
                                year: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          </span>
                        </span>
                        <span className="flex items-center gap-3 text-right">
                          <span className="min-w-0">
                            <span className="block text-sm font-medium tabular-nums text-white">
                              {row.amount ? `${row.amount} ${row.asset}` : "—"}
                            </span>
                            <span
                              className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-[11px] ${status.style}`}
                            >
                              {status.label}
                            </span>
                          </span>
                          {row.explorerUrl ? (
                            <a
                              href={row.explorerUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#39BED3] hover:text-[#7FE3F1]"
                              aria-label="View on explorer"
                            >
                              <ExternalLink size={16} />
                            </a>
                          ) : row.status === "pending" || row.status === "submitted" ? (
                            <Clock3 size={16} className="text-white/30" />
                          ) : null}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="flex items-center gap-4 px-5 py-8">
                <Sprout className="h-8 w-8 text-[#39BED3]" />
                <div>
                  <p className="text-sm font-medium text-white">No Earn activity yet</p>
                  <p className="mt-1 text-sm text-white/50">
                    Your deposits and withdrawals will appear here.
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        <section className="mt-8 rounded-2xl border border-white/10 bg-white/[0.02] p-4">
          <button
            type="button"
            className="flex w-full items-center justify-between text-left"
            onClick={() => setShowDisclosure(value => !value)}
            aria-expanded={showDisclosure}
          >
            <span className="flex items-center gap-2 text-sm font-medium text-white/80">
              <ShieldCheck size={16} className="text-[#39BED3]" />
              Earn disclosure
            </span>
            <ChevronDown
              size={16}
              className={`text-white/40 transition ${showDisclosure ? "rotate-180" : ""}`}
            />
          </button>
          {showDisclosure && (
            <div className="mt-3 space-y-2 text-xs leading-relaxed text-white/50">
              {(disclosure.data?.paragraphs || []).map(paragraph => (
                <p key={paragraph}>{paragraph}</p>
              ))}
              {disclosure.isError && (
                <p className="text-amber-200/80">
                  The disclosure could not be loaded. Do not deposit until it is available.
                </p>
              )}
              {disclosure.isLoading && <p className="text-white/40">Loading disclosure…</p>}
              {disclosure.data && (
                <p className="text-white/30">Disclosure version {disclosure.data.version}.</p>
              )}
            </div>
          )}
        </section>
      </div>

      <Dialog open={!!dialog} onOpenChange={open => !open && closeDialog()}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-2xl border-white/10 bg-gradient-to-br from-[#102729] to-[#0D1718] p-6 text-white">
          {dialog && !result && (
            <>
              <DialogTitle className="text-lg font-semibold">
                {dialog.mode === "deposit" ? "Deposit" : "Withdraw"} {dialog.vault.asset}
              </DialogTitle>
              <DialogDescription className="mt-1 text-sm text-white/50">
                {dialog.vault.name} · {CHAIN_LABEL[dialog.vault.chain]} ·{" "}
                {dialog.vault.apy
                  ? `${dialog.vault.apy.total.toFixed(2)}% variable APY`
                  : "APY not published on chain"}
              </DialogDescription>

              <div className="mt-5">
                <label htmlFor="earn-amount" className="mb-1.5 block text-xs text-white/50">
                  Amount ({dialog.vault.asset})
                </label>
                <div className="relative">
                  <input
                    id="earn-amount"
                    inputMode="decimal"
                    className={field}
                    value={amount}
                    onChange={event => setAmount(event.target.value)}
                    placeholder="0.00"
                    disabled={busy}
                  />
                  {dialog.mode === "withdraw" && (
                    <button
                      type="button"
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-xs font-semibold text-[#39BED3] hover:bg-white/5"
                      onClick={() => {
                        const position = positionByVault.get(dialog.vault.id);
                        if (position) setAmount(position.assets);
                      }}
                    >
                      MAX
                    </button>
                  )}
                </div>
                <p className="mt-1.5 text-[11px] text-white/40">
                  {dialog.mode === "deposit"
                    ? `Minimum $${dialog.vault.limits.minDepositUsd} · beta cap $${dialog.vault.limits.vaultCapUsd.toLocaleString()} per vault`
                    : "Withdrawals return to your NexusPay wallet."}
                </p>
              </div>

              <div className="mt-4 flex items-start gap-2 rounded-xl border border-white/10 bg-black/10 p-3 text-[11px] leading-relaxed text-white/50">
                <Info size={14} className="mt-0.5 shrink-0 text-[#39BED3]" />
                <p>
                  Yield is variable and not guaranteed. Smart-contract, curator and liquidity
                  risks apply, and withdrawals can be delayed when a vault is low on liquidity.
                </p>
              </div>

              {error && (
                <p className="mt-3 flex items-start gap-2 rounded-xl border border-red-400/20 bg-red-400/5 p-3 text-xs text-red-300">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                  {error}
                </p>
              )}

              <div className="mt-5 flex gap-2">
                <button type="button" className={secondary} onClick={closeDialog} disabled={busy}>
                  Cancel
                </button>
                <button type="button" className={primary} onClick={submit} disabled={busy}>
                  {busy ? <Loader2 size={16} className="animate-spin" /> : null}
                  {busy ? "Confirming…" : dialog.mode === "deposit" ? "Deposit" : "Withdraw"}
                </button>
              </div>
            </>
          )}

          {dialog && result && (
            <>
              <DialogTitle className="flex items-center gap-2 text-lg font-semibold">
                <CheckCircle2 size={20} className="text-emerald-400" />
                {dialog.mode === "deposit" ? "Deposit complete" : "Withdrawal complete"}
              </DialogTitle>
              <DialogDescription className="mt-1 text-sm text-white/50">
                {result.amount} {dialog.vault.asset} · {dialog.vault.name}
              </DialogDescription>
              {result.notice && (
                <p className="mt-3 rounded-xl border border-amber-400/20 bg-amber-400/5 p-3 text-xs text-amber-200">
                  {result.notice}
                </p>
              )}
              <a
                href={result.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-4 flex items-center justify-between rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-white/70 hover:bg-white/10"
              >
                View transaction
                <ExternalLink size={14} />
              </a>
              <button type="button" className={`${primary} mt-4`} onClick={closeDialog}>
                Done
              </button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </main>
  );
}
