"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  Clock,
  ExternalLink,
  Gift as GiftIcon,
  Loader2,
  Smartphone,
  Wallet,
} from "lucide-react";
import toast from "react-hot-toast";
import { useAuth } from "@/context/AuthContext";
import AppHeader from "@/components/layout/AppHeader";
import {
  claimAddressError,
  claimAddressMaxLength,
  claimAddressPlaceholder,
  formatGiftCodeInput,
  giftAPI,
  giftErrorCode,
  giftErrorMessage,
  giftExplorerTxUrl,
  giftStatusLabels,
  isGiftActive,
  stripGiftCode,
  validateClaimAddress,
  type GiftView,
} from "@/lib/gifts";

const field =
  "w-full rounded-xl border border-white/20 bg-transparent [color-scheme:dark] px-3.5 py-3 text-sm text-white outline-none transition focus:border-[#39BED3] focus:ring-2 focus:ring-[#0795B0]/20 disabled:opacity-50 font-mono uppercase tracking-widest";
const primary =
  "flex w-full items-center justify-center gap-2 rounded-xl bg-[#0795B0] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#06849C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#39BED3] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0E1617] disabled:cursor-not-allowed disabled:opacity-40";
const secondary =
  "flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 px-5 py-3 text-sm font-semibold text-white/80 transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40";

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

function statusPillClass(status: GiftView["status"]): string {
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

export default function ClaimPage() {
  const { isAuthenticated } = useAuth();
  const [codeInput, setCodeInput] = useState("");
  const [gift, setGift] = useState<GiftView | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [address, setAddress] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState("");
  const loadedCode = useRef("");

  const lookup = async (rawCode: string, silent = false) => {
    const code = formatGiftCodeInput(rawCode);
    if (stripGiftCode(code).length !== 12) {
      if (!silent)
        setError("Enter the 12-character code from your sender.");
      return;
    }
    if (!silent) {
      setChecking(true);
      setError("");
      setClaimError("");
    }
    try {
      const view = await giftAPI.lookup(code);
      setGift(view);
      setCodeInput(code);
      loadedCode.current = code;
      if (!silent) setError("");
    } catch (failure) {
      if (!silent) {
        setGift(null);
        loadedCode.current = "";
        setError(giftErrorMessage(failure));
      }
    } finally {
      if (!silent) setChecking(false);
    }
  };

  // Deep link: /claim?code=XXXX-XXXX-XXXX
  useEffect(() => {
    const preset = new URLSearchParams(window.location.search).get("code");
    if (preset && stripGiftCode(preset).length === 12)
      void lookup(preset);
  }, []);

  // Follow funding, claims and refunds without user interaction.
  useEffect(() => {
    if (!gift || !loadedCode.current) return;
    if (!isGiftActive(gift.status) || gift.status === "pending") return;
    let stopped = false;
    const timer = setInterval(async () => {
      try {
        const view = await giftAPI.lookup(loadedCode.current);
        if (stopped) return;
        setGift(view);
      } catch {
        // Keep the last known status on transient read failures.
      }
    }, 4_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [gift?.status, gift?.id]);

  const submitLookup = (event: FormEvent) => {
    event.preventDefault();
    void lookup(codeInput);
  };

  const claimToWallet = async () => {
    if (!gift || claiming) return;
    setClaiming(true);
    setClaimError("");
    try {
      const view = await giftAPI.claimWallet({ code: loadedCode.current });
      setGift(view);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("nexuspay:transactions-updated"));
      }
      toast.success("Gift claimed to your NexusPay wallet.");
    } catch (failure) {
      setClaimError(giftErrorMessage(failure));
      if (giftErrorCode(failure) === "GIFT_NOT_READY")
        void lookup(loadedCode.current, true);
    } finally {
      setClaiming(false);
    }
  };

  const claimToAddress = async (event: FormEvent) => {
    event.preventDefault();
    if (!gift || claiming) return;
    const trimmed = address.trim();
    if (!validateClaimAddress(gift.network, trimmed)) {
      setClaimError(claimAddressError(gift.network));
      return;
    }
    setClaiming(true);
    setClaimError("");
    try {
      const view = await giftAPI.claimExternal({
        code: loadedCode.current,
        address: trimmed,
      });
      setGift(view);
      setAddress("");
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("nexuspay:transactions-updated"));
      }
      toast.success("Claim submitted — funds are on their way.");
    } catch (failure) {
      setClaimError(giftErrorMessage(failure));
      if (giftErrorCode(failure) === "GIFT_NOT_READY")
        void lookup(loadedCode.current, true);
    } finally {
      setClaiming(false);
    }
  };

  const status = gift?.status;
  const pending = status === "pending";
  const busy =
    status === "funding_amount" ||
    status === "funding_gas" ||
    status === "claiming" ||
    status === "refunding";

  return (
    <main className="min-h-dvh bg-gradient-to-br from-[#102729] to-[#0D1718] text-white">
      <AppHeader />
      <div className="mx-auto w-full max-w-[112rem] px-4 py-5 sm:px-6 sm:py-8 md:w-[92%] lg:w-[86%] lg:px-8 2xl:w-[82%]">
        <Link
          href="/home"
          className="mb-5 inline-flex items-center gap-2 text-sm text-white/55 transition hover:text-white"
        >
          <ArrowLeft size={16} /> Wallet
        </Link>
        <div className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Claim a gift
          </h1>
          <p className="mt-1 text-sm text-white/50">
            Enter the one-time code from your sender to receive your gift.
          </p>
        </div>
        <div className="mx-auto max-w-2xl">
        {!gift && (
          <form onSubmit={submitLookup} className="space-y-4">
            <div>
              <label htmlFor="gift-code" className="mb-2 block text-sm font-medium">
                Gift code
              </label>
              <input
                id="gift-code"
                className={field}
                value={codeInput}
                onChange={(event) => {
                  setCodeInput(formatGiftCodeInput(event.target.value));
                  setError("");
                }}
                placeholder="XXXX-XXXX-XXXX"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={14}
                inputMode="text"
                aria-describedby="gift-code-help"
              />
              <p
                id="gift-code-help"
                className="mt-2 text-xs leading-5 text-white/40"
              >
                Codes look like ABCD-EFGH-JKMN and are case-insensitive.
              </p>
            </div>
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
              disabled={checking || stripGiftCode(codeInput).length !== 12}
            >
              {checking ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  Checking…
                </>
              ) : (
                <>
                  <GiftIcon size={17} />
                  Check gift
                </>
              )}
            </button>
          </form>
        )}

        {gift && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-white/15 bg-white/[0.03] p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-white/45">
                    Gift
                  </p>
                  <p className="mt-1 text-3xl font-semibold tracking-tight">
                    {gift.amount}{" "}
                    <span className="text-lg text-white/45">
                      {gift.tokenSymbol}
                    </span>
                  </p>
                </div>
                <div
                  className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium ${statusPillClass(gift.status)}`}
                  role="status"
                >
                  {busy && <Loader2 size={13} className="animate-spin" />}
                  {giftStatusLabels[gift.status]}
                </div>
              </div>
              <p className="mt-3 break-all font-mono text-sm tracking-[0.14em] text-white/70">
                {codeInput || loadedCode.current}
              </p>
              {gift.expiresAt && pending && (
                <p className="mt-3 text-xs text-white/50">
                  <Countdown expiresAt={gift.expiresAt} />
                  {" — unclaimed funds return to the sender automatically."}
                </p>
              )}
              {busy && !pending && (
                <p className="mt-3 text-xs text-white/50">
                  This page updates automatically — keep it open.
                </p>
              )}
              {status === "claimed" && (
                <div className="mt-4 rounded-xl border border-emerald-400/25 bg-emerald-400/5 p-3 text-sm text-emerald-100">
                  <Check size={15} className="mr-1.5 inline" />
                  Claimed
                  {gift.claimDestination
                    ? ` to ${truncateAddress(gift.claimDestination)}`
                    : ""}
                  {gift.claimTxHash && (
                    <>
                      {" · "}
                      <a
                        href={giftExplorerTxUrl(
                          gift.claimTxHash,
                          gift.network,
                        )}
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
              {(status === "refunded" || status === "refunding") && (
                <div className="mt-4 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3 text-sm text-amber-100">
                  This gift expired before it was claimed and has been returned
                  to the sender.
                  {gift.refundTxHash && (
                    <>
                      {" "}
                      <a
                        href={giftExplorerTxUrl(
                          gift.refundTxHash,
                          gift.network,
                        )}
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
              {status === "failed" && (
                <div className="mt-4 rounded-xl border border-red-400/25 bg-red-400/5 p-3 text-sm text-red-200">
                  {gift.failureReason ||
                    "This gift could not be completed and was closed."}
                </div>
              )}
            </div>

            {pending && (
              <div className="rounded-2xl border border-white/15 bg-white/[0.03] p-5 sm:p-6">
                <h2 className="text-base font-semibold">Where should it go?</h2>
                <p className="mt-1 text-xs leading-5 text-white/45">
                  Claim into your NexusPay account, or paste any wallet address
                  to receive it there.
                </p>
                <div className="mt-4 space-y-2">
                  {isAuthenticated ? (
                    <button
                      type="button"
                      onClick={claimToWallet}
                      disabled={claiming}
                      className={primary}
                    >
                      {claiming ? (
                        <>
                          <Loader2 size={16} className="animate-spin" />
                          Claiming to NexusPay…
                        </>
                      ) : (
                        <>
                          <Smartphone size={17} />
                          Claim to my NexusPay wallet
                        </>
                      )}
                    </button>
                  ) : (
                    <Link
                      href={`/login?next=${encodeURIComponent(
                        `/claim?code=${loadedCode.current || codeInput}`,
                      )}`}
                      className={primary}
                    >
                      <Smartphone size={17} />
                      Sign in to claim to NexusPay
                    </Link>
                  )}
                </div>
                <form onSubmit={claimToAddress} className="mt-4 space-y-3">
                  <label
                    htmlFor="claim-address"
                    className="block text-sm font-medium"
                  >
                    Or claim to a wallet address
                  </label>
                  <input
                    id="claim-address"
                    className={field}
                    style={{ textTransform: "none" }}
                    value={address}
                    onChange={(event) => {
                      setAddress(event.target.value);
                      setClaimError("");
                    }}
                    placeholder={claimAddressPlaceholder(gift.network)}
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={claimAddressMaxLength(gift.network)}
                    disabled={claiming}
                  />
                  <button
                    type="submit"
                    className={secondary}
                    disabled={claiming || !address.trim()}
                  >
                    {claiming ? (
                      <>
                        <Loader2 size={16} className="animate-spin" />
                        Claiming…
                      </>
                    ) : (
                      <>
                        <Wallet size={16} />
                        Claim to this address
                      </>
                    )}
                  </button>
                </form>
                {claimError && (
                  <p
                    role="alert"
                    className="mt-3 rounded-lg bg-red-400/10 p-3 text-sm text-red-200"
                  >
                    {claimError}
                  </p>
                )}
                <p className="mt-3 text-xs leading-5 text-white/40">
                  Claiming is final. Double-check the address — funds cannot be
                  moved after the claim confirms.
                </p>
              </div>
            )}

            {!pending && claimError && (
              <p
                role="alert"
                className="rounded-lg bg-red-400/10 p-3 text-sm text-red-200"
              >
                {claimError}
              </p>
            )}

            <button
              type="button"
              onClick={() => {
                setGift(null);
                setCodeInput("");
                loadedCode.current = "";
                setError("");
                setClaimError("");
                setAddress("");
              }}
              className={secondary}
            >
              <ExternalLink size={15} />
              Check another code
            </button>
          </div>
        )}
        </div>
      </div>
    </main>
  );
}
