"use client";

import { AccountSecurityNotice } from "@/components/security/AccountSecurityPanel";
import PWAInstallButton from "@/components/pwa/PWAInstallButton";

import { NexusMark, UserIcon } from "@/constants/svg";
import {
  ArrowCircleDown,
  PaperPlaneTilt,
} from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import React, { useEffect, useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LogOut, Settings, User, UserPlus, Plus, Eye, EyeOff, ScanLine, ChevronRight, TrendingUp, PiggyBank, CreditCard } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import dynamic from "next/dynamic";
import loadingJson from "@/public/json/loading.json";

const Player = dynamic(
  () => import("@lottiefiles/react-lottie-player").then((mod) => mod.Player),
  { ssr: false }
);
import { useAuth } from "@/context/AuthContext";
import { useBusiness } from "@/context/BusinessContext";
import { useOptimizedBalance } from "@/hooks/useOptimizedBalance";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import api from "@/lib/api";
import { BalanceSkeleton, BalanceErrorState, BalanceEmptyState } from "@/components/ui/balance-skeleton";
import { RecentTransactions } from "@/components/transactions/RecentTransactions";
import { QRCodeScanner } from "@/components/crypto/QRCodeScanner";
import { cryptoConverter } from "@/lib/crypto-converter";
import { getApiBaseUrl } from "@/lib/config";
import { earnAPI, type EarnPosition } from "@/lib/earn";
import { stocksAPI, type StockBalances } from "@/lib/stocks";

const SLIDES = ["Wallet", "Earn", "Stocks"] as const;

const Home = () => {
  const { user, isAuthenticated, loading: authLoading, logout } = useAuth();
  const {
    currentBusiness,
    businessAccounts,
    loadBusinessAccounts
  } = useBusiness();
  const { balance, loading, error, fetchAllBalances } = useOptimizedBalance();

  const { data: marketData } = useQuery<Record<string, { price: number; change24h: number; sparkline: number[]; image?: string }>>({
    queryKey: ["market-data"],
    queryFn: async () => {
      const response = await api.get("/token/market");
      if (!response.data?.success) throw new Error(response.data?.message || "Market data unavailable");
      return response.data.data;
    },
    staleTime: 30000,
    gcTime: 300000,
    refetchInterval: 60000,
    refetchOnWindowFocus: true,
  });

  // Make sure wallet details (balance + assets) are fetched on mount for the
  // signed-in account instead of relying solely on cache state.
  useEffect(() => {
    if (user?.walletAddress) {
      void fetchAllBalances(true);
    }
  }, [user?.walletAddress, fetchAllBalances]);

  const walletPending = !user?.walletAddress;
  const [openLogoutDialog, setOpenLogoutDialog] = useState(false);
  const [balanceHidden, setBalanceHidden] = useState(false);
  const [activeSlide, setActiveSlide] = useState(0);
  const [showScanner, setShowScanner] = useState(false);
  const [selectedAsset, setSelectedAsset] = useState<any>(null);
  const [showAllAssets, setShowAllAssets] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const modalOpenedRef = useRef(false);
  const [botNetworks, setBotNetworks] = useState<{ id: string; name: string }[]>([]);
  const [usdToKesRate, setUsdToKesRate] = useState<number>(130);
  const router = useRouter();

  // Earn/Stocks summaries are only fetched when their slide is active, so the
  // wallet tab stays fast and never pulls unrelated data.
  const { data: earnPositions } = useQuery<EarnPosition[]>({
    queryKey: ["home-earn-positions"],
    queryFn: earnAPI.positions,
    enabled: activeSlide === 1,
    staleTime: 30000,
  });
  const { data: stockBalances, isFetching: stockBalancesFetching } = useQuery<StockBalances>({
    queryKey: ["home-stock-balances"],
    queryFn: async () => stocksAPI.balances(),
    enabled: activeSlide === 2,
    staleTime: 30000,
    placeholderData: keepPreviousData,
  });

  useEffect(() => {
    let active = true;
    fetch(`${getApiBaseUrl()}/botchain/networks`)
      .then((response) => response.json())
      .then((json) => {
        if (!active || !Array.isArray(json?.data)) return;
        setBotNetworks(
          json.data
            .filter((network: any) => network.enabled)
            .map((network: any) => ({ id: network.id, name: network.name }))
        );
      })
      .catch(() => { /* Selection stays on legacy chains when capabilities are unavailable. */ });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      router.replace("/onboarding");
    }
  }, [router, isAuthenticated, authLoading]);

  // Map a wallet asset's chain key to the id used by the send screen so the
  // selected coin opens on the matching network instead of the default.
  const assetToSendChain = (chain: string, token?: string) => {
    if (chain === "solana") return "solana:mainnet";
    if (chain === "solana-testnet") return "solana:testnet";
    if (chain === "stellar") return "stellar:mainnet";
    if (chain === "stellar-testnet") return "stellar:testnet";
    if (chain === "market") {
      // Supported (zero-balance) tokens have no chain of their own; pick the
      // network that actually lists this symbol so the send form does not fall
      // back to an unrelated default coin.
      const symbol = String(token || "").toUpperCase();
      if (symbol === "BTC") return "solana:mainnet";
      if (symbol === "SOL") return "solana:mainnet";
      if (symbol === "XLM") return "stellar:mainnet";
      if (symbol === "ETH" || symbol === "WETH") return "ethereum";
      if (symbol === "WBTC") return "ethereum";
      if (symbol === "USDC" || symbol === "USDT" || symbol === "DAI" || symbol === "ARB") return "arbitrum";
      return null;
    }
    return chain;
  };
  const handleSend = (asset?: any) => {
    const params = new URLSearchParams();
    const sendChain = asset?.chain ? assetToSendChain(String(asset.chain), asset?.token) : null;
    if (sendChain) params.set("chain", sendChain);
    if (asset?.token) params.set("token", String(asset.token));
    const qs = params.toString();
    router.replace(qs ? `/crypto?${qs}` : "/crypto");
  };
  const handleReceive = () => router.replace("/receive");
  const handlePay = () => router.replace("/pay");
  const handleBuy = () => router.replace("/buy-crypto");
  const handleEarn = () => router.replace("/earn");
  const handleStocks = () => router.replace("/stocks");

  const handleLogout = async () => {
    setOpenLogoutDialog(true);
    await logout();
    router.replace("/onboarding");
  };

  const handleSettings = () => router.push("/settings");

  const handleRefresh = () => {
    fetchAllBalances(true);
  };

  const getCurrentBalance = () => balance;

  const getTotalUSDValue = () => {
    const currentBalance = getCurrentBalance();
    return currentBalance?.totalUSDValue || 0;
  };

  const getChainBalances = () => {
    const currentBalance = getCurrentBalance();
    return currentBalance?.balances || {};
  };

  useEffect(() => {
    const loadRate = async () => {
      try {
        const rates = await cryptoConverter.getConversionRates();
        const computed = 1 / rates.kes;
        if (isFinite(computed) && computed > 0) setUsdToKesRate(computed);
      } catch {
        // keep default fallback
      }
    };
    loadRate();
  }, []);

  const getKESEquivalent = () => {
    const usdAmount = getTotalUSDValue();
    return usdAmount * usdToKesRate;
  };

  const goTo = (i: number) => setActiveSlide(((i % 3) + 3) % 3);

  const currentBalance = getCurrentBalance();
  const usdBalances = currentBalance?.usdBalances;
  const assetEntries = Object.entries(getChainBalances())
    .flatMap(([chain, tokens]) =>
      Object.entries(tokens).map(([token, amount]) => {
        const usdValue = usdBalances?.[chain]?.[token] ?? 0;
        const market = marketData?.[token.toUpperCase()];
        const price = market?.price && market.price > 0 ? market.price : (amount > 0 ? usdValue / amount : 0);
        const change24h = market?.change24h ?? 0;
        const sparkline = market?.sparkline ?? [];
        const image = market?.image;
        return { chain, token, amount, usdValue, price, change24h, sparkline, image };
      }),
    )
    .sort((a, b) => (b.usdValue || 0) - (a.usdValue || 0));

  // Combined asset list: holdings (sorted by USD value desc) followed by the
  // supported tokens the wallet does not yet hold. This keeps the inline list
  // scrollable even when the account holds fewer than three tokens.
  const supportedEntries = marketData
    ? Object.entries(marketData)
        .filter(([sym]) => !assetEntries.some((a) => a.token === sym))
        .map(([sym, m]) => ({
          chain: "market",
          token: sym,
          amount: 0,
          usdValue: 0,
          price: m.price,
          change24h: m.change24h,
          sparkline: m.sparkline,
          image: m.image,
        }))
    : [];
  const allAssetEntries = [...assetEntries, ...supportedEntries].sort(
    (a, b) => (b.usdValue || 0) - (a.usdValue || 0),
  );

  const sparklinePoints = (points: number[]) => {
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
  };
  const assetCount = assetEntries.length;


  const networkName = (chain: string) =>
    botNetworks.find((n) => n.id === chain)?.name ||
    chain.charAt(0).toUpperCase() + chain.slice(1);

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-gradient-to-br from-[#102729] to-[#0D1718] text-white">
      <header className="shrink-0 border-b border-white/10">
        <div className="flex w-full items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/home" aria-label="NexusPay home">
              <Image src={NexusMark} alt="NexusPay" className="h-8 w-auto" priority />
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <PWAInstallButton />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="My Account"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0795B0]"
                  onClick={() => {
                    if (user?.id && businessAccounts.length === 0) {
                      loadBusinessAccounts();
                    }
                  }}
                >
                  <Image src={UserIcon} alt="" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-56">
                <DropdownMenuLabel className="flex items-center gap-2">
                  <User className="h-4 w-4" />
                  My Account
                </DropdownMenuLabel>
                <DropdownMenuSeparator />

                <DropdownMenuItem onClick={handleSettings}>
                  <Settings className="mr-2 h-4 w-4" />
                  <span>Settings</span>
                </DropdownMenuItem>

                {currentBusiness ? (
                  <DropdownMenuItem
                    onClick={() => router.push("/business/home")}
                    className="hover:bg-blue-50"
                  >
                    <UserPlus className="mr-2 h-4 w-4 text-blue-600" />
                    <span className="text-blue-600 font-medium">Switch to {currentBusiness.businessName}</span>
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    onClick={() => router.push("/business")}
                    className="hover:bg-blue-50"
                  >
                    <UserPlus className="mr-2 h-4 w-4 text-blue-600" />
                    <span className="text-blue-600 font-medium">Business Accounts</span>
                  </DropdownMenuItem>
                )}

                <DropdownMenuSeparator />

                <DropdownMenuItem onClick={handleLogout}>
                  <LogOut className="mr-2 h-4 w-4" />
                  <span>Log out</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          <Dialog open={openLogoutDialog} onOpenChange={setOpenLogoutDialog}>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle className="mb-[5px]">Logging you out</DialogTitle>
                <Player
                  keepLastFrame
                  autoplay
                  loop={true}
                  src={loadingJson}
                  style={{ height: "200px", width: "200px" }}
                ></Player>
              </DialogHeader>
            </DialogContent>
          </Dialog>
        </div>
      </header>

      <div className="flex min-h-0 w-full flex-1 flex-col max-w-5xl mx-auto w-full px-4 sm:px-6 py-4 gap-4 overflow-y-auto">
        <div className="shrink-0"><AccountSecurityNotice /></div>

        {/* Hero Carousel */}
        <section aria-label="Account overview carousel" className="w-full rounded-2xl bg-white/5 border border-white/10 p-5 sm:p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <div role="tablist" aria-label="Portfolio views" className="inline-flex items-center gap-1 p-1 rounded-full bg-[#0D1718]/60 border border-white/10">
              {SLIDES.map((s, i) => (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  aria-selected={activeSlide === i}
                  onClick={() => goTo(i)}
                  className={`px-4 py-1.5 rounded-full text-xs font-medium transition-colors ${activeSlide === i ? "bg-[#0795B0] text-white" : "text-white/60 hover:text-white"}`}
                >
                  {s}
                </button>
              ))}
            </div>
            <button type="button" aria-label="Scan QR code" onClick={() => setShowScanner(true)} className="inline-flex items-center justify-center gap-1.5 w-auto px-3 h-8 rounded-full bg-white/5 border border-white/10 text-white/60 hover:text-white transition-colors text-xs font-medium">
              <ScanLine className="h-4 w-4" />
              Scan
            </button>
          </div>

          <div className="py-2">
            {activeSlide === 0 && (
              <div className="flex flex-col items-center text-center gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-white/50">Wallet balance</span>
                  <button type="button" onClick={() => setBalanceHidden((v) => !v)} aria-label={balanceHidden ? "Show balance" : "Hide balance"} className="inline-flex items-center justify-center w-6 h-6 rounded-full text-white/50 hover:text-white transition-colors">
                    {balanceHidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {walletPending ? (
                  <p className="text-3xl font-semibold text-white/40">—</p>
                ) : loading && !getCurrentBalance() ? (
                  <BalanceSkeleton />
                ) : error && !getCurrentBalance() ? (
                  <BalanceErrorState error={error} onRetry={handleRefresh} />
                ) : getCurrentBalance() ? (
                  <>
                    <div className="flex items-baseline gap-2">
                      <span className="text-4xl sm:text-5xl font-semibold tracking-tight tabular-nums">
                        {balanceHidden ? "••••••" : getKESEquivalent().toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                      <span className="text-lg font-medium text-white/60">KES</span>
                    </div>
                    <span className="text-xs text-white/45 tabular-nums">
                      {balanceHidden ? "••••" : `$${getTotalUSDValue().toFixed(2)}`} USD · 1 USD ≈ {usdToKesRate.toFixed(2)} KES
                    </span>
                  </>
                ) : (
                  <BalanceEmptyState />
                )}
              </div>
            )}

            {activeSlide === 1 && (
              <div className="flex flex-col items-center text-center gap-2">
                <span className="text-xs text-white/50">Earn vault</span>
                <p className="text-2xl font-semibold tracking-tight">Earn</p>
                <p className="text-xs text-white/45">
                  {earnPositions && earnPositions.length > 0
                    ? `${earnPositions.length} position${earnPositions.length === 1 ? "" : "s"} · $${earnPositions.reduce((s, p) => s + (p.valueUsd || 0), 0).toFixed(2)} supplied`
                    : "Supply stablecoins to audited lending protocols. Variable APY."}
                </p>
                <button type="button" onClick={handleEarn} className="mt-2 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#0795B0] text-white text-sm font-medium hover:bg-[#06849C] transition-colors">
                  <PiggyBank className="h-4 w-4" />
                  Open Earn
                </button>
              </div>
            )}

            {activeSlide === 2 && (
              <div className="flex flex-col items-center text-center gap-2">
                <span className="text-xs text-white/50">Stocks portfolio</span>
                <p className="text-2xl font-semibold tracking-tight">Stocks</p>
                <p className="text-xs text-white/45">
                  {stockBalances
                    ? `Portfolio ${(stockBalances as StockBalances).totalValueUsd.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 })}`
                    : "Track and trade tokenized stocks. Solana mainnet."}
                </p>
                <button type="button" onClick={handleStocks} className="mt-2 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#0795B0] text-white text-sm font-medium hover:bg-[#06849C] transition-colors">
                  <TrendingUp className="h-4 w-4" />
                  Open Stocks
                </button>
              </div>
            )}
          </div>

          <div role="group" aria-label="Slide indicators" className="flex items-center justify-center gap-2">
            {SLIDES.map((_, i) => (
              <button
                key={i}
                type="button"
                aria-label={`Slide ${i + 1}`}
                aria-current={activeSlide === i}
                onClick={() => goTo(i)}
                className={`h-1.5 rounded-full transition-all ${activeSlide === i ? "w-6 bg-[#0795B0]" : "w-2 bg-white/20 hover:bg-white/40"}`}
              />
            ))}
          </div>
        </section>

        {/* Action bar — wallet only */}
        {activeSlide === 0 && (
        <section aria-label="Quick actions" className="grid grid-cols-4 gap-3">
          <button type="button" onClick={handleSend} disabled={walletPending} className="disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#0795B0] text-white font-medium text-sm transition-colors hover:bg-[#06849C]">
            <PaperPlaneTilt size={18} aria-hidden="true" />
            Send
          </button>
          <button type="button" onClick={handleReceive} disabled={walletPending} className="disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-white/5 text-white/85 font-medium text-sm border border-white/10 transition-colors hover:bg-white/10">
            <ArrowCircleDown size={18} aria-hidden="true" />
            Receive
          </button>
          <button type="button" onClick={handlePay} disabled={walletPending} className="disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-white/5 text-white/85 font-medium text-sm border border-white/10 transition-colors hover:bg-white/10">
            <CreditCard size={18} aria-hidden="true" />
            Pay
          </button>
          <button type="button" onClick={handleBuy} disabled={walletPending} className="disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-white/5 text-white/85 font-medium text-sm border border-white/10 transition-colors hover:bg-white/10">
            <Plus size={18} aria-hidden="true" />
            Buy
          </button>

        </section>
        )}

        {/* Earn slide content */}
        {activeSlide === 1 && (
          <section aria-labelledby="earn-heading" className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 id="earn-heading" className="text-sm font-medium text-white/65">Earn positions</h2>
              <Link href="/earn" className="inline-flex items-center gap-1 text-xs text-[#39BED3] hover:underline">
                Open Earn
                <ChevronRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            {!earnPositions || earnPositions.length === 0 ? (
              <p className="py-3 text-xs text-white/50">No Earn positions yet. Open Earn to deposit stablecoins.</p>
            ) : (
              <div className="flex flex-col gap-2">
                {earnPositions.map((p) => (
                  <div key={p.vaultId} className="p-4 rounded-2xl bg-white/5 border border-white/10 grid grid-cols-12 items-center gap-3 transition-colors hover:bg-white/10">
                    <div className="col-span-7 sm:col-span-6 flex flex-col min-w-0">
                      <span className="text-sm font-medium text-white truncate">{p.vaultName}</span>
                      <span className="text-xs text-white/45">{p.protocolName} · {p.chain}</span>
                    </div>
                    <div className="col-span-5 sm:col-span-6 flex flex-col items-end tabular-nums">
                      <span className="text-sm font-medium text-white">{p.assets} {p.asset}</span>
                      <span className="text-xs text-white/45">${(p.valueUsd || 0).toFixed(2)} · +${(p.accruedYieldUsd || 0).toFixed(2)} yield</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Stocks slide content */}
        {activeSlide === 2 && (
          <section aria-labelledby="stocks-heading" className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 id="stocks-heading" className="text-sm font-medium text-white/65">Stock holdings</h2>
              <Link href="/stocks" className="inline-flex items-center gap-1 text-xs text-[#39BED3] hover:underline">
                Open Stocks
                <ChevronRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            {stockBalancesFetching && !stockBalances ? (
              <p className="py-3 text-xs text-white/50">Loading stock holdings…</p>
            ) : !stockBalances || stockBalances.holdings.length === 0 ? (
              <p className="py-3 text-xs text-white/50">No tokenized-stock holdings yet. Open Stocks to trade.</p>
            ) : (
              <div className="flex flex-col gap-2">
                {stockBalances.holdings.map((h) => {
                  const up = (h.change24h ?? 0) >= 0;
                  const changeColor = up ? "text-emerald-400" : "text-rose-400";
                  const pts = sparklinePoints(h.sparkline ?? []);
                  return (
                  <div key={h.symbol} className="p-4 rounded-2xl bg-white/5 border border-white/10 grid grid-cols-12 items-center gap-3 transition-colors hover:bg-white/10">
                    <div className="col-span-5 sm:col-span-4 flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-white/10 border border-white/10 flex items-center justify-center shrink-0 overflow-hidden">
                        {h.image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={h.image} alt={h.symbol} className="w-6 h-6 rounded-full" />
                        ) : (
                          <span className="text-xs font-semibold text-[#39BED3]">{h.symbol.slice(0, 2)}</span>
                        )}
                      </div>
                      <div className="flex flex-col min-w-0">
                        <span className="text-sm font-medium text-white">{h.symbol}</span>
                        <span className="text-xs text-white/45 truncate">{h.name}</span>
                      </div>
                    </div>
                    <div className="col-span-3 flex items-center gap-2">
                      {pts ? (
                        <svg width="48" height="20" viewBox="0 0 48 20" fill="none" className="shrink-0">
                          <polyline points={pts} className={up ? "stroke-emerald-400" : "stroke-rose-400"} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      ) : null}
                      {h.change24h != null ? (
                        <span className={`text-xs font-medium tabular-nums ${changeColor}`}>
                          {up ? "+" : ""}{Number(h.change24h).toFixed(2)}%
                        </span>
                      ) : null}
                    </div>
                    <div className="hidden sm:flex sm:col-span-2 flex-col items-end tabular-nums">
                      <span className="text-sm text-white/80">
                        {h.priceUsd != null && h.priceUsd > 0 ? `$${Number(h.priceUsd).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}
                      </span>
                      <span className="text-xs text-white/45">Price</span>
                    </div>
                    <div className="col-span-4 sm:col-span-3 flex flex-col items-end tabular-nums shrink-0">
                      <span className="text-sm font-medium text-white">{h.balance} shares</span>
                      <span className="text-xs text-white/45">{h.valueUsd != null ? `$${h.valueUsd.toFixed(2)}` : "—"}</span>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Assets */}
        {activeSlide === 0 && (
        <section aria-labelledby="assets-heading" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 id="assets-heading" className="text-sm font-medium text-white/65">Assets</h2>
            <span className="text-xs text-white/45 tabular-nums">{assetCount} holdings</span>
          </div>
          {walletPending ? (
            <p className="py-3 text-xs text-white/50">Your assets will appear once your wallet is activated.</p>
          ) : loading && !getCurrentBalance() ? (
            <p className="py-3 text-xs text-white/50">Loading assets…</p>
          ) : error && !getCurrentBalance() ? (
            <p className="py-3 text-xs text-white/50">Assets unavailable. Refresh your balance to try again.</p>
          ) : assetCount === 0 ? (
            <p className="py-3 text-xs text-white/50">No assets yet. Receive crypto to get started.</p>
          ) : (
            <div className="flex flex-col gap-2 max-h-[240px] overflow-y-auto pr-1">
              {allAssetEntries.map(({ chain, token, amount, price, usdValue, change24h, sparkline, image }, idx) => {
                const up = change24h >= 0;
                const changeColor = up ? "text-emerald-400" : "text-rose-400";
                const pts = sparklinePoints(sparkline);
                const asset = allAssetEntries[idx];
                return (
                  <div
                    key={`${chain}-${token}`}
                    onClick={() => setSelectedAsset(asset)}
                    className="p-4 rounded-2xl bg-white/5 border border-white/10 grid grid-cols-12 items-center gap-3 transition-colors hover:bg-white/10 cursor-pointer"
                  >
                    <div className="col-span-5 sm:col-span-4 flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-white/10 border border-white/10 flex items-center justify-center shrink-0 overflow-hidden">
                        {image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={image} alt={token} className="w-6 h-6 rounded-full" />
                        ) : (
                          <span className="text-xs font-semibold text-[#39BED3]">{token.slice(0, 1)}</span>
                        )}
                      </div>
                      <div className="flex flex-col min-w-0">
                        <span className="text-sm font-medium text-white">{token}</span>
                        <span className="text-xs text-white/45">{networkName(chain)}</span>
                      </div>
                    </div>

                    <div className="col-span-3 flex items-center gap-2">
                      {pts ? (
                        <svg width="48" height="20" viewBox="0 0 48 20" fill="none" className="shrink-0">
                          <polyline points={pts} className={up ? "stroke-emerald-400" : "stroke-rose-400"} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      ) : null}
                      {marketData ? (
                        <span className={`text-xs font-medium tabular-nums ${changeColor}`}>
                          {up ? "+" : ""}
                          {change24h.toFixed(2)}%
                        </span>
                      ) : null}
                    </div>

                    <div className="hidden sm:flex sm:col-span-2 flex-col items-end tabular-nums">
                      <span className="text-sm text-white/80">
                        {price > 0 ? `$${price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })}` : "—"}
                      </span>
                      <span className="text-xs text-white/45">Price</span>
                    </div>

                    <div className="col-span-4 sm:col-span-3 flex flex-col items-end tabular-nums shrink-0">
                      <span className="text-sm font-medium text-white">{Number(amount).toLocaleString("en-US", { maximumFractionDigits: 8 })} {token}</span>
                      <span className="text-xs text-white/45">
                        {usdValue > 0 ? `$${usdValue.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : token}
                      </span>
                    </div>
                  </div>
                );
              })}

            </div>
          )}
        </section>
        )}

        {/* Recent transactions — wallet only */}
        {activeSlide === 0 && (
        <section aria-labelledby="tx-heading" className="flex flex-col gap-3 flex-1 min-h-0">
          <div className="flex items-center justify-between gap-2">
            <h2 id="tx-heading" className="text-sm font-medium text-white/65">Recent transactions</h2>
            <Link href="/transactions" className="inline-flex items-center gap-1 text-xs text-[#39BED3] hover:underline">
              View all
              <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto rounded-2xl bg-white/5 border border-white/10 p-2">
            {walletPending ? (
              <p className="py-4 text-sm text-white/45">No transactions yet.</p>
            ) : (
              <RecentTransactions />
            )}
          </div>
        </section>
        )}
      </div>

      {/* Token detail modal */}
      <Dialog open={!!selectedAsset} onOpenChange={(open) => { if (!open) { setSelectedAsset(null); modalOpenedRef.current = false; } }}>
        <DialogContent className="max-w-md !bg-gradient-to-br !from-[#102729] !to-[#0D1718] !text-white !border-white/10">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3">
              {selectedAsset?.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={selectedAsset.image} alt={selectedAsset?.token} className="w-8 h-8 rounded-full" />
              ) : null}
              <span>{selectedAsset?.token}</span>
              <span className="text-xs font-normal text-white/45">{selectedAsset?.chain ? networkName(selectedAsset.chain) : ""}</span>
            </DialogTitle>
          </DialogHeader>
          {selectedAsset && (() => {
            const up = (selectedAsset.change24h ?? 0) >= 0;
            const changeColor = up ? "text-emerald-400" : "text-rose-400";
            const pts = sparklinePoints(selectedAsset.sparkline ?? []);
            return (
              <div className="flex flex-col gap-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex flex-col">
                    <span className="text-2xl font-semibold tabular-nums">
                      {selectedAsset.price > 0 ? `$${Number(selectedAsset.price).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })}` : "—"}
                    </span>
                    <span className={`text-sm font-medium tabular-nums ${changeColor}`}>
                      {up ? "+" : ""}{Number(selectedAsset.change24h ?? 0).toFixed(2)}% (24h)
                    </span>
                  </div>
                  {pts ? (
                    <svg width="100%" height="40" viewBox="0 0 48 20" fill="none" className="shrink-0 max-w-[140px]" preserveAspectRatio="none">
                      <polyline points={pts} className={up ? "stroke-emerald-400" : "stroke-rose-400"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
                    </svg>
                  ) : null}
                </div>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div className="rounded-xl bg-white/5 border border-white/10 p-3">
                    <p className="text-white/45 text-xs">Balance</p>
                    <p className="font-medium tabular-nums">{Number(selectedAsset.amount ?? 0).toLocaleString("en-US", { maximumFractionDigits: 8 })} {selectedAsset.token}</p>
                  </div>
                  <div className="rounded-xl bg-white/5 border border-white/10 p-3">
                    <p className="text-white/45 text-xs">Value</p>
                    <p className="font-medium tabular-nums">{selectedAsset.usdValue > 0 ? `$${Number(selectedAsset.usdValue).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}</p>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <button type="button" onClick={() => { setSelectedAsset(null); handleBuy(); }} className="inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-[#0795B0] text-white text-sm font-medium hover:bg-[#06849C] transition-colors">Buy</button>
                  <button type="button" onClick={() => { const asset = selectedAsset; setSelectedAsset(null); handleSend(asset); }} className="inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-white/5 text-white/85 text-sm font-medium border border-white/10 hover:bg-white/10 transition-colors">Send</button>
                  <button type="button" onClick={() => { setSelectedAsset(null); handleReceive(); }} className="inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-white/5 text-white/85 text-sm font-medium border border-white/10 hover:bg-white/10 transition-colors">Receive</button>
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {showScanner && (
        <QRCodeScanner
          mode="send"
          onClose={() => setShowScanner(false)}
          onScanSuccess={(recipient: string) => {
            if (recipient) {
              router.replace(`/crypto?recipient=${encodeURIComponent(recipient)}`);
            }
            setShowScanner(false);
          }}
        />
      )}

      {/* All assets modal */}
      <Dialog open={showAllAssets} onOpenChange={(open) => { setShowAllAssets(open); if (!open) modalOpenedRef.current = false; }}>
        <DialogContent className="max-w-lg max-h-[80vh] overflow-y-auto !bg-gradient-to-br !from-[#102729] !to-[#0D1718] !text-white !border-white/10">
          <DialogHeader>
            <DialogTitle>Assets ({assetCount} holdings)</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            {assetEntries.map(({ chain, token, amount, price, usdValue, change24h, sparkline, image }) => {
              const up = change24h >= 0;
              const changeColor = up ? "text-emerald-400" : "text-rose-400";
              const pts = sparklinePoints(sparkline);
              const asset = { chain, token, amount, price, usdValue, change24h, sparkline, image };
              return (
                <div key={`${chain}-${token}`} onClick={() => { setShowAllAssets(false); setSelectedAsset(asset); }} className="p-4 rounded-2xl bg-white/5 border border-white/10 grid grid-cols-12 items-center gap-3 transition-colors hover:bg-white/10 cursor-pointer">
                  <div className="col-span-5 sm:col-span-4 flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-white/10 border border-white/10 flex items-center justify-center shrink-0 overflow-hidden">
                      {image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={image} alt={token} className="w-6 h-6 rounded-full" />
                      ) : (
                        <span className="text-xs font-semibold text-[#39BED3]">{token.slice(0, 1)}</span>
                      )}
                    </div>
                    <div className="flex flex-col min-w-0">
                      <span className="text-sm font-medium text-white">{token}</span>
                      <span className="text-xs text-white/45">{networkName(chain)}</span>
                    </div>
                  </div>
                  <div className="col-span-3 flex items-center gap-2">
                    {pts ? (
                      <svg width="48" height="20" viewBox="0 0 48 20" fill="none" className="shrink-0">
                        <polyline points={pts} className={up ? "stroke-emerald-400" : "stroke-rose-400"} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    ) : null}
                    {marketData ? (
                      <span className={`text-xs font-medium tabular-nums ${changeColor}`}>
                        {up ? "+" : ""}{change24h.toFixed(2)}%
                      </span>
                    ) : null}
                  </div>
                  <div className="hidden sm:flex sm:col-span-2 flex-col items-end tabular-nums">
                    <span className="text-sm text-white/80">{price > 0 ? `$${price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })}` : "—"}</span>
                    <span className="text-xs text-white/45">Price</span>
                  </div>
                  <div className="col-span-4 sm:col-span-3 flex flex-col items-end tabular-nums shrink-0">
                    <span className="text-sm font-medium text-white">{Number(amount).toLocaleString("en-US", { maximumFractionDigits: 8 })} {token}</span>
                    <span className="text-xs text-white/45">{usdValue > 0 ? `$${usdValue.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : token}</span>
                  </div>
                </div>
              );
            })}
            {marketData && Object.keys(marketData).filter((sym) => !assetEntries.some((a) => a.token === sym)).length > 0 && (
              <div className="mt-2 pt-3 border-t border-white/10">
                <p className="text-xs text-white/45 mb-2">Supported tokens</p>
                <div className="flex flex-col gap-2">
                  {Object.entries(marketData)
                    .filter(([sym]) => !assetEntries.some((a) => a.token === sym))
                    .map(([sym, m]) => {
                      const up = (m.change24h ?? 0) >= 0;
                      const changeColor = up ? "text-emerald-400" : "text-rose-400";
                      const pts = sparklinePoints(m.sparkline ?? []);
                      const asset = { chain: "market", token: sym, amount: 0, price: m.price, usdValue: 0, change24h: m.change24h, sparkline: m.sparkline, image: m.image };
                      return (
                        <div key={sym} onClick={() => { setShowAllAssets(false); setSelectedAsset(asset); }} className="p-4 rounded-2xl bg-white/5 border border-white/10 grid grid-cols-12 items-center gap-3 transition-colors hover:bg-white/10 cursor-pointer">
                          <div className="col-span-5 sm:col-span-4 flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-full bg-white/10 border border-white/10 flex items-center justify-center shrink-0 overflow-hidden">
                              {m.image ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={m.image} alt={sym} className="w-6 h-6 rounded-full" />
                              ) : (
                                <span className="text-xs font-semibold text-[#39BED3]">{sym.slice(0, 1)}</span>
                              )}
                            </div>
                            <div className="flex flex-col min-w-0">
                              <span className="text-sm font-medium text-white">{sym}</span>
                              <span className="text-xs text-white/45">Supported</span>
                            </div>
                          </div>
                          <div className="col-span-3 flex items-center gap-2">
                            {pts ? (
                              <svg width="48" height="20" viewBox="0 0 48 20" fill="none" className="shrink-0">
                                <polyline points={pts} className={up ? "stroke-emerald-400" : "stroke-rose-400"} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            ) : null}
                            <span className={`text-xs font-medium tabular-nums ${changeColor}`}>
                              {up ? "+" : ""}{Number(m.change24h ?? 0).toFixed(2)}%
                            </span>
                          </div>
                          <div className="hidden sm:flex sm:col-span-2 flex-col items-end tabular-nums">
                            <span className="text-sm text-white/80">{m.price > 0 ? `$${Number(m.price).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })}` : "—"}</span>
                            <span className="text-xs text-white/45">Price</span>
                          </div>
                          <div className="col-span-4 sm:col-span-3 flex flex-col items-end tabular-nums shrink-0">
                            <span className="text-sm font-medium text-white">0 {sym}</span>
                            <span className="text-xs text-white/45">—</span>
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

    </main>
  );
};

export default Home;
