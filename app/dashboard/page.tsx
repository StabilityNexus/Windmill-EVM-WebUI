'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useWallet } from '@/context/WalletContext';
import { useContract } from '@/hooks/useContract';
import { useKeeperApiAvailable } from '@/hooks/useKeeperApiAvailable';
import { SUPPORTED_TOKENS, getTokenAddress, getExplorerTxUrl } from '@/lib/contractConfig';
import {
  currentPriceRay,
  formatPrice,
  getOrderPriceOrientation,
  getPriceEncodingV2StartOrderId,
  getPriceUnit,
  isPriceEncodingSafe,
  isSlopeWithinContractLimit,
  MAX_SLOPE_RAY,
  normalizeOptionalPrice,
  priceFromRay,
  priceToRay,
} from '@/lib/price';
import WalletModal from '@/components/wallet/WalletModal';
import { formatUnits } from 'ethers';
import { Zap, X, ExternalLink, RefreshCw, Layers, CheckCircle2 } from 'lucide-react';

interface Order {
  id: number;
  type: 'Buy' | 'Sell';
  tokenIn: string;
  tokenOut: string;
  tokenInSymbol: string;
  tokenOutSymbol: string;
  amount: number;
  remaining: string;
  isPartiallyFilled: boolean;
  startPrice: number;
  currentPrice: number;
  slope: number;
  minPrice: number;
  maxPrice: number;
  startPriceRaw: bigint;
  currentPriceRaw: bigint;
  slopeRaw: bigint;
  minPriceRaw: bigint;
  maxPriceRaw: bigint;
  baseDecimals: number;
  quoteDecimals: number;
  priceEncodingSafe: boolean;
  tokenMetadataKnown: boolean;
  expiry: number;
  createdAt: number;
  active: boolean;
  maker: string;
  onChain: boolean;
  deploymentId: string | null;
}

interface SettledMatch {
  id: number;
  buyOrderId: number;
  sellOrderId: number;
  pair: string;
  amount: string;
  price: string;
  age: string;
  txHash: string;
  keeper: string;
}

function formatUnitsExact(raw: bigint, decimals: number): string {
  const base = BigInt(10) ** BigInt(decimals);
  const whole = raw / base;
  const frac = (raw % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}


const MAX_UINT256 = BigInt(2) ** BigInt(256) - BigInt(1);

function parseUnitsExact(value: string, decimals: number): bigint | null {
  const match = /^(\d*)\.?(\d*)$/.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const frac = match[2].replace(/0+$/, '');
  if (frac.length > decimals) return null;
  const raw = BigInt((match[1] || '0') + frac.padEnd(decimals, '0'));
  return raw > MAX_UINT256 ? null : raw;
}



function setSlopeDirection(value: string, negative: boolean): string {
  const magnitude = value.trim().replace(/^[+-]/, '');
  if (!magnitude) return value;
  return negative ? `-${magnitude}` : magnitude;
}

function shortenAddress(address: string): string {
  if (!address) return 'Unknown';
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function formatOrderPrice(order: Order, value: number): string {
  return `${formatPrice(value)} ${getPriceUnit(
    order.type === 'Buy',
    order.tokenInSymbol,
    order.tokenOutSymbol
  )}`;
}

type MatchRecovery = { status: 'retryable' } | { status: 'unknown'; txHash: string | null };

const matchLabels = {
  failed: 'Match attempt failed',
  unknown: 'Transaction outcome unknown',
  automatic: 'Auto-executing match strictly on-chain',
  retry: 'Retry Match',
  retryFor: (buy: number, sell: number) => `Retry match for Buy #${buy} and Sell #${sell}`,
  checkTransaction: 'Check transaction status before retrying',
  checkWallet: 'Check your wallet activity to verify whether the transaction was sent.',
  showAll: 'Show all matches',
  showLess: 'Show fewer matches',
};

export default function DashboardPage() {
  const { chainId } = useWallet();
  const contract = useContract();
  const { contractAddress } = contract;
  const deploymentId = useMemo(
    () => (chainId && contractAddress ? `${chainId}:${contractAddress.toLowerCase()}` : null),
    [chainId, contractAddress]
  );

  return (
    <DashboardPageContent
      key={deploymentId ?? 'none'}
      deploymentId={deploymentId}
      contract={contract}
    />
  );
}

function DashboardPageContent({
  deploymentId,
  contract,
}: {
  deploymentId: string | null;
  contract: ReturnType<typeof useContract>;
}) {
  const { isConnected, setWalletModalOpen, fullAddress, chainId, network } = useWallet();
  const { contractAddress, rpcUrl, captureSession, writeContract, waitForReceipt, readContract, readERC20, approveERC20, fetchEvents, isReady } = contract;
  const keeperApiAvailable = useKeeperApiAvailable();

  // ── Form State ────────────────────────────────────────────────────
  const [orderType, setOrderType] = useState<'Buy' | 'Sell'>('Buy');
  const [tokenIn, setTokenIn] = useState('WETH');
  const [tokenOut, setTokenOut] = useState('USDC');
  const [amount, setAmount] = useState<string>('1');
  const [startPrice, setStartPrice] = useState('3000');
  const [slope, setSlope] = useState('0.2');
  const [minPrice, setMinPrice] = useState('0');
  const [maxPrice, setMaxPrice] = useState('0');
  const [expiry, setExpiry] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [txStatus, setTxStatus] = useState<string | null>(null);

  // ── Token Balance State ───────────────────────────────────────────
  const [balance, setBalance] = useState<{ key: string; raw: bigint | null } | null>(null);
  const [isFetchingBalance, setIsFetchingBalance] = useState<boolean>(false);
  const balanceRequestRef = useRef(0);

  const tokenInDecimals = SUPPORTED_TOKENS.find((t) => t.symbol === tokenIn)?.decimals ?? 18;
  const tokenInAddress = chainId ? getTokenAddress(tokenIn, chainId) : null;
  const balanceKey =
    isConnected && fullAddress && chainId && tokenInAddress
      ? `${fullAddress.toLowerCase()}:${chainId}:${tokenInAddress.toLowerCase()}`
      : null;
  const isBalanceCurrent = balanceKey !== null && balance?.key === balanceKey;
  const tokenInBalance = isBalanceCurrent ? balance.raw : null;
  const isBalanceUnavailable = isBalanceCurrent && balance.raw === null;
  const amountRaw = parseUnitsExact(amount, tokenInDecimals);
  const isInsufficientBalance =
    isConnected && tokenInBalance !== null && amountRaw !== null && amountRaw > tokenInBalance;
  const isInvalidAmount = amount.trim() !== '' && amountRaw === null;
  const isAmountMissing = amountRaw === null || amountRaw === BigInt(0);

  // ── Tab State: 'my-orders' | 'all-orders' | 'matches' ─────────────
  const [activeTab, setActiveTab] = useState<'my-orders' | 'all-orders' | 'matches'>('my-orders');

  // ── Orders State ──────────────────────────────────────────────────
  const [orders, setOrders] = useState<Order[]>([]);
  const [settledHistory, setSettledHistory] = useState<SettledMatch[]>([]);
  const [isLoadingOnChain, setIsLoadingOnChain] = useState<boolean>(false);

  // ── Stats ─────────────────────────────────────────────────────────
  const [totalOrders, setTotalOrders] = useState<number | null>(null);
  const [isPaused, setIsPaused] = useState(false);

  // ── Auto-Match Engine State ────────────────────────────────────────
  // Auto-match is permanently and strictly active
  const [matchingPairKeys, setMatchingPairKeys] = useState<Set<string>>(new Set());
  const [showAllMatches, setShowAllMatches] = useState(false);
  // Missing orders in a partial RPC snapshot must never authorize another send.
  const recoveryRef = useRef(new Map<string, MatchRecovery>());
  const [recoveries, setRecoveries] = useState(recoveryRef.current);
  const updateRecovery = useCallback((key: string, recovery: MatchRecovery | null) => {
    const next = new Map(recoveryRef.current);
    if (recovery) next.set(key, recovery);
    else next.delete(key);
    recoveryRef.current = next;
    setRecoveries(next);
  }, []);
  const inFlightMatchesRef = useRef<Set<string>>(new Set());
  const ordersRef = useRef<Order[]>(orders);
  const deploymentIdRef = useRef<string | null>(deploymentId);
  const [cancellingOrderIds, setCancellingOrderIds] = useState<Set<number>>(new Set());
  const cancellingOrderIdsRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);

  useEffect(() => {
    deploymentIdRef.current = deploymentId;
  }, [deploymentId]);

  // ── Available tokens for current chain ────────────────────────────
  const availableTokens = useMemo(() => {
    if (!chainId) return SUPPORTED_TOKENS;
    return SUPPORTED_TOKENS.filter((t) => t.addresses[chainId]);
  }, [chainId]);
  const formPriceUnit = getPriceUnit(orderType === 'Buy', tokenIn, tokenOut);
  const formTokenInMeta = SUPPORTED_TOKENS.find((token) => token.symbol === tokenIn);
  const formTokenOutMeta = SUPPORTED_TOKENS.find((token) => token.symbol === tokenOut);
  const formPriceOrientation =
    formTokenInMeta && formTokenOutMeta
      ? getOrderPriceOrientation(
          orderType === 'Buy',
          formTokenInMeta.decimals,
          formTokenOutMeta.decimals
        )
      : null;
  const formMaxSlope = formPriceOrientation
    ? priceFromRay(
        MAX_SLOPE_RAY,
        formPriceOrientation.baseDecimals,
        formPriceOrientation.quoteDecimals
      )
    : undefined;

  // ── Filtered Orders ───────────────────────────────────────────────
  const myActiveOrders = useMemo(() => {
    if (!fullAddress) return [];
    return orders.filter(
      (o) => o.active && o.maker && o.maker.toLowerCase() === fullAddress.toLowerCase()
    );
  }, [orders, fullAddress]);
  // Handle Token In change with identical token pair collision prevention
  const handleTokenInChange = (newSymbol: string) => {
    setTokenIn(newSymbol);
    if (newSymbol === tokenOut) {
      const alternative = availableTokens.find((t) => t.symbol !== newSymbol);
      if (alternative) {
        setTokenOut(alternative.symbol);
      }
    }
  };

  // Handle Token Out change with identical token pair collision prevention
  const handleTokenOutChange = (newSymbol: string) => {
    setTokenOut(newSymbol);
    if (newSymbol === tokenIn) {
      const alternative = availableTokens.find((t) => t.symbol !== newSymbol);
      if (alternative) {
        setTokenIn(alternative.symbol);
      }
    }
  };

  // Fetch live ERC-20 balance of tokenIn for connected wallet
  const fetchTokenInBalance = useCallback(async () => {
    const requestId = ++balanceRequestRef.current;
    if (!balanceKey || !fullAddress || !tokenInAddress) {
      setBalance(null);
      setIsFetchingBalance(false);
      return;
    }

    setIsFetchingBalance(true);
    let raw: bigint | null = null;
    try {
      const balRes = await readERC20(tokenInAddress, 'balanceOf', [fullAddress]);
      if (!balRes.error && balRes.data !== null && balRes.data !== undefined) {
        raw = BigInt(balRes.data.toString());
      }
    } catch {
      raw = null;
    }
    if (requestId !== balanceRequestRef.current) return;
    setBalance({ key: balanceKey, raw });
    setIsFetchingBalance(false);
  }, [balanceKey, fullAddress, tokenInAddress, readERC20]);

  const fetchTokenInBalanceRef = useRef(fetchTokenInBalance);

  useEffect(() => {
    fetchTokenInBalanceRef.current = fetchTokenInBalance;
    fetchTokenInBalance();
  }, [fetchTokenInBalance]);

  // ── Fetch on-chain data ───────────────────────────────────────────

  // ── Persistent refs to prevent state overwrites on polling ──────

  const allActiveOrders = useMemo(() => {
    return orders.filter((o) => o.active && o.deploymentId === deploymentId);
  }, [orders, deploymentId]);

  // Detect Matchable Crossover Pairs on-chain
  const matchablePairs = useMemo(() => {
    const pairs: Array<{ buy: Order; sell: Order }> = [];
    const now = Math.floor(Date.now() / 1000);
    const live = allActiveOrders.filter((o) => !o.expiry || o.expiry >= now);
    const activeBuys = live.filter((o) => o.type === 'Buy');
    const activeSells = live.filter((o) => o.type === 'Sell');

    for (const buy of activeBuys) {
      for (const sell of activeSells) {
        // Matching token pair
        if (
          buy.tokenIn.toLowerCase() === sell.tokenOut.toLowerCase() &&
          buy.tokenOut.toLowerCase() === sell.tokenIn.toLowerCase()
        ) {
          // Cannot match self
          if (
            buy.priceEncodingSafe &&
            sell.priceEncodingSafe &&
            buy.currentPriceRaw > BigInt(0) &&
            sell.currentPriceRaw > BigInt(0) &&
            buy.maker.toLowerCase() !== sell.maker.toLowerCase()
          ) {
            if (buy.currentPriceRaw >= sell.currentPriceRaw) {
              pairs.push({ buy, sell });
            }
          }
        }
      }
    }
    return pairs;
  }, [allActiveOrders]);

  
  // ── Fetch on-chain data ───────────────────────────────────────────
  const fetchOnChainData = useCallback(async () => {
    if (!isReady || !chainId || !deploymentId) return;
    const fetchDeploymentId = deploymentId;
    setIsLoadingOnChain(true);

    try {
      const priceEncodingStartOrderId =
        chainId && contractAddress
          ? getPriceEncodingV2StartOrderId(chainId, contractAddress)
          : null;
      const [totalResult, pausedResult, matchedLogs, cancelledLogs, filledLogs] = await Promise.all([
        readContract('totalOrders'),
        readContract('paused'),
        fetchEvents('OrderMatched'),
        fetchEvents('OrderCancelled'),
        fetchEvents('OrderFilled'),
      ]);
      if (deploymentIdRef.current !== fetchDeploymentId) return;

      const totalCount = totalResult.data !== null ? Number(totalResult.data) : 0;
      if (totalResult.data !== null) setTotalOrders(totalCount);
      if (pausedResult.data !== null) setIsPaused(Boolean(pausedResult.data));

      // Track inactive order IDs from terminal events only. OrderMatched can
      // leave a partially filled side active, so the on-chain flag and
      // remainingIn below remain the source of truth for active orders.
      const inactiveIds = new Set<number>();

      if (cancelledLogs.data && Array.isArray(cancelledLogs.data)) {
        cancelledLogs.data.forEach((log: unknown) => {
          const l = log as { args?: Record<string, unknown> | unknown[] };
          const args = l.args || {};
          const orderId = Number((args as Record<string, unknown>).orderId ?? (args as unknown[])[0] ?? 0);
          if (orderId) inactiveIds.add(orderId);
        });
      }

      if (filledLogs.data && Array.isArray(filledLogs.data)) {
        filledLogs.data.forEach((log: unknown) => {
          const l = log as { args?: Record<string, unknown> | unknown[] };
          const args = l.args || {};
          const orderId = Number((args as Record<string, unknown>).orderId ?? (args as unknown[])[0] ?? 0);
          if (orderId) inactiveIds.add(orderId);
        });
      }

      // Fetch on-chain orders 1..totalCount
      const fetchedOrders: Order[] = [];
      if (totalCount > 0) {
        const orderPromises = [];
        for (let i = 1; i <= totalCount; i++) {
          orderPromises.push(readContract('getOrder', [i]));
        }
        const orderResults = await Promise.all(orderPromises);
        if (deploymentIdRef.current !== fetchDeploymentId) return;

        orderResults.forEach((res, idx) => {
          if (!res.data) return;
          const o = res.data as Record<string, unknown> | unknown[];
          const id = Number((o as Record<string, unknown>).id ?? (o as unknown[])[0] ?? idx + 1);
          const rawActive = Boolean((o as Record<string, unknown>).active ?? (o as unknown[])[3]);
          const remainingInRaw = (o as Record<string, unknown>).remainingIn ?? (o as unknown[])[7] ?? 0;
          const isBuy = Boolean((o as Record<string, unknown>).isBuy ?? (o as unknown[])[2]);

          const isActive =
            rawActive &&
            BigInt(remainingInRaw.toString()) > BigInt(0) &&
            !inactiveIds.has(id);

          const tokenInAddr = String((o as Record<string, unknown>).tokenIn ?? (o as unknown[])[4] ?? '');
          const tokenOutAddr = String((o as Record<string, unknown>).tokenOut ?? (o as unknown[])[5] ?? '');

          const tokenInMeta = SUPPORTED_TOKENS.find(
            (t) => chainId && t.addresses[chainId]?.toLowerCase() === tokenInAddr.toLowerCase()
          );
          const tokenOutMeta = SUPPORTED_TOKENS.find(
            (t) => chainId && t.addresses[chainId]?.toLowerCase() === tokenOutAddr.toLowerCase()
          );
          const tokenMetadataKnown = Boolean(tokenInMeta && tokenOutMeta);
          const tokenInDecimals = tokenInMeta?.decimals ?? 18;
          const tokenOutDecimals = tokenOutMeta?.decimals ?? 18;
          const tokenInSymbol = tokenInMeta?.symbol ?? shortenAddress(tokenInAddr);
          const tokenOutSymbol = tokenOutMeta?.symbol ?? shortenAddress(tokenOutAddr);
          const { baseDecimals, quoteDecimals } = getOrderPriceOrientation(
            isBuy,
            tokenInDecimals,
            tokenOutDecimals
          );
          const amountInRaw = (o as Record<string, unknown>).amountIn ?? (o as unknown[])[6] ?? 0;
          const amt = Number(amountInRaw.toString()) / 10 ** tokenInDecimals;
          const remainingInBig = BigInt(remainingInRaw.toString());
          const amountInBig = BigInt(amountInRaw.toString());
          const remaining = formatUnitsExact(remainingInBig, tokenInDecimals);
          const isPartiallyFilled =
            remainingInBig > BigInt(0) && remainingInBig < amountInBig;
          const startPriceRaw = BigInt(
            String((o as Record<string, unknown>).startPrice ?? (o as unknown[])[8] ?? 0)
          );
          const slopeRaw = BigInt(
            String((o as Record<string, unknown>).slope ?? (o as unknown[])[9] ?? 0)
          );
          const minPriceRaw = BigInt(
            String((o as Record<string, unknown>).minPrice ?? (o as unknown[])[10] ?? 0)
          );
          const maxPriceRaw = BigInt(
            String((o as Record<string, unknown>).maxPrice ?? (o as unknown[])[11] ?? 0)
          );
          const startP = priceFromRay(startPriceRaw, baseDecimals, quoteDecimals);
          const slopeP = priceFromRay(slopeRaw, baseDecimals, quoteDecimals);
          const minP = priceFromRay(minPriceRaw, baseDecimals, quoteDecimals);
          const maxP = priceFromRay(maxPriceRaw, baseDecimals, quoteDecimals);
          const createdAtRaw = (o as Record<string, unknown>).createdAt ?? (o as unknown[])[12] ?? 0;
          const expiryRaw = (o as Record<string, unknown>).expiry ?? (o as unknown[])[13] ?? 0;
          const makerRaw = (o as Record<string, unknown>).maker ?? (o as unknown[])[1] ?? '';
          const priceEncodingSafe =
            tokenMetadataKnown &&
            isPriceEncodingSafe(id, baseDecimals, quoteDecimals, priceEncodingStartOrderId);
          const createdAtSec = Number(createdAtRaw.toString());

          const order: Order = {
            id,
            type: isBuy ? 'Buy' : 'Sell',
            tokenIn: tokenInAddr,
            tokenOut: tokenOutAddr,
            tokenInSymbol,
            tokenOutSymbol,
            amount: amt,
            remaining,
            isPartiallyFilled,
            startPrice: startP,
            currentPrice: startP,
            slope: slopeP,
            minPrice: minP,
            maxPrice: maxP,
            startPriceRaw,
            currentPriceRaw: startPriceRaw,
            slopeRaw,
            minPriceRaw,
            maxPriceRaw,
            baseDecimals,
            quoteDecimals,
            priceEncodingSafe,
            tokenMetadataKnown,
            expiry: Number(expiryRaw.toString()),
            // 0 means "unknown" here; resolved against the previous snapshot below.
            createdAt: createdAtSec > 0 ? createdAtSec * 1000 : 0,
            active: isActive,
            maker: String(makerRaw),
            onChain: true,
            deploymentId: fetchDeploymentId,
          };

          fetchedOrders.push(order);
        });
      }
      if (deploymentIdRef.current !== fetchDeploymentId) return;
      // Merge with the previous snapshot so a refresh never resets the
      // displayed price back to startPrice, and so a transiently missing
      // createdAt cannot restart the curve.
      setOrders((prevOrders) => {
        const prevById = new Map(prevOrders.map((o) => [o.id, o]));
        return fetchedOrders.map((order) => {
          const prev = prevById.get(order.id);
          const createdAt = order.createdAt > 0 ? order.createdAt : prev?.createdAt ?? Date.now();
          const withCreatedAt: Order = { ...order, createdAt };
          const elapsedSeconds = BigInt(
            Math.max(0, Math.floor((Date.now() - withCreatedAt.createdAt) / 1000))
          );
          const currentPriceRaw = currentPriceRay(
            withCreatedAt.startPriceRaw,
            withCreatedAt.slopeRaw,
            withCreatedAt.minPriceRaw,
            withCreatedAt.maxPriceRaw,
            elapsedSeconds
          );
          return {
            ...withCreatedAt,
            currentPriceRaw,
            currentPrice: priceFromRay(
              currentPriceRaw,
              withCreatedAt.baseDecimals,
              withCreatedAt.quoteDecimals
            ),
          };
        });
      });

      // Decode matches only after loading their buy-order token metadata.
      const ordersById = new Map(fetchedOrders.map((order) => [order.id, order]));
      const parsedMatches: SettledMatch[] = [];
      if (matchedLogs.data && Array.isArray(matchedLogs.data)) {
        matchedLogs.data.forEach((log: unknown) => {
          const l = log as { args?: Record<string, unknown> | unknown[]; transactionHash?: string };
          const args = l.args || {};
          const buyId = Number((args as Record<string, unknown>).buyOrderId ?? (args as unknown[])[0] ?? 0);
          const sellId = Number((args as Record<string, unknown>).sellOrderId ?? (args as unknown[])[1] ?? 0);
          const keeper = String((args as Record<string, unknown>).keeper ?? (args as unknown[])[2] ?? '');
          const priceRaw = (args as Record<string, unknown>).settlementPrice ?? (args as unknown[])[3] ?? 0;
          const qtyRaw = (args as Record<string, unknown>).executedQuantity ?? (args as unknown[])[4] ?? 0;
          const buyOrder = ordersById.get(buyId);
          if (!buyOrder) return;

          const priceVal = priceFromRay(
            priceRaw,
            buyOrder.baseDecimals,
            buyOrder.quoteDecimals
          );
          const amountFormatted = formatUnits(BigInt(String(qtyRaw)), buyOrder.baseDecimals);

          parsedMatches.push({
            id: buyId,
            buyOrderId: buyId,
            sellOrderId: sellId,
            pair: `Buy #${buyId} ↔ Sell #${sellId}`,
            amount: `${amountFormatted} ${buyOrder.tokenOutSymbol}`,
            price: `${formatPrice(priceVal)} ${getPriceUnit(
              true,
              buyOrder.tokenInSymbol,
              buyOrder.tokenOutSymbol
            )}`,
            age: 'On-Chain Settled',
            txHash: l.transactionHash || '',
            keeper: keeper ? `${keeper.slice(0, 6)}...${keeper.slice(-4)}` : 'Keeper',
          });
        });
      }
      if (deploymentIdRef.current !== fetchDeploymentId) return;
      setSettledHistory(parsedMatches.reverse());
    } catch (err) {
      console.error('Error fetching on-chain data:', err);
    } finally {
      setIsLoadingOnChain(false);
    }
  }, [isReady, readContract, fetchEvents, chainId, contractAddress, deploymentId]);

  useEffect(() => {
    if (!deploymentId) return;
    fetchOnChainData();
    const interval = setInterval(fetchOnChainData, 4000);
    return () => clearInterval(interval);
  }, [fetchOnChainData, deploymentId]);

  // ── Dynamic price calculation loop based on curve formula ─────────
  useEffect(() => {
    const timer = setInterval(() => {
      setOrders((prevOrders) =>
        prevOrders.map((ord) => {
          if (!ord.active) return ord;
          const elapsedSeconds = BigInt(
            Math.max(0, Math.floor((Date.now() - ord.createdAt) / 1000))
          );
          const nextPriceRaw = currentPriceRay(
            ord.startPriceRaw,
            ord.slopeRaw,
            ord.minPriceRaw,
            ord.maxPriceRaw,
            elapsedSeconds
          );
          if (ord.currentPriceRaw === nextPriceRaw) return ord;
          return {
            ...ord,
            currentPriceRaw: nextPriceRaw,
            currentPrice: priceFromRay(
              nextPriceRaw,
              ord.baseDecimals,
              ord.quoteDecimals
            ),
          };
        })
      );
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  // ── Create Order Handler ──────────────────────────────────────────
  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isConnected) {
      setWalletModalOpen(true);
      return;
    }

    setIsSubmitting(true);
    setTxStatus(null);

    // Prevent identical token pairs
    if (tokenIn === tokenOut) {
      setTxStatus('Cannot create order with identical Token In and Token Out.');
      setIsSubmitting(false);
      return;
    }

    if (amountRaw === null || amountRaw === BigInt(0)) {
      setTxStatus(`Enter a valid ${tokenIn} amount greater than 0 with at most ${tokenInDecimals} decimal places.`);
      setIsSubmitting(false);
      return;
    }

    // Try on-chain if contract is configured
    const session = captureSession();
    if (isReady && session) {
      const tokenInAddr = getTokenAddress(tokenIn, session.chainId);
      const tokenOutAddr = getTokenAddress(tokenOut, session.chainId);

      if (tokenInAddr && tokenOutAddr) {
        try {
          const tokenInMeta = SUPPORTED_TOKENS.find((token) => token.symbol === tokenIn);
          const tokenOutMeta = SUPPORTED_TOKENS.find((token) => token.symbol === tokenOut);
          if (!tokenInMeta || !tokenOutMeta) {
            throw new Error('Token metadata is unavailable for this pair');
          }

          // ── Pre-validate on-chain ERC-20 balance ──────────────────────
          setTxStatus('Validating token balance...');
        const balResult = await readERC20(tokenInAddr, 'balanceOf', [session.fullAddress]);

        if (balResult.error || balResult.data === null || balResult.data === undefined) {
          setTxStatus(`Could not read your ${tokenIn} balance. Please try again.`);
          setIsSubmitting(false);
          return;
        }

        const currentBal = BigInt(balResult.data.toString());

          if (currentBal < amountRaw) {
            setTxStatus(`Insufficient ${tokenIn} balance. You have ${formatUnitsExact(currentBal, tokenInDecimals)} ${tokenIn}, but entered ${amount} ${tokenIn}.`);
            setIsSubmitting(false);
            return;
          }

          const { baseDecimals, quoteDecimals } = getOrderPriceOrientation(
            orderType === 'Buy',
            tokenInMeta.decimals,
            tokenOutMeta.decimals
          );
          if (
            baseDecimals !== quoteDecimals &&
            (!contractAddress ||
              getPriceEncodingV2StartOrderId(session.chainId, contractAddress) === null)
          ) {
            throw new Error(
              'Mixed-decimal order creation is paused until this deployment completes the price encoding migration'
            );
          }
          const priceRayValue = priceToRay(startPrice, baseDecimals, quoteDecimals);
          const slopeRayValue = priceToRay(slope, baseDecimals, quoteDecimals);
          const minPriceRayValue = priceToRay(
            normalizeOptionalPrice(minPrice),
            baseDecimals,
            quoteDecimals
          );
          const maxPriceRayValue = priceToRay(
            normalizeOptionalPrice(maxPrice),
            baseDecimals,
            quoteDecimals
          );
          if (priceRayValue <= BigInt(0)) {
            throw new Error('Starting price must be greater than zero');
          }
          if (!isSlopeWithinContractLimit(slopeRayValue)) {
            throw new Error(`Slope exceeds the contract limit for ${formPriceUnit}`);
          }
          if (minPriceRayValue < BigInt(0) || maxPriceRayValue < BigInt(0)) {
            throw new Error('Price bounds cannot be negative');
          }
          if (
            maxPriceRayValue !== BigInt(0) &&
            maxPriceRayValue < minPriceRayValue
          ) {
            throw new Error('Maximum price cannot be lower than minimum price');
          }
          const priceRay = priceRayValue.toString();
          const slopeRay = slopeRayValue.toString();
          const minPriceRay = minPriceRayValue.toString();
          const maxPriceRay = maxPriceRayValue.toString();
          const expiryTs = expiry ? Math.floor(new Date(expiry).getTime() / 1000).toString() : '0';

          // Check token allowance
          setTxStatus('Verifying token allowance...');
          const allowanceResult = await readERC20(tokenInAddr, 'allowance', [session.fullAddress, contractAddress]);
          if (allowanceResult.error || allowanceResult.data === null || allowanceResult.data === undefined) {
            setTxStatus(`Could not read your ${tokenIn} allowance. Please try again.`);
            setIsSubmitting(false);
            return;
          }

          const currentAllowance = BigInt(String(allowanceResult.data));

          if (currentAllowance < amountRaw) {
            setTxStatus('Requesting ERC-20 approval...');
            const maxApproval = '0x' + 'f'.repeat(64);
            const approveResult = await approveERC20(tokenInAddr, contractAddress!, maxApproval, session);
            if (approveResult.error || !approveResult.txHash) {
              setTxStatus(`Approval error: ${approveResult.error ?? 'No transaction hash returned'}`);
              setIsSubmitting(false);
              return;
            }
            setTxStatus('Waiting for approval to be confirmed on-chain...');
            const approval = await waitForReceipt(approveResult.txHash, { session });
            if (approval.status !== 'success') {
              setTxStatus(`Approval not confirmed: ${approval.error}`);
              setIsSubmitting(false);
              return;
            }
            setTxStatus('Approval confirmed. Submitting order...');
          }

          setTxStatus('Submitting order to Windmill Exchange contract...');
          const { txHash, error } = await writeContract('createOrder', [
            tokenInAddr,
            tokenOutAddr,
            amountRaw.toString(),
            priceRay,
            slopeRay,
            minPriceRay,
            maxPriceRay,
            expiryTs,
            orderType === 'Buy',
          ], undefined, session);

          if (error || !txHash) {
            setTxStatus(`Transaction error: ${error ?? 'No transaction hash returned'}`);
            setIsSubmitting(false);
            return;
          }

          setTxStatus(`Order submitted. Waiting for confirmation... Tx: ${txHash.slice(0, 10)}...`);
          const confirmation = await waitForReceipt(txHash, { session });
          if (confirmation.status !== 'success') {
            setTxStatus(`Order not confirmed: ${confirmation.error}. Tx: ${txHash.slice(0, 10)}...`);
            setIsSubmitting(false);
            return;
          }

          setTxStatus(`Order deployed on-chain! Tx: ${txHash.slice(0, 10)}...`);
          setIsSubmitting(false);
          setAmount('1');
          fetchOnChainData();
          setTimeout(() => setTxStatus(null), 6000);
          fetchTokenInBalanceRef.current();
          setTimeout(() => setTxStatus(null), 5000);
          return;
        } catch (err) {
          setTxStatus(`Order deployment failed: ${(err as Error).message}`);
          setIsSubmitting(false);
          return;
        }
      }
    }

    setTxStatus('Contract address not found for connected chain. Please select a supported EVM network.');
    setIsSubmitting(false);
  };

  // ── Cancel Order Handler ──────────────────────────────────────────
  const handleCancelOrder = useCallback(
    async (orderId: number) => {
      if (!isReady || cancellingOrderIdsRef.current.has(orderId)) return;

      cancellingOrderIdsRef.current.add(orderId);
      setCancellingOrderIds((prev) => new Set(prev).add(orderId));
      setTxStatus(`Cancelling Order #${orderId} on-chain...`);
      const session = captureSession();

      try {
        const { txHash, error } = await writeContract('cancelOrder', [orderId], undefined, session);
        if (error || !txHash) {
          setTxStatus(`Cancel failed: ${error ?? 'No transaction hash returned'}`);
          return;
        }

        setTxStatus(`Cancel submitted. Waiting for confirmation... Tx: ${txHash.slice(0, 10)}...`);
        const confirmation = await waitForReceipt(txHash, { session });
        if (confirmation.status !== 'success') {
          setTxStatus(`Cancel not confirmed: ${confirmation.error}. Tx: ${txHash.slice(0, 10)}...`);
          return;
        }

        setTxStatus(`Order #${orderId} cancelled. Tx: ${txHash.slice(0, 10)}...`);
        await fetchOnChainData();
        fetchTokenInBalanceRef.current();
      } catch (err) {
        setTxStatus(`Cancel failed: ${(err as Error).message}`);
      } finally {
        cancellingOrderIdsRef.current.delete(orderId);
        setCancellingOrderIds((prev) => {
          const next = new Set(prev);
          next.delete(orderId);
          return next;
        });
        setTimeout(() => setTxStatus(null), 5000);
      }
    },
    [isReady, captureSession, writeContract, waitForReceipt, fetchOnChainData]
  );

  // ── Clean up inactive orders from in-flight matching ref ──────────
  useEffect(() => {
    const activeIds = new Set(
      orders.filter((o) => o.active && o.deploymentId === deploymentId).map((o) => o.id)
    );
    for (const key of Array.from(inFlightMatchesRef.current)) {
      const [bId, sId] = key.split('-').map(Number);
      if (!activeIds.has(bId) || !activeIds.has(sId)) {
        inFlightMatchesRef.current.delete(key);
      }
    }
  }, [orders, deploymentId]);

  // ── Real On-Chain Match Orders Handler ─────────────────────────────
  const handleExecuteMatch = useCallback(
    async (buyOrderId: number, sellOrderId: number) => {
      if (keeperApiAvailable !== true && (!isConnected || !isReady)) return;

      const activeDeployment = deploymentIdRef.current;
      const buyOrder = ordersRef.current.find((order) => order.id === buyOrderId);
      const sellOrder = ordersRef.current.find((order) => order.id === sellOrderId);
      if (
        !activeDeployment ||
        !buyOrder ||
        !sellOrder ||
        buyOrder.deploymentId !== activeDeployment ||
        sellOrder.deploymentId !== activeDeployment ||
        !buyOrder.priceEncodingSafe ||
        !sellOrder.priceEncodingSafe
      ) {
        return;
      }

      const pairKey = `${buyOrderId}-${sellOrderId}`;
      if (inFlightMatchesRef.current.has(pairKey) || recoveryRef.current.has(pairKey)) return;

      // The wallet fallback below must use the wallet that was active when the match started.
      const session = captureSession();
      inFlightMatchesRef.current.add(pairKey);
      setMatchingPairKeys((prev) => new Set(prev).add(pairKey));
      setIsSubmitting(true);
      setTxStatus(`Strict auto-match executing: Buy #${buyOrderId} ↔ Sell #${sellOrderId}...`);

      try {
        let matchedSuccess = false;

        // 1. Attempt autonomous keeper backend settlement when a server is available.
        if (keeperApiAvailable === true) {
          try {
            const res = await fetch('/api/keeper', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'match',
                buyOrderId,
                sellOrderId,
                contractAddress,
                rpcUrl,
              }),
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.ok) {
              matchedSuccess = true;
              setTxStatus(`Orders matched automatically on-chain! Tx: ${data.txHash?.slice(0, 10)}...`);
              await fetchOnChainData();
            }
          } catch (backendErr) {
            console.warn('Keeper API auto-match attempt failed, falling back to wallet:', backendErr);
          }
        }

        // 2. If backend settlement didn't execute and user wallet is connected, fallback to wallet contract call
        if (!matchedSuccess && isConnected && isReady && session) {
          let submittedHash: string | null = null;
          try {
            const deadline = Math.floor(Date.now() / 1000) + 3600;
            const { txHash, error, failureStage, errorCode } = await writeContract(
              'matchOrders', [buyOrderId, sellOrderId, deadline], undefined, session
            );
            submittedHash = txHash;

            if (error || !txHash) {
              const safeToRetry = !txHash && (failureStage === 'prepare' || String(errorCode) === '4001');
              updateRecovery(pairKey, safeToRetry ? { status: 'retryable' } : { status: 'unknown', txHash });
              setTxStatus(`Match transaction error: ${error ?? 'No transaction hash returned'}`);
            } else {
              setTxStatus(`Match submitted. Waiting for confirmation... Tx: ${txHash.slice(0, 10)}...`);
              const confirmation = await waitForReceipt(txHash, { session });
              if (confirmation.status === 'success') {
                matchedSuccess = true;
                setTxStatus(`Orders matched on-chain! Tx: ${txHash.slice(0, 10)}... (0.1% keeper fee earned)`);
              } else {
                updateRecovery(pairKey, confirmation.status === 'reverted'
                  ? { status: 'retryable' }
                  : { status: 'unknown', txHash });
                setTxStatus(`Match not confirmed: ${confirmation.error}. Tx: ${txHash.slice(0, 10)}...`);
              }
              await fetchOnChainData();
            }
          } catch (walletErr) {
            if (!matchedSuccess) updateRecovery(pairKey, { status: 'unknown', txHash: submittedHash });
            setTxStatus(`Match execution failed: ${(walletErr as Error).message}`);
          }
        }
      } finally {
        setIsSubmitting(false);
        setMatchingPairKeys((prev) => {
          const next = new Set(prev);
          next.delete(pairKey);
          return next;
        });
        setTimeout(() => setTxStatus(null), 6000);
      }
    },
    [updateRecovery, contractAddress, rpcUrl, isConnected, isReady, keeperApiAvailable, captureSession, writeContract, waitForReceipt, fetchOnChainData]
  );

  // ── Automatic Matching Loop for Crossing Opportunities (Strictly Autonomous) ──
  useEffect(() => {
    if (!deploymentId) return;
    if (isPaused || isSubmitting) return;
    if (matchablePairs.length === 0) return;

    for (const { buy, sell } of matchablePairs) {
      const pairKey = `${buy.id}-${sell.id}`;
      if (!inFlightMatchesRef.current.has(pairKey) && !recoveryRef.current.has(pairKey)) {
        handleExecuteMatch(buy.id, sell.id);
        break; // Match one pair at a time to prevent nonce collisions
      }
    }
  }, [matchablePairs, isPaused, isSubmitting, handleExecuteMatch, deploymentId]);

  const retryMatch = (buyOrderId: number, sellOrderId: number) => {
    const pairKey = `${buyOrderId}-${sellOrderId}`;
    if (isSubmitting || isPaused || recoveryRef.current.get(pairKey)?.status !== 'retryable') return;
    updateRecovery(pairKey, null);
    inFlightMatchesRef.current.delete(pairKey);
    void handleExecuteMatch(buyOrderId, sellOrderId);
  };

  // ── Price Curve SVG Mini-renderer ─────────────────────────────────
  const renderPriceCurve = (order: Order) => {
    const points: string[] = [];
    const width = 120;
    const height = 36;
    const steps = 16;
    const timeSpanSec = 300;

    let minP = Infinity,
      maxP = -Infinity;
    const prices: number[] = [];

    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * timeSpanSec;
      let p = order.startPrice + order.slope * t;
      if (order.minPrice > 0) p = Math.max(order.minPrice, p);
      if (order.maxPrice > 0) p = Math.min(order.maxPrice, p);
      prices.push(p);
      if (p < minP) minP = p;
      if (p > maxP) maxP = p;
    }

    const range = maxP - minP || 1;
    for (let i = 0; i <= steps; i++) {
      const x = (i / steps) * width;
      const y = height - ((prices[i] - minP) / range) * (height - 4) - 2;
      points.push(`${x},${y}`);
    }

    return (
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-8" preserveAspectRatio="none">
        <polyline
          points={points.join(' ')}
          fill="none"
          stroke={order.type === 'Buy' ? '#10b981' : '#3b82f6'}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  };

  return (
    <main className="w-full min-h-screen bg-background text-foreground pt-24 transition-colors duration-300">
      <WalletModal />

      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 flex flex-col gap-8">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <span className="text-[11px] font-bold text-neutral-400 dark:text-neutral-500 uppercase tracking-widest">
              On-Chain Matchmaking Engine
            </span>
            <h1 className="text-3xl font-extrabold tracking-tight text-black dark:text-white mt-1">
              Exchange Dashboard
            </h1>
          </div>
          <div className="flex items-center gap-3 text-xs flex-wrap">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 font-semibold shadow-xs">
              <span className={`h-1.5 w-1.5 rounded-full ${isReady ? 'bg-emerald-500' : 'bg-amber-400 animate-pulse'}`} />
              {isReady ? 'Contract Connected' : 'Wallet Disconnected'}
            </span>
            {chainId && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 font-semibold">
                {network}
              </span>
            )}
            {totalOrders !== null && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 font-semibold">
                {totalOrders} Total Orders
              </span>
            )}
            {isPaused && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 font-bold">
                ⚠ Protocol Paused
              </span>
            )}
            <button
              type="button"
              onClick={fetchOnChainData}
              disabled={isLoadingOnChain}
              className="p-1.5 rounded-full border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              title="Refresh contract data"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingOnChain ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Transaction status alert */}
        {txStatus && (
          <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white/90 dark:bg-neutral-900/90 backdrop-blur-md p-4 text-xs font-semibold text-neutral-800 dark:text-neutral-200 flex items-center gap-2 shadow-lg animate-fade-in">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>{txStatus}</span>
          </div>
        )}

        {!isConnected && (
          <div className="rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-900/40 p-8 text-center flex flex-col items-center gap-3">
            <div className="h-12 w-12 rounded-full bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center text-xl">
              🔌
            </div>
            <h2 className="text-base font-bold text-black dark:text-white">Connect Wallet to Trade</h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-sm">
              Connect your EVM wallet to place dynamic curve orders, cancel active orders, and execute settlements on-chain.
            </p>
            <button
              type="button"
              onClick={() => setWalletModalOpen(true)}
              className="mt-2 rounded-full bg-black dark:bg-white px-6 py-2.5 text-xs font-bold text-white dark:text-black hover:bg-neutral-800 dark:hover:bg-neutral-200 transition-all shadow-sm cursor-pointer"
            >
              Connect Wallet
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
          {/* Left Column: Create Order Form */}
          <div
            className={`lg:col-span-1 border border-neutral-100 dark:border-neutral-800 rounded-3xl p-6 bg-white dark:bg-neutral-900 shadow-sm transition-opacity duration-300 ${
              !isConnected ? 'opacity-60 pointer-events-none' : ''
            }`}
          >
            <h2 className="text-lg font-bold text-black dark:text-white mb-4">Deploy Curve Order</h2>
            <form
              onSubmit={handleCreateOrder}
              className="flex flex-col gap-4 text-xs font-semibold uppercase tracking-wider text-neutral-600 dark:text-neutral-400"
            >
              {/* Buy/Sell Selector */}
              <div className="flex gap-2 bg-neutral-50 dark:bg-neutral-800 p-1 rounded-full border border-neutral-100 dark:border-neutral-700">
                <button
                  type="button"
                  onClick={() => {
                    setOrderType('Buy');
                    setSlope((value) => setSlopeDirection(value, false));
                  }}
                  className={`flex-1 py-2 text-center rounded-full text-[10px] font-bold transition-all cursor-pointer ${
                    orderType === 'Buy'
                      ? 'bg-black text-white dark:bg-white dark:text-black shadow-xs'
                      : 'text-neutral-500 hover:text-black dark:hover:text-white'
                  }`}
                >
                  Buy Order (s &gt; 0)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOrderType('Sell');
                    setSlope((value) => setSlopeDirection(value, true));
                  }}
                  className={`flex-1 py-2 text-center rounded-full text-[10px] font-bold transition-all cursor-pointer ${
                    orderType === 'Sell'
                      ? 'bg-black text-white dark:bg-white dark:text-black shadow-xs'
                      : 'text-neutral-500 hover:text-black dark:hover:text-white'
                  }`}
                >
                  Sell Order (s &lt; 0)
                </button>
              </div>

              {/* Tokens In/Out */}
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor="token-in-select" className="text-[9px] text-neutral-400 dark:text-neutral-500">
                    Token In
                  </label>
                  <select
                    id="token-in-select"
                    value={tokenIn}
                    onChange={(e) => handleTokenInChange(e.target.value)}
                    className="border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 p-2.5 rounded-xl text-black dark:text-white font-normal focus:outline-hidden focus:border-neutral-400 dark:focus:border-neutral-500"
                  >
                    {availableTokens.map((t) => (
                      <option key={t.symbol} value={t.symbol}>
                        {t.logoEmoji} {t.symbol}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor="token-out-select" className="text-[9px] text-neutral-400 dark:text-neutral-500">
                    Token Out
                  </label>
                  <select
                    id="token-out-select"
                    value={tokenOut}
                    onChange={(e) => handleTokenOutChange(e.target.value)}
                    className="border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 p-2.5 rounded-xl text-black dark:text-white font-normal focus:outline-hidden focus:border-neutral-400 dark:focus:border-neutral-500"
                  >
                    {availableTokens.map((t) => (
                      <option key={t.symbol} value={t.symbol}>
                        {t.logoEmoji} {t.symbol}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Amount with Live Balance & [MAX] Fill */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label htmlFor="amount-input" className="text-[9px] text-neutral-400 dark:text-neutral-500">
                    Amount
                  </label>
                  {isConnected && (
                    <div className="flex items-center gap-1.5 text-[9px]">
                      <span className="text-neutral-400 dark:text-neutral-500">
                        Balance:{' '}
                        <strong className="text-black dark:text-white font-mono">
                          {isFetchingBalance || (balanceKey !== null && !isBalanceCurrent)
                            ? '...'
                            : tokenInBalance !== null
                            ? `${formatUnitsExact(tokenInBalance, tokenInDecimals)} ${tokenIn}`
                            : isBalanceUnavailable
                            ? 'Unavailable'
                            : `0.00 ${tokenIn}`}
                        </strong>
                      </span>
                      {tokenInBalance !== null && tokenInBalance > BigInt(0) && (
                        <button
                          type="button"
                          disabled={isFetchingBalance}
                          onClick={() => setAmount(formatUnitsExact(tokenInBalance, tokenInDecimals))}
                          className="px-1.5 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-black dark:text-white font-bold text-[8px] uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          MAX
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <input
                  id="amount-input"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className={`border bg-white dark:bg-neutral-800 p-2.5 rounded-xl text-black dark:text-white font-normal focus:outline-hidden transition-colors ${
                    isInsufficientBalance || isInvalidAmount
                      ? 'border-red-500 dark:border-red-500 focus:border-red-500'
                      : 'border-neutral-200 dark:border-neutral-700 focus:border-neutral-400 dark:focus:border-neutral-500'
                  }`}
                  placeholder="1.0"
                />
                {isInvalidAmount && (
                  <span className="text-[9px] text-red-500 font-semibold normal-case">
                    Enter a valid amount (up to {tokenInDecimals} decimal places)
                  </span>
                )}
                {isInsufficientBalance && (
                  <span className="text-[9px] text-red-500 font-semibold normal-case">
                    Insufficient {tokenIn} balance ({formatUnitsExact(tokenInBalance, tokenInDecimals)} available)
                  </span>
                )}
              </div>

              {/* Starting Price */}
              <div className="flex flex-col gap-1">
                <label htmlFor="start-price-input" className="text-[9px] text-neutral-400 dark:text-neutral-500">
                  Starting Price ({formPriceUnit})
                </label>
                <input
                  id="start-price-input"
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={startPrice}
                  onChange={(e) => setStartPrice(e.target.value)}
                  className="border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 p-2.5 rounded-xl text-black dark:text-white font-normal focus:outline-hidden"
                  placeholder="3000"
                />
              </div>

              {/* Price Slope */}
              <div className="flex flex-col gap-1">
                <label htmlFor="slope-input" className="text-[9px] text-neutral-400 dark:text-neutral-500">
                  Slope ({formPriceUnit} / second)
                </label>
                <input
                  id="slope-input"
                  type="number"
                  step="any"
                  min={formMaxSlope === undefined ? undefined : -formMaxSlope}
                  max={formMaxSlope}
                  required
                  value={slope}
                  onChange={(e) => setSlope(e.target.value)}
                  className="border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 p-2.5 rounded-xl text-black dark:text-white font-normal focus:outline-hidden"
                  placeholder="0.2"
                />
                <span className="text-[9px] text-neutral-400 dark:text-neutral-500 font-normal normal-case mt-0.5">
                  Positive for Buys (increasing bid), negative for Sells (decreasing ask).
                </span>
                {formMaxSlope !== undefined && (
                  <span className="text-[9px] text-neutral-400 dark:text-neutral-500 font-normal normal-case">
                    Contract limit: ±{formMaxSlope.toExponential(3)} {formPriceUnit} / second.
                  </span>
                )}
              </div>

              {/* Min / Max Price */}
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor="min-price-input" className="text-[9px] text-neutral-400 dark:text-neutral-500">
                    Min Price (0 = none)
                  </label>
                  <input
                    id="min-price-input"
                    type="number"
                    step="any"
                    min="0"
                    value={minPrice}
                    onChange={(e) => setMinPrice(e.target.value)}
                    className="border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 p-2.5 rounded-xl text-black dark:text-white font-normal focus:outline-hidden"
                    placeholder="0"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor="max-price-input" className="text-[9px] text-neutral-400 dark:text-neutral-500">
                    Max Price (0 = none)
                  </label>
                  <input
                    id="max-price-input"
                    type="number"
                    step="any"
                    min="0"
                    value={maxPrice}
                    onChange={(e) => setMaxPrice(e.target.value)}
                    className="border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 p-2.5 rounded-xl text-black dark:text-white font-normal focus:outline-hidden"
                    placeholder="0"
                  />
                </div>
              </div>

              {/* Expiry */}
              <div className="flex flex-col gap-1">
                <label htmlFor="expiry-input" className="text-[9px] text-neutral-400 dark:text-neutral-500">
                  Expiry (Optional)
                </label>
                <input
                  id="expiry-input"
                  type="datetime-local"
                  value={expiry}
                  onChange={(e) => setExpiry(e.target.value)}
                  className="border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 p-2.5 rounded-xl text-black dark:text-white font-normal focus:outline-hidden"
                />
              </div>

              <button
                type="submit"
                disabled={
                  isSubmitting ||
                  isPaused ||
                  !isConnected ||
                  tokenIn === tokenOut ||
                  isAmountMissing ||
                  isInsufficientBalance
                }
                className="mt-2 w-full rounded-full bg-black dark:bg-white py-3 text-center text-xs font-bold text-white dark:text-black uppercase hover:bg-neutral-800 dark:hover:bg-neutral-200 transition-colors disabled:opacity-50 cursor-pointer shadow-xs"
              >
                {isSubmitting
                  ? 'Deploying...'
                  : isPaused
                  ? 'Exchange Paused'
                  : !isConnected
                  ? 'Connect Wallet to Deploy'
                  : tokenIn === tokenOut
                  ? 'Select Different Tokens'
                  : isAmountMissing
                  ? 'Enter a Valid Amount'
                  : isInsufficientBalance
                  ? `Insufficient ${tokenIn} Balance`
                  : 'Deploy Order'}
              </button>
            </form>
          </div>

          {/* Right Column: Dynamic Order Book & Real Settlement Logs */}
          <div className="lg:col-span-2 flex flex-col gap-6 w-full">
            {/* Match Opportunities Alert Card (Strict Autonomous Execution) */}
            {matchablePairs.length > 0 && (
              <div className="border border-emerald-500/30 rounded-3xl p-6 bg-emerald-50/40 dark:bg-emerald-950/30 backdrop-blur-md shadow-lg">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-4">
                  <div className="flex items-center gap-2">
                    <Zap className="w-4 h-4 text-emerald-600 dark:text-emerald-400 fill-current animate-pulse" />
                    <h3 className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
                      Crossing Match Opportunity Detected ({matchablePairs.length}) — Strictly Auto-Executing
                    </h3>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <div className="flex items-center gap-2 bg-emerald-500/10 dark:bg-emerald-500/20 px-3 py-1 rounded-full border border-emerald-500/30">
                      <span className="text-[10px] font-bold text-emerald-800 dark:text-emerald-200">
                        ⚡ Auto-Match: STRICTLY ACTIVE
                      </span>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">
                      0.1% Keeper Fee
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-3">
                  {(showAllMatches ? matchablePairs : matchablePairs.slice(0, 5)).map(({ buy, sell }) => {
                    const pairKey = `${buy.id}-${sell.id}`;
                    const isMatchingThis = matchingPairKeys.has(pairKey);
                    const recovery = recoveries.get(pairKey);
                    const canRetry = recovery?.status === 'retryable';
                    const unconfirmedTx = recovery?.status === 'unknown' ? recovery.txHash : null;

                    return (
                      <div
                        key={`match-${buy.id}-${sell.id}`}
                        className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3 rounded-2xl bg-white/80 dark:bg-neutral-900/80 border border-emerald-500/20"
                      >
                        <div className="text-xs">
                          <span className="font-bold text-black dark:text-white">Buy #{buy.id}</span> ({formatOrderPrice(buy, buy.currentPrice)})
                          <span className="text-neutral-400 mx-2">↔</span>
                          <span className="font-bold text-black dark:text-white">Sell #{sell.id}</span> ({formatOrderPrice(sell, sell.currentPrice)})
                          <div className="text-[10px] text-neutral-500 mt-0.5 flex items-center gap-1.5">
                            <span>Cross condition satisfied: Buy Price &ge; Sell Price</span>
                            <span className="inline-flex items-center text-emerald-600 dark:text-emerald-400 font-semibold">
                              &bull; {canRetry ? matchLabels.failed : recovery ? matchLabels.unknown : matchLabels.automatic}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {isMatchingThis ? (
                            <span className="px-4 py-2 rounded-full bg-emerald-600/20 text-emerald-700 dark:text-emerald-300 font-bold text-xs flex items-center gap-1.5">
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              Executing Match On-Chain...
                            </span>
                          ) : canRetry ? (
                            <button
                              type="button"
                              aria-label={matchLabels.retryFor(buy.id, sell.id)}
                              disabled={isSubmitting || isPaused}
                              onClick={() => retryMatch(buy.id, sell.id)}
                              className="px-4 py-2 rounded-full bg-emerald-600 text-white font-bold text-xs disabled:opacity-50 cursor-pointer"
                            >
                              {matchLabels.retry}
                            </button>
                          ) : unconfirmedTx ? (
                            <span className="px-4 py-2 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-300 font-bold text-xs">
                              {matchLabels.checkTransaction}: {chainId ? (
                                <a href={getExplorerTxUrl(chainId, unconfirmedTx)} target="_blank" rel="noopener noreferrer" className="underline">
                                  {unconfirmedTx.slice(0, 10)}…
                                </a>
                              ) : unconfirmedTx}
                            </span>
                          ) : recovery ? (
                            <span className="max-w-xs text-xs text-amber-700 dark:text-amber-300">
                              {matchLabels.checkWallet}
                            </span>
                          ) : (
                            <span className="px-4 py-2 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-bold text-xs flex items-center gap-1.5">
                              <Zap className="w-3.5 h-3.5 fill-current animate-pulse" />
                              Auto-Match In Progress
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {matchablePairs.length > 5 && (
                    <button
                      type="button"
                      aria-expanded={showAllMatches}
                      onClick={() => setShowAllMatches((expanded) => !expanded)}
                      className="text-xs font-semibold underline"
                    >
                      {showAllMatches ? matchLabels.showLess : matchLabels.showAll}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Active Orders Section with Tabs */}
            <div className="border border-neutral-100 dark:border-neutral-800 rounded-3xl p-6 bg-white dark:bg-neutral-900 shadow-sm w-full">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
                {/* Tabs */}
                <div className="flex gap-2 bg-neutral-50 dark:bg-neutral-800 p-1 rounded-full border border-neutral-200 dark:border-neutral-700 w-fit">
                  <button
                    type="button"
                    onClick={() => setActiveTab('my-orders')}
                    className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                      activeTab === 'my-orders'
                        ? 'bg-black text-white dark:bg-white dark:text-black shadow-xs'
                        : 'text-neutral-500 hover:text-black dark:hover:text-white'
                    }`}
                  >
                    My Active Orders ({myActiveOrders.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('all-orders')}
                    className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                      activeTab === 'all-orders'
                        ? 'bg-black text-white dark:bg-white dark:text-black shadow-xs'
                        : 'text-neutral-500 hover:text-black dark:hover:text-white'
                    }`}
                  >
                    Public Order Book ({allActiveOrders.length})
                  </button>
                </div>

                <span className="text-[10px] font-bold text-neutral-400 dark:text-neutral-500 uppercase tracking-wider">
                  Live Contract State
                </span>
              </div>

              {/* Order Cards List */}
              <div className="flex flex-col gap-4">
                {(activeTab === 'my-orders' ? myActiveOrders : allActiveOrders).length === 0 ? (
                  <div className="py-12 text-center flex flex-col items-center gap-2">
                    <Layers className="w-8 h-8 text-neutral-300 dark:text-neutral-700" />
                    <p className="text-neutral-500 dark:text-neutral-400 text-xs font-medium">
                      {activeTab === 'my-orders'
                        ? 'You have no active dynamic orders deployed on this contract.'
                        : 'No active orders registered in the on-chain orderbook yet.'}
                    </p>
                    <p className="text-[11px] text-neutral-400 dark:text-neutral-500">
                      Use the deployment form on the left to place your first dynamic order.
                    </p>
                  </div>
                ) : (
                  (activeTab === 'my-orders' ? myActiveOrders : allActiveOrders).map((order) => (
                    <div
                      key={order.id}
                      className="border border-neutral-100 dark:border-neutral-800 bg-neutral-50/40 dark:bg-neutral-800/40 rounded-2xl p-4 flex flex-col gap-3 hover:border-neutral-300 dark:hover:border-neutral-700 transition-colors"
                    >
                      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                        <div className="flex flex-col gap-1 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[10px] font-mono font-bold text-neutral-400 dark:text-neutral-500">
                              #{order.id}
                            </span>
                            <span
                              className={`text-[9px] px-2.5 py-0.5 rounded-full font-bold uppercase ${
                                order.type === 'Buy'
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400'
                                  : 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400'
                              }`}
                            >
                              {order.type}
                            </span>
                            {!order.priceEncodingSafe && (
                              <span
                                className="text-[9px] px-2.5 py-0.5 rounded-full font-bold uppercase bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                                title={
                                  order.tokenMetadataKnown
                                    ? 'Configure NEXT_PUBLIC_PRICE_ENCODING_V2_DEPLOYMENTS after legacy orders are cancelled'
                                    : 'Token metadata is unavailable; automatic matching is disabled'
                                }
                              >
                                {order.tokenMetadataKnown
                                  ? 'Matching paused: legacy price encoding'
                                  : 'Matching paused: unknown token'}
                              </span>
                            )}
                            <span className="text-[9px] px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 font-mono">
                              Maker: {order.maker.slice(0, 6)}...{order.maker.slice(-4)}
                            </span>
                            <span className="text-xs font-bold text-neutral-800 dark:text-neutral-200">
                              {order.isPartiallyFilled
                                ? `${order.remaining} / ${order.amount}`
                                : order.amount}{' '}
                              {order.tokenInSymbol} ➔ {order.tokenOutSymbol}
                            </span>
                            {order.isPartiallyFilled && (
                              <span className="text-[9px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400 font-bold uppercase">
                                Partially Filled
                              </span>
                            )}
                          </div>

                          <div className="flex flex-col gap-0.5 text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                            <div className="flex items-center gap-4 flex-wrap">
                              <span>
                                Start: <span className="font-semibold text-black dark:text-white">{formatOrderPrice(order, order.startPrice)}</span>
                              </span>
                              <span>
                                Slope:{' '}
                                <span className="font-semibold text-black dark:text-white font-mono">
                                  {order.slope > 0 ? `+${formatPrice(order.slope)}` : formatPrice(order.slope)}{' '}
                                  {getPriceUnit(order.type === 'Buy', order.tokenInSymbol, order.tokenOutSymbol)}/s
                                </span>
                              </span>
                              {(order.minPrice > 0 || order.maxPrice > 0) && (
                                <>
                                  {order.minPrice > 0 && <span>Min: {formatOrderPrice(order, order.minPrice)}</span>}
                                  {order.maxPrice > 0 && <span>Max: {formatOrderPrice(order, order.maxPrice)}</span>}
                                </>
                              )}
                            </div>
                            <div className="flex items-center gap-2 mt-1.5">
                              <span className="text-neutral-500 dark:text-neutral-400">Current Computed Price:</span>
                              <span className="text-black dark:text-white font-mono font-bold text-sm bg-neutral-100 dark:bg-neutral-800 px-2 py-0.5 rounded">
                                {formatOrderPrice(order, order.currentPrice)}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Action buttons */}
                        <div className="flex gap-2 shrink-0">
                          {fullAddress && order.maker.toLowerCase() === fullAddress.toLowerCase() && (
                            <button
                              type="button"
                              onClick={() => handleCancelOrder(order.id)}
                              disabled={isSubmitting || cancellingOrderIds.has(order.id)}
                              className="rounded-full border border-red-200 dark:border-red-800/80 bg-white dark:bg-neutral-800 px-3.5 py-1.5 text-[10px] font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors shrink-0 disabled:opacity-40 cursor-pointer flex items-center gap-1"
                            >
                              {cancellingOrderIds.has(order.id) ? (
                                <>
                                  <RefreshCw className="w-3 h-3 animate-spin" />
                                  Cancelling...
                                </>
                              ) : (
                                <>
                                  Cancel <X className="w-3 h-3" />
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Mini-curve visualization */}
                      <div className="border-t border-neutral-100 dark:border-neutral-800 pt-2 flex items-center justify-between gap-4">
                        <span className="text-[9px] text-neutral-400 uppercase tracking-wider font-semibold">
                          5m Dynamic Curve Projection
                        </span>
                        <div className="w-32">{renderPriceCurve(order)}</div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Real On-Chain Settled Matches History */}
            <div className="border border-neutral-100 dark:border-neutral-800 rounded-3xl p-6 bg-white dark:bg-neutral-900 shadow-sm w-full">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-bold text-black dark:text-white">Settled Matches Log</h2>
                <span className="text-[10px] font-bold text-neutral-400 uppercase tracking-wider">
                  Contract Event Stream
                </span>
              </div>

              <div className="flex flex-col gap-3 font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                {settledHistory.length === 0 ? (
                  <div className="text-neutral-400 dark:text-neutral-500 text-xs py-8 text-center font-sans">
                    No settled matches recorded on-chain yet for this contract deployment.
                  </div>
                ) : (
                  settledHistory.map((item, idx) => (
                    <div
                      key={`${item.id}-${idx}`}
                      className="flex flex-col sm:flex-row justify-between sm:items-center gap-2 border-b border-neutral-100 dark:border-neutral-800 pb-3 last:border-none last:pb-0"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="font-sans text-[9px] px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 uppercase font-bold flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" /> Matched
                        </span>
                        <span className="text-black dark:text-white font-bold font-sans">{item.pair}</span>
                        <span>Qty: {item.amount}</span>
                      </div>
                      <div className="flex items-center gap-4">
                        <span className="text-black dark:text-white font-bold">{item.price}</span>
                        {item.txHash && chainId ? (
                          <a
                            href={getExplorerTxUrl(chainId, item.txHash)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-neutral-400 hover:text-black dark:hover:text-white flex items-center gap-1 transition-colors"
                          >
                            <span>Tx: {item.txHash.slice(0, 8)}...</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : (
                          <span className="text-neutral-400 text-[10px]">{item.age}</span>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
