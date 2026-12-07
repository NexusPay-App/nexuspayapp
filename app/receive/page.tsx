"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Copy } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useAuth } from "@/context/AuthContext";
import { useWallet } from "@/context/WalletContext";
import { useChain } from "@/context/ChainContext";
import AuthGuard from "@/components/auth/AuthGuard";
import AppHeader from "@/components/layout/AppHeader";
import { botAPI } from "@/lib/botchain";
import { chainsAPI } from "@/lib/chains";
import toast from "react-hot-toast";

const networks = [
  {
    id: "botchain",
    name: "BOT Chain",
    assets: "USDT or native BOT",
    explorer: "https://scan.botchain.ai",
  },
  {
    id: "base",
    name: "Base",
    assets: "assets on Base",
    explorer: "https://basescan.org",
  },
  {
    id: "arbitrum",
    name: "Arbitrum",
    assets: "assets on Arbitrum",
    explorer: "https://arbiscan.io",
  },
  {
    id: "ethereum",
    name: "Ethereum",
    assets: "assets on Ethereum",
    explorer: "https://etherscan.io",
  },
  {
    id: "arc",
    name: "Arc",
    assets: "assets on Arc",
    explorer: "https://explorer.arc.io",
  },
  {
    id: "stellar",
    name: "Stellar",
    assets: "XLM and Stellar assets",
    explorer: "https://stellar.expert/explorer/public",
  },
  {
    id: "solana",
    name: "Solana",
    assets: "SOL and Solana assets",
    explorer: "https://explorer.solana.com",
  },
];

type AddressSlot = { address: string } | { error: string };

/** Pinned receiving addresses are cached per account so repeat views paint at once. */
const slotKey = (id: string, network: "mainnet" | "testnet") =>
  id === "botchain" ? "botchain" : `${id}:${network}`;

function cacheName(owner: string) {
  return `nexuspay_receive_addresses_${owner}`;
}

function readCachedSlots(owner: string): Record<string, AddressSlot> {
  try {
    const raw = sessionStorage.getItem(cacheName(owner));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const slots: Record<string, AddressSlot> = {};
    for (const [key, value] of Object.entries(parsed)) {
      const address = (value as { address?: unknown } | null)?.address;
      if (typeof address === "string" && address) slots[key] = { address };
    }
    return slots;
  } catch {
    return {};
  }
}

function writeCachedSlot(owner: string, key: string, address: string) {
  try {
    const slots = readCachedSlots(owner);
    slots[key] = { address };
    sessionStorage.setItem(cacheName(owner), JSON.stringify(slots));
  } catch {
    /* Storage unavailable; the in-memory slot still renders. */
  }
}

/** BOT Chain address, verified against the chain's own capability list. */
async function loadBotAddress(signal: AbortSignal): Promise<string> {
  // The capability list is static config, so it runs alongside the account read.
  const [available, result] = await Promise.all([
    botAPI.networks(),
    botAPI.account("botchain", signal),
  ]);
  if (!available.some((network) => network.id === "botchain" && network.enabled)) {
    throw new Error("BOT Chain receiving is currently unavailable.");
  }
  if (
    result.network !== "botchain" ||
    !/^0x[\da-f]{40}$/i.test(result.address)
  ) {
    throw new Error("The BOT Chain address could not be verified.");
  }
  return result.address;
}

async function loadChainAddress(
  chainId: "stellar" | "solana",
  network: "mainnet" | "testnet",
  signal: AbortSignal,
): Promise<string> {
  const result = await chainsAPI.account(chainId, network, signal);
  return result.addressFriendly || result.address;
}

export default function Receive() {
  const { user, isAuthenticated } = useAuth();
  const { wallet } = useWallet();
  const { chain, setChain } = useChain();
  const [chainNetwork, setChainNetwork] = useState<"mainnet" | "testnet">("mainnet");
  const selected =
    networks.find((network) => network.id === chain) || networks[0];
  const owner = user?.id || user?.email || user?.phoneNumber || "";
  const [slots, setSlots] = useState<Record<string, AddressSlot>>({});
  const [attempt, setAttempt] = useState(0);
  const isBot = selected.id === "botchain";
  const isMulti = selected.id === "stellar" || selected.id === "solana";
  const needsFetch = isBot || isMulti;
  const currentKey = slotKey(selected.id, chainNetwork);

  useEffect(() => {
    if (!isAuthenticated || !owner) return;
    const abort = new AbortController();
    const cached = readCachedSlots(owner);
    setSlots(cached);

    // Every chain the page can show loads in one parallel batch on arrival, so
    // switching networks never waits on a fresh authenticated round trip.
    const targets: { key: string; load: () => Promise<string> }[] = [
      { key: "botchain", load: () => loadBotAddress(abort.signal) },
      {
        key: "stellar:mainnet",
        load: () => loadChainAddress("stellar", "mainnet", abort.signal),
      },
      {
        key: "solana:mainnet",
        load: () => loadChainAddress("solana", "mainnet", abort.signal),
      },
    ];
    if (isMulti && chainNetwork === "testnet") {
      targets.push({
        key: `${selected.id}:testnet`,
        load: () =>
          loadChainAddress(
            selected.id as "stellar" | "solana",
            "testnet",
            abort.signal,
          ),
      });
    }

    for (const { key, load } of targets) {
      if (cached[key]) continue;
      void load()
        .then((address) => {
          if (abort.signal.aborted) return;
          writeCachedSlot(owner, key, address);
          setSlots((previous) => ({ ...previous, [key]: { address } }));
        })
        .catch(() => {
          if (abort.signal.aborted) return;
          const name =
            networks.find((network) => network.id === key.split(":")[0])?.name ||
            "receiving";
          setSlots((previous) => ({
            ...previous,
            [key]: {
              error: `We couldn't load your ${name} address. Retry before sending funds.`,
            },
          }));
        });
    }
    return () => abort.abort();
  }, [isAuthenticated, owner, selected.id, chainNetwork, isMulti, attempt]);

  const current = slots[currentKey];
  const nonEvmAddress = current && "address" in current ? current.address : "";
  const failure = current && "error" in current ? current.error : "";
  const address = needsFetch
    ? nonEvmAddress
    : wallet?.walletAddress || wallet?.address || user?.walletAddress || "";

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Copied to clipboard");
    } catch {
      toast.error("Couldn't copy. Select and copy the address below.");
    }
  }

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
            <ArrowLeft size={16} />
            Wallet
          </Link>
          <div className="mb-5">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Receive crypto</h1>
          </div>
          <label
            htmlFor="receive-network"
            className="mb-2 block text-sm text-gray-300"
          >
            Receiving network
          </label>
          <select
            id="receive-network"
            value={selected.id}
            onChange={(event) => setChain(event.target.value)}
            className="mb-5 w-full rounded-xl border border-white/20 bg-transparent [color-scheme:dark] [&>option]:bg-[#0D1718] px-3.5 py-3 text-sm text-white outline-none focus:border-[#39BED3] focus:ring-2 focus:ring-[#0795B0]/20"
          >
            {networks.map((network) => (
              <option key={network.id} value={network.id}>
                {network.name}
              </option>
            ))}
          </select>
          {isMulti && (
            <div className="mb-5 flex flex-wrap items-center gap-2">
              <span className="text-sm text-gray-300">Network:</span>
              {(["mainnet", "testnet"] as const).map((net) => (
                <button
                  key={net}
                  type="button"
                  onClick={() => setChainNetwork(net)}
                  className={`rounded-lg border px-3 py-1.5 text-sm transition ${
                    chainNetwork === net
                      ? "border-[#39BED3] bg-[#0795B0]/20 text-white"
                      : "border-white/20 text-white/60 hover:text-white"
                  }`}
                >
                  {net === "mainnet" ? "Mainnet" : "Testnet (faucet)"}
                </button>
              ))}
            </div>
          )}
          {isMulti && chainNetwork === "testnet" && (
            <div className="mb-5 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-left text-xs text-amber-100">
              <p className="font-medium">Testnet mode — use faucet funds only.</p>
              <p className="mt-1">
                Stellar testnet faucet:{" "}
                <a
                  href="https://friendbot.stellar.org"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                >
                  friendbot.stellar.org
                </a>{" "}
                (or{" "}
                <a
                  href="https://lab.stellar.org/account/fund"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                >
                  Stellar Lab
                </a>
                ). Solana testnet faucet:{" "}
                <a
                  href="https://faucet.solana.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                >
                  faucet.solana.com
                </a>
                .
              </p>
            </div>
          )}
          <div className="w-full text-center">
            <h2 className="mb-2 text-lg font-medium">
              Your {selected.name} address
            </h2>
            <p className="mb-5 text-sm text-gray-400">
              Send only {selected.assets} using the {selected.name} network.
            </p>
            {address ? (
              <div className="flex flex-col items-center gap-4">
                <div className="w-fit rounded-xl bg-white p-4">
                  <QRCodeSVG
                    value={address}
                    className="size-44 sm:size-50 lg:size-60 2xl:size-72"
                    size={200}
                    level="H"
                    title={`${selected.name} receiving address: ${address}`}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => copy(address)}
                  aria-label={`Copy ${selected.name} address`}
                  className="flex w-full items-center justify-center gap-3 rounded-xl border border-white/20 p-3 transition hover:border-[#39BED3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#39BED3]"
                >
                  <span
                    className="min-w-0 break-all font-mono text-xs leading-6 sm:text-sm"
                    data-testid="receive-address"
                  >
                    {address}
                  </span>
                  <Copy size={18} className="shrink-0 text-[#52D4E7]" aria-hidden="true" />
                </button>
                <a
                  href={
                    selected.id === "stellar"
                      ? `${
                          chainNetwork === "testnet"
                            ? "https://stellar.expert/explorer/testnet"
                            : "https://stellar.expert/explorer/public"
                        }/account/${address}`
                      : `${
                          chainNetwork === "testnet"
                            ? "https://explorer.solana.com?cluster=testnet"
                            : "https://explorer.solana.com"
                        }/address/${address}`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm text-[#52D4E7] hover:underline"
                >
                  View on explorer
                </a>
              </div>
            ) : failure && needsFetch ? (
              <div role="alert" className="py-6">
                <p className="text-sm text-amber-200">{failure}</p>
                <button
                  type="button"
                  onClick={() => setAttempt((value) => value + 1)}
                  className="mt-4 rounded-lg border border-[#0795B0] px-5 py-2 text-[#52D4E7]"
                >
                  Retry
                </button>
              </div>
            ) : (
              <p role="status" className="py-12 text-sm text-gray-400">
                Loading your {selected.name} address…
              </p>
            )}
            {isBot && (
              <p className="mt-4 text-xs leading-5 text-gray-400">
                Use this same address for USDT and BOT. Keep some BOT here to
                pay network fees — it is the same address you use on Ethereum,
                Base and Arbitrum.
              </p>
            )}
          </div>
          {(user?.phoneNumber || user?.email) && (
            <div className="mt-5 grid gap-3 border-t border-white/10 pt-5 text-sm sm:grid-cols-2">
              <p className="text-gray-400 sm:col-span-2">
                Other NexusPay users can also send to you using:
              </p>
              {[user?.phoneNumber, user?.email].filter(Boolean).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => copy(value!)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-white/10 p-3 text-left"
                >
                  <span className="break-all">{value}</span>
                  <Copy size={18} className="shrink-0" />
                </button>
              ))}
            </div>
          )}
        </div>
      </main>
    </AuthGuard>
  );
}
