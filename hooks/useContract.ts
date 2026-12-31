'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useWallet, type EthereumProvider } from '@/context/WalletContext';
import { WINDMILL_EXCHANGE_ABI, ERC20_ABI, SUPPORTED_CHAINS, DEFAULT_CHAIN_ID } from '@/lib/contractConfig';
import { loadEthers } from '@/lib/loadEthers';

// ── Minimal ethers-free ABI encoding/provider ───────────────────────
// We use the browser's built-in fetch + window.ethereum for calls
// to keep the frontend lightweight without bundling ethers.

interface ContractCallResult {
  data: unknown;
  error: string | null;
}

/** The wallet session a multi-step flow started with. */
export interface WalletSession {
  provider: EthereumProvider;
  fullAddress: string;
  chainId: number;
}

const SESSION_CHANGED_ERROR = 'The connected wallet changed during this operation. Review the details and try again.';

function chainIdFromRpc(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === 'string' && /^0x[0-9a-f]+$/i.test(value)) {
    const id = parseInt(value, 16);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }
  return null;
}

async function readTransactionReceipt(
  txHash: string,
  provider: EthereumProvider | null,
  chainId: number | null
): Promise<{ status?: string } | null> {
  const rpcUrl = chainId ? SUPPORTED_CHAINS[chainId]?.rpcUrl || null : null;
  let walletChainId: number | null = null;

  if (provider) {
    try {
      walletChainId = chainIdFromRpc(await provider.request({ method: 'eth_chainId' }));
    } catch {
      walletChainId = null;
    }
  }

  // The wallet can only see receipts for the chain it is currently on.
  if (provider && chainId && walletChainId === chainId) {
    return (await provider.request({
      method: 'eth_getTransactionReceipt',
      params: [txHash],
    })) as { status?: string } | null;
  }

  if (rpcUrl) {
    const resp = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_getTransactionReceipt',
        params: [txHash],
      }),
    });
    const json = await resp.json();
    if (json.error) throw new Error(json.error.message);
    return (json.result ?? null) as { status?: string } | null;
  }

  const walletLeftOriginalChain =
    chainId !== null && walletChainId !== null && walletChainId !== chainId;

  // No RPC URL is available. Ask the wallet when it is still on the sending
  // chain, or when the current chain could not be read. Never ask a wallet
  // that has already left the sending chain: the receipt lives on the
  // original network.
  if (provider && !walletLeftOriginalChain) {
    return (await provider.request({
      method: 'eth_getTransactionReceipt',
      params: [txHash],
    })) as { status?: string } | null;
  }

  return null;
}

/**
 * useContract — provides helpers for interacting with WindmillExchange
 * and ERC20 token contracts via the connected wallet or public RPC fallback.
 */
export function useContract() {
  const { fullAddress, chainId, provider, isConnected } = useWallet();
  const sessionRef = useRef({ provider, fullAddress, isConnected, chainId });
  useLayoutEffect(() => {
    sessionRef.current = { provider, fullAddress, isConnected, chainId };
  }, [provider, fullAddress, isConnected, chainId]);

  // Snapshot the live session so a flow can refuse to continue on another wallet.
  const captureSession = useCallback((): WalletSession | null => {
    const s = sessionRef.current;
    if (!s.isConnected || !s.provider || !s.fullAddress || !s.chainId) return null;
    return { provider: s.provider, fullAddress: s.fullAddress, chainId: s.chainId };
  }, []);

  // Returns the live session, or null if it no longer matches `expected`.
  const currentSession = useCallback((expected?: WalletSession | null) => {
    const s = sessionRef.current;
    if (!s.isConnected || !s.provider || !s.fullAddress || !s.chainId) return null;
    if (
      expected &&
      (expected.provider !== s.provider ||
        expected.fullAddress.toLowerCase() !== s.fullAddress.toLowerCase() ||
        expected.chainId !== s.chainId)
    ) {
      return null;
    }
    return { provider: s.provider, fullAddress: s.fullAddress, chainId: s.chainId };
  }, []);

  // If wallet is connected, use wallet's chainId;
  // Otherwise find the first configured chain with a contract address, or fall back to DEFAULT_CHAIN_ID
  const readChainId = useMemo(() => {
    if (chainId) return chainId;
    if (SUPPORTED_CHAINS[DEFAULT_CHAIN_ID]?.contractAddress) return DEFAULT_CHAIN_ID;
    const deployed = Object.values(SUPPORTED_CHAINS).find((c) => !!c.contractAddress);
    return deployed ? deployed.chainId : DEFAULT_CHAIN_ID;
  }, [chainId]);

  const contractAddress = useMemo(() => {
    if (!readChainId) return null;
    return SUPPORTED_CHAINS[readChainId]?.contractAddress || null;
  }, [readChainId]);

  const rpcUrl = useMemo(() => {
    if (!readChainId) return null;
    return SUPPORTED_CHAINS[readChainId]?.rpcUrl || null;
  }, [readChainId]);

  // ── Read contract (via RPC or provider) ───────────────────────────
  const readContract = useCallback(
    async (method: string, args: unknown[] = []): Promise<ContractCallResult> => {
      if (!contractAddress) {
        return { data: null, error: 'No contract address configured for this chain' };
      }

      try {
        // Use provider if available, otherwise fallback to RPC fetch
        const target = chainId ? provider : null;
        if (target) {
          const iface = new (await loadEthers()).Interface(WINDMILL_EXCHANGE_ABI);
          const calldata = iface.encodeFunctionData(method, args as never[]);
          const result = await target.request({
            method: 'eth_call',
            params: [{ to: contractAddress, data: calldata }, 'latest'],
          });
          const decoded = iface.decodeFunctionResult(method, result as string);
          return { data: decoded.length === 1 ? decoded[0] : decoded, error: null };
        }

        // Fallback: direct RPC
        if (rpcUrl) {
          const iface = new (await loadEthers()).Interface(WINDMILL_EXCHANGE_ABI);
          const calldata = iface.encodeFunctionData(method, args as never[]);
          const resp = await fetch(rpcUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0',
              method: 'eth_call',
              params: [{ to: contractAddress, data: calldata }, 'latest'],
              id: 1,
            }),
          });
          const json = await resp.json();
          if (json.error) return { data: null, error: json.error.message };
          const decoded = iface.decodeFunctionResult(method, json.result);
          return { data: decoded.length === 1 ? decoded[0] : decoded, error: null };
        }

        return { data: null, error: 'No provider or RPC URL available' };
      } catch (err) {
        return { data: null, error: (err as Error).message };
      }
    },
    [contractAddress, provider, rpcUrl, chainId]
  );

  // ── Write contract (sends transaction via wallet) ─────────────────
  const writeContract = useCallback(
    async (
      method: string,
      args: unknown[] = [],
      value?: string,
      expected?: WalletSession | null
    ): Promise<{ txHash: string | null; error: string | null }> => {
      const session = currentSession(expected);
      if (!session && expected) {
        return { txHash: null, error: SESSION_CHANGED_ERROR };
      }
      const activeContractAddress = session ? SUPPORTED_CHAINS[session.chainId]?.contractAddress || null : null;

      if (!session || !activeContractAddress) {
        return { txHash: null, error: 'Wallet not connected or no contract address' };
      }

      try {
        const { Interface } = await loadEthers();
        const iface = new Interface(WINDMILL_EXCHANGE_ABI);
        const calldata = iface.encodeFunctionData(method, args as never[]);

        const live = currentSession(session);
        if (!live) {
          return { txHash: null, error: SESSION_CHANGED_ERROR };
        }
        const liveContractAddress = SUPPORTED_CHAINS[live.chainId]?.contractAddress || null;
        if (!liveContractAddress) {
          return { txHash: null, error: 'Wallet not connected or no contract address' };
        }

        const txParams: Record<string, string> = {
          from: live.fullAddress,
          to: liveContractAddress,
          data: calldata,
        };
        if (value) {
          txParams.value = value;
        }

        const txHash = (await live.provider.request({
          method: 'eth_sendTransaction',
          params: [txParams],
        })) as string;

        return { txHash, error: null };
      } catch (err) {
        return { txHash: null, error: (err as Error).message };
      }
    },
    [currentSession]
  );

  const waitForReceipt = useCallback(
    async (
      txHash: string,
      {
        timeoutMs = 180_000,
        pollMs = 1_500,
        session,
      }: { timeoutMs?: number; pollMs?: number; session?: WalletSession | null } = {}
    ): Promise<{ status: 'success' | 'reverted' | 'timeout' | 'error'; error: string | null }> => {
      // Poll the chain that sent the transaction, even if the wallet later switched networks.
      const receiptProvider = session?.provider ?? sessionRef.current.provider;
      const receiptChainId = session?.chainId ?? sessionRef.current.chainId;
      if (!receiptProvider && !receiptChainId) {
        return { status: 'error', error: 'Wallet not connected' };
      }

      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        try {
          const receipt = await readTransactionReceipt(txHash, receiptProvider, receiptChainId);

          if (receipt) {
            return receipt.status === '0x1'
              ? { status: 'success', error: null }
              : { status: 'reverted', error: 'Transaction reverted on-chain' };
          }
        } catch {}
        await new Promise((r) => setTimeout(r, pollMs));
      }

      return { status: 'timeout', error: 'Timed out waiting for transaction confirmation' };
    },
    []
  );

  // ── Read ERC20 ────────────────────────────────────────────────────
  const readERC20 = useCallback(
    async (tokenAddress: string, method: string, args: unknown[] = []): Promise<ContractCallResult> => {
      try {
        const target = provider || null;
        const { Interface } = await loadEthers();
        const iface = new Interface(ERC20_ABI);
        const calldata = iface.encodeFunctionData(method, args as never[]);

        if (target) {
          const result = await target.request({
            method: 'eth_call',
            params: [{ to: tokenAddress, data: calldata }, 'latest'],
          });
          const decoded = iface.decodeFunctionResult(method, result as string);
          return { data: decoded.length === 1 ? decoded[0] : decoded, error: null };
        }

        if (rpcUrl) {
          const resp = await fetch(rpcUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0',
              method: 'eth_call',
              params: [{ to: tokenAddress, data: calldata }, 'latest'],
              id: 1,
            }),
          });
          const json = await resp.json();
          if (json.error) return { data: null, error: json.error.message };
          const decoded = iface.decodeFunctionResult(method, json.result);
          return { data: decoded.length === 1 ? decoded[0] : decoded, error: null };
        }

        return { data: null, error: 'No provider or RPC URL available' };
      } catch (err) {
        return { data: null, error: (err as Error).message };
      }
    },
    [provider, rpcUrl]
  );

  // ── Approve ERC20 ─────────────────────────────────────────────────
  const approveERC20 = useCallback(
    async (
      tokenAddress: string,
      spender: string,
      amount: string,
      expected?: WalletSession | null
    ): Promise<{ txHash: string | null; error: string | null }> => {
      const session = currentSession(expected);
      if (!session) {
        return { txHash: null, error: expected ? SESSION_CHANGED_ERROR : 'Wallet not connected' };
      }

      try {
        const { Interface } = await loadEthers();
        const iface = new Interface(ERC20_ABI);
        const calldata = iface.encodeFunctionData('approve', [spender, amount]);

        const live = currentSession(session);
        if (!live) {
          return { txHash: null, error: SESSION_CHANGED_ERROR };
        }

        const txHash = (await live.provider.request({
          method: 'eth_sendTransaction',
          params: [{ from: live.fullAddress, to: tokenAddress, data: calldata }],
        })) as string;

        return { txHash, error: null };
      } catch (err) {
        return { txHash: null, error: (err as Error).message };
      }
    },
    [currentSession]
  );

  const fetchEvents = useCallback(
    async (eventName: string, fromBlock: number = 0) => {
      if (!contractAddress || !rpcUrl) {
        return { data: null, error: 'Contract or RPC not configured' };
      }
      try {
        const { JsonRpcProvider, Contract } = await loadEthers();
        const rpcProvider = new JsonRpcProvider(rpcUrl);
        const contract = new Contract(contractAddress, WINDMILL_EXCHANGE_ABI, rpcProvider);
        
        const filter = contract.filters[eventName]();
        const logs = await contract.queryFilter(filter, fromBlock, 'latest');
        return { data: logs, error: null };
      } catch (err) {
        console.error(`Error fetching events for ${eventName}:`, err);
        return { data: null, error: (err as Error).message };
      }
    },
    [contractAddress, rpcUrl]
  );

  return {
    contractAddress,
    rpcUrl,
    isReady: isConnected && !!contractAddress,
    // True once a contract address resolves for the read chain (connected or
    // default) — view calls work via the public RPC fallback with no wallet.
    canRead: !!contractAddress,
    isReadReady: !!contractAddress && (!!provider || !!rpcUrl),
    captureSession,
    readContract,
    writeContract,
    waitForReceipt,
    readERC20,
    approveERC20,
    fetchEvents,
  };
}

/**
 * useTotalOrders — fetches the total order count from the contract.
 */
export function useTotalOrders() {
  const { readContract, canRead } = useContract();
  const [total, setTotal] = useState<number>(0);
  const [loading, setLoading] = useState(false);

  const fetch = useCallback(async () => {
    if (!canRead) return;
    setLoading(true);
    const { data, error } = await readContract('totalOrders');
    if (!error && data !== null) {
      setTotal(Number(data));
    }
    setLoading(false);
  }, [canRead, readContract]);

  useEffect(() => {
    if (canRead) {
      const timer = setTimeout(() => {
        fetch();
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [canRead, fetch]);

  return { total, loading, refetch: fetch };
}

/**
 * usePaused — checks if the exchange is paused.
 */
export function usePaused() {
  const { readContract, canRead } = useContract();
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!canRead) return;
    let isMounted = true;
    readContract('paused').then(({ data }) => {
      if (isMounted && data !== null) setPaused(Boolean(data));
    });
    return () => {
      isMounted = false;
    };
  }, [canRead, readContract]);

  return paused;
}

/**
 * useOrderDetails — fetches details for a given orderId.
 */
export function useOrderDetails(orderId: number | bigint | null) {
  const { readContract, isReady } = useContract();
  const [order, setOrder] = useState<unknown | null>(null);
  const [currentPriceVal, setCurrentPriceVal] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchDetails = useCallback(async () => {
    if (!isReady || orderId === null) return;
    setLoading(true);
    setError(null);
    try {
      const orderRes = await readContract('getOrder', [orderId]);
      if (orderRes.error) {
        setError(orderRes.error);
      } else {
        setOrder(orderRes.data);
      }

      const priceRes = await readContract('currentPrice', [orderId, Math.floor(Date.now() / 1000)]);
      if (!priceRes.error && priceRes.data !== null) {
        setCurrentPriceVal(String(priceRes.data));
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [isReady, orderId, readContract]);

  useEffect(() => {
    if (isReady && orderId !== null) {
      const timer = setTimeout(() => {
        fetchDetails();
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [isReady, orderId, fetchDetails]);

  return { order, currentPrice: currentPriceVal, loading, error, refetch: fetchDetails };
}

/**
 * useOrderActions — provides createOrder and cancelOrder execution functions.
 */
export function useOrderActions() {
  const { writeContract, approveERC20, isReady } = useContract();
  const [submitting, setSubmitting] = useState(false);

  const createOrder = useCallback(
    async (params: {
      tokenIn: string;
      tokenOut: string;
      amountIn: string;
      startPrice: string;
      slope: string;
      minPrice: string;
      maxPrice: string;
      expiry: number;
      isBuy: boolean;
      value?: string;
    }) => {
      setSubmitting(true);
      try {
        const res = await writeContract(
          'createOrder',
          [
            params.tokenIn,
            params.tokenOut,
            params.amountIn,
            params.startPrice,
            params.slope,
            params.minPrice,
            params.maxPrice,
            params.expiry,
            params.isBuy,
          ],
          params.value
        );
        return res;
      } finally {
        setSubmitting(false);
      }
    },
    [writeContract]
  );

  const cancelOrder = useCallback(
    async (orderId: number | bigint) => {
      setSubmitting(true);
      try {
        const res = await writeContract('cancelOrder', [orderId]);
        return res;
      } finally {
        setSubmitting(false);
      }
    },
    [writeContract]
  );

  const matchOrders = useCallback(
    async (buyOrderId: number | bigint, sellOrderId: number | bigint, deadline?: number) => {
      setSubmitting(true);
      try {
        const d = deadline ?? Math.floor(Date.now() / 1000) + 3600;
        const res = await writeContract('matchOrders', [buyOrderId, sellOrderId, d]);
        return res;
      } finally {
        setSubmitting(false);
      }
    },
    [writeContract]
  );

  const matchOrdersBatch = useCallback(
    async (orderId: number | bigint, counterOrderIds: (number | bigint)[], deadline?: number) => {
      setSubmitting(true);
      try {
        const d = deadline ?? Math.floor(Date.now() / 1000) + 3600;
        const res = await writeContract('matchOrdersBatch', [orderId, counterOrderIds, d]);
        return res;
      } finally {
        setSubmitting(false);
      }
    },
    [writeContract]
  );

  return { createOrder, cancelOrder, matchOrders, matchOrdersBatch, approveERC20, isReady, submitting };
}

