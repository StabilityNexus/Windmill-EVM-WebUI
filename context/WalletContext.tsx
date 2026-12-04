'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { SUPPORTED_CHAINS, DEFAULT_CHAIN_ID } from '@/lib/contractConfig';

// ─── EIP-1193 Provider interface ────────────────────────────────────
interface EthereumProvider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on: (event: string, handler: (...args: unknown[]) => void) => void;
  removeListener: (event: string, handler: (...args: unknown[]) => void) => void;
  isMetaMask?: boolean;
  isCoinbaseWallet?: boolean;
  isRainbow?: boolean;
}

// ─── EIP-6963 Multi-provider discovery ──────────────────────────────
interface EIP6963ProviderInfo {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
}

interface EIP6963ProviderDetail {
  info: EIP6963ProviderInfo;
  provider: EthereumProvider;
}

declare global {
  interface WindowEventMap {
    'eip6963:announceProvider': CustomEvent<EIP6963ProviderDetail>;
  }
  interface Window {
    ethereum?: EthereumProvider;
  }
}

// ─── Context Type ───────────────────────────────────────────────────
interface WalletContextType {
  // Connection state
  isConnected: boolean;
  isConnecting: boolean;
  connectingWallet: string | null;
  address: string | null;
  fullAddress: string | null;
  chainId: number | null;
  network: string;
  walletModalOpen: boolean;
  hasWallet: boolean;
  walletError: string | null;

  // EIP-6963 discovered wallets (each with its own EIP-1193 provider)
  discoveredWallets: EIP6963ProviderDetail[];

  // Actions
  setWalletModalOpen: (open: boolean) => void;
  connectWallet: (walletName: string) => Promise<void>;
  disconnectWallet: () => void;
  clearWalletError: () => void;
  switchNetwork: (networkName: string) => void;
  switchChain: (chainId: number) => Promise<void>;

  // Web3 provider (the one currently connected)
  provider: EthereumProvider | null;
}

const WalletContext = createContext<WalletContextType | undefined>(undefined);

const WALLET_SESSION_KEY = 'windmill.connectedWalletRdns';

// Known reverse-DNS identifiers for the wallets offered in the modal.
// Matching on these exact values avoids treating a self-reported display
// name as proof of wallet identity.
const WALLET_RDNS: Record<string, string> = {
  metamask: 'io.metamask',
  'coinbase wallet': 'com.coinbase.wallet',
  rainbow: 'me.rainbow',
};

// ── Helpers ─────────────────────────────────────────────────────────
function shortenAddress(addr: string): string {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

function chainIdToNetworkName(chainId: number): string {
  const chain = SUPPORTED_CHAINS[chainId];
  return chain?.shortName || `Chain ${chainId}`;
}

function networkNameToChainId(name: string): number {
  const entry = Object.values(SUPPORTED_CHAINS).find(
    (c) => c.shortName.toLowerCase() === name.toLowerCase() || c.name.toLowerCase() === name.toLowerCase()
  );
  return entry?.chainId ?? DEFAULT_CHAIN_ID;
}

function getWalletErrorMessage(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? (err as { code?: number }).code
      : undefined;

  if (code === -32002) {
    return 'A connection request is already pending. Check your wallet extension and approve or dismiss the existing prompt.';
  }
  if (code === 4001) {
    return 'Connection rejected. Approve the request in your wallet to connect.';
  }
  return 'Connection failed. Please try again.';
}

function readSessionWalletRdns(): string | null {
  try {
    return sessionStorage.getItem(WALLET_SESSION_KEY);
  } catch {
    return null;
  }
}

function writeSessionWalletRdns(rdns: string | null) {
  try {
    if (rdns) sessionStorage.setItem(WALLET_SESSION_KEY, rdns);
    else sessionStorage.removeItem(WALLET_SESSION_KEY);
  } catch {
    // Ignore storage access failures (private mode, blocked storage).
  }
}

// Match a modal option (e.g. "MetaMask", "Coinbase Wallet") to an
// EIP-6963 announced wallet. Known wallets are identified only by
// reverse-DNS; a self-reported display name is not treated as identity.
function findDiscoveredWallet(
  wallets: EIP6963ProviderDetail[],
  walletName: string
): EIP6963ProviderDetail | undefined {
  const target = walletName.trim().toLowerCase();
  const expectedRdns = WALLET_RDNS[target];

  if (expectedRdns) {
    return wallets.find((w) => w.info.rdns.toLowerCase() === expectedRdns);
  }

  return wallets.find((w) => w.info.name.trim().toLowerCase() === target);
}

function findDiscoveredWalletByRdns(
  wallets: EIP6963ProviderDetail[],
  rdns: string
): EIP6963ProviderDetail | undefined {
  const target = rdns.trim().toLowerCase();
  return wallets.find((w) => w.info.rdns.toLowerCase() === target);
}

async function readChainId(eth: EthereumProvider): Promise<number> {
  const chainHex = (await eth.request({ method: 'eth_chainId' })) as string;
  return parseInt(chainHex, 16);
}

async function readAccounts(eth: EthereumProvider): Promise<string[]> {
  return (await eth.request({ method: 'eth_accounts' })) as string[];
}

// Re-read account and chain after the first snapshot so a wallet change
// during connect/restore is not published as the session.
async function readSessionSnapshot(
  eth: EthereumProvider
): Promise<{ account: string; chainId: number } | null> {
  const accounts = await readAccounts(eth);
  if (accounts.length === 0) return null;

  await readChainId(eth);
  const latestAccounts = await readAccounts(eth);
  if (latestAccounts.length === 0) return null;

  return { account: latestAccounts[0], chainId: await readChainId(eth) };
}

function injectedProviderMatchesWallet(eth: EthereumProvider, walletName: string): boolean {
  const target = walletName.trim().toLowerCase();
  if (target === 'metamask') return eth.isMetaMask === true;
  if (target === 'coinbase wallet') return eth.isCoinbaseWallet === true;
  if (target === 'rainbow') return eth.isRainbow === true;
  return false;
}

function canUseInjectedFallback(
  injected: EthereumProvider | undefined,
  walletName: string,
  wallets: EIP6963ProviderDetail[],
  expectedRdns: string | undefined
): boolean {
  if (!injected) return false;
  // Single injected wallet, or a wallet that never announced itself.
  if (wallets.length === 0) return true;

  const claimedByOther = wallets.some(
    (wallet) =>
      wallet.provider === injected &&
      wallet.info.rdns.toLowerCase() !== (expectedRdns ?? '')
  );
  if (claimedByOther) return false;

  // If other wallets announced, only fall back when the injected provider
  // identifies as the wallet the user actually selected.
  return expectedRdns ? injectedProviderMatchesWallet(injected, walletName) : true;
}

// ─── Provider Component ─────────────────────────────────────────────
export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [connectingWallet, setConnectingWallet] = useState<string | null>(null);
  const [fullAddress, setFullAddress] = useState<string | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [hasWallet, setHasWallet] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [discoveredWallets, setDiscoveredWallets] = useState<EIP6963ProviderDetail[]>([]);
  const [connectedProvider, setConnectedProvider] = useState<EthereumProvider | null>(null);

  const discoveredWalletsRef = useRef<EIP6963ProviderDetail[]>([]);
  const sessionEpochRef = useRef(0);
  const restoreInFlightRef = useRef(false);

  const address = fullAddress ? shortenAddress(fullAddress) : null;
  const network = chainId ? chainIdToNetworkName(chainId) : 'Ethereum';

  const bumpSession = () => {
    sessionEpochRef.current += 1;
    return sessionEpochRef.current;
  };

  const publishSession = (
    eth: EthereumProvider,
    account: string,
    nextChainId: number,
    rdns: string | null
  ) => {
    setFullAddress(account);
    setIsConnected(true);
    setConnectedProvider(eth);
    setChainId(nextChainId);
    writeSessionWalletRdns(rdns);
  };

  // ── EIP-6963 discovery: ask wallets to announce themselves ────────
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const onAnnounce = (event: CustomEvent<EIP6963ProviderDetail>) => {
      const { info, provider } = event.detail;
      setDiscoveredWallets((prev) => {
        if (prev.some((w) => w.info.uuid === info.uuid)) return prev;
        const next = [...prev, { info, provider }];
        discoveredWalletsRef.current = next;
        return next;
      });
      setHasWallet(true);
    };

    window.addEventListener('eip6963:announceProvider', onAnnounce);
    // Let installed wallets announce before we decide hasWallet
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    if (window.ethereum) setHasWallet(true);

    return () => window.removeEventListener('eip6963:announceProvider', onAnnounce);
  }, []);

  // ── Restore a persisted session after wallets have announced ─────
  const tryRestoreSession = useCallback(async (isCancelled: () => boolean) => {
    // Epoch 0 means no explicit connect/disconnect has claimed the session.
    if (sessionEpochRef.current !== 0 || restoreInFlightRef.current) return;

    const savedRdns = readSessionWalletRdns();
    const savedWallet = savedRdns
      ? findDiscoveredWalletByRdns(discoveredWalletsRef.current, savedRdns)
      : undefined;

    let eth: EthereumProvider | undefined;
    let rdns: string | null = null;

    if (savedRdns) {
      // Do not fall back to window.ethereum: that can restore a different
      // wallet than the one the user previously selected.
      if (!savedWallet) return;
      eth = savedWallet.provider;
      rdns = savedWallet.info.rdns;
    } else {
      eth = typeof window !== 'undefined' ? window.ethereum : undefined;
      if (!eth) {
        if (discoveredWalletsRef.current.length === 0) setHasWallet(false);
        return;
      }
    }

    restoreInFlightRef.current = true;
    const epoch = sessionEpochRef.current;
    setHasWallet(true);

    try {
      const snapshot = await readSessionSnapshot(eth);
      if (isCancelled() || epoch !== sessionEpochRef.current) return;
      if (!snapshot) return;

      // Claim the session only if connect/disconnect has not taken ownership.
      if (sessionEpochRef.current !== 0) return;
      sessionEpochRef.current = 1;
      publishSession(eth, snapshot.account, snapshot.chainId, rdns);
    } catch {
      // Silently fail — user hasn't connected yet
    } finally {
      restoreInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const restoreSession = async () => {
      // Give EIP-6963 wallets a brief window to announce before restore.
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (cancelled) return;
      await tryRestoreSession(() => cancelled);
    };

    restoreSession();
    return () => {
      cancelled = true;
    };
  }, [tryRestoreSession]);

  // If the previously selected wallet announces after the initial wait,
  // restore it then rather than attaching to the shared injection slot.
  useEffect(() => {
    if (discoveredWallets.length === 0) return;
    void tryRestoreSession(() => false);
  }, [discoveredWallets, tryRestoreSession]);

  // ── Listen for account/chain changes on the connected provider ────
  useEffect(() => {
    // Only the wallet chosen by connect or restore may drive session events.
    // Falling back to window.ethereum here would let another extension
    // reconnect the app after disconnect or while a saved wallet is missing.
    const eth = connectedProvider;
    if (!eth) return;

    const epoch = sessionEpochRef.current;

    const handleAccountsChanged = (accounts: unknown) => {
      if (epoch !== sessionEpochRef.current) return;
      const accts = accounts as string[];
      if (accts.length === 0) {
        setIsConnected(false);
        setFullAddress(null);
        setChainId(null);
      } else {
        setFullAddress(accts[0]);
        setIsConnected(true);
        void readChainId(eth)
          .then((id) => {
            if (epoch === sessionEpochRef.current) setChainId(id);
          })
          .catch(() => {});
      }
    };

    const handleChainChanged = (newChainId: unknown) => {
      if (epoch !== sessionEpochRef.current) return;
      const id = parseInt(newChainId as string, 16);
      setChainId(id);
    };

    eth.on('accountsChanged', handleAccountsChanged);
    eth.on('chainChanged', handleChainChanged);

    void readSessionSnapshot(eth)
      .then((snapshot) => {
        if (epoch !== sessionEpochRef.current) return;
        if (!snapshot) {
          setIsConnected(false);
          setFullAddress(null);
          setChainId(null);
          return;
        }
        setFullAddress(snapshot.account);
        setIsConnected(true);
        setChainId(snapshot.chainId);
      })
      .catch(() => {});

    return () => {
      eth.removeListener('accountsChanged', handleAccountsChanged);
      eth.removeListener('chainChanged', handleChainChanged);
    };
  }, [connectedProvider]);

  // ── Connect Wallet ────────────────────────────────────────────────
  const connectWallet = useCallback(
    async (walletName: string) => {
      setWalletError(null);

      // Invalidate any in-flight session restore before talking to a wallet.
      const epoch = bumpSession();

      // Route to the wallet's own EIP-6963 provider when it announced
      // itself; fall back to the shared window.ethereum injection
      // (single-wallet users, wallets without EIP-6963 support).
      const discovered = findDiscoveredWallet(discoveredWallets, walletName);
      const expectedRdns = WALLET_RDNS[walletName.trim().toLowerCase()];
      const injected = typeof window !== 'undefined' ? window.ethereum : undefined;
      const eth =
        discovered?.provider ??
        (canUseInjectedFallback(injected, walletName, discoveredWallets, expectedRdns)
          ? injected
          : undefined);

      if (!eth) {
        setWalletError(
          discoveredWallets.length > 0 && expectedRdns
            ? `${walletName} was not found. Install the extension, then try again.`
            : 'No Web3 provider found. Please install a Web3 wallet extension (such as MetaMask, Rabby, or Coinbase Wallet) to connect.'
        );
        setIsConnecting(false);
        setConnectingWallet(null);
        return;
      }

      setIsConnecting(true);
      setConnectingWallet(walletName);

      try {
        const accounts = (await eth.request({
          method: 'eth_requestAccounts',
        })) as string[];
        if (epoch !== sessionEpochRef.current) return;

        if (accounts.length === 0) {
          setWalletError('Connection failed. Please try again.');
          return;
        }

        const snapshot = await readSessionSnapshot(eth);
        if (epoch !== sessionEpochRef.current) return;

        if (!snapshot) {
          setWalletError('Connection failed. Please try again.');
          return;
        }

        publishSession(eth, snapshot.account, snapshot.chainId, discovered?.info.rdns ?? null);
        setWalletModalOpen(false);
      } catch (err) {
        if (epoch !== sessionEpochRef.current) return;
        setWalletError(getWalletErrorMessage(err));
      } finally {
        setIsConnecting(false);
        setConnectingWallet(null);
      }
    },
    [discoveredWallets]
  );

  const clearWalletError = useCallback(() => {
    setWalletError(null);
  }, []);

  // ── Disconnect ────────────────────────────────────────────────────
  const disconnectWallet = useCallback(() => {
    bumpSession();
    setIsConnected(false);
    setFullAddress(null);
    setChainId(null);
    setConnectedProvider(null);
    writeSessionWalletRdns(null);
  }, []);

  // ── Switch Chain (by chainId) ─────────────────────────────────────
  const switchChainInternal = useCallback(async (targetChainId: number) => {
    const eth = connectedProvider;
    if (!eth) {
      return;
    }

    const epoch = sessionEpochRef.current;
    const hexChainId = `0x${targetChainId.toString(16)}`;
    const applyActiveChain = async () => {
      const activeChainId = await readChainId(eth);
      if (epoch !== sessionEpochRef.current) return;
      setChainId(activeChainId);
    };

    try {
      await eth.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: hexChainId }],
      });
      await applyActiveChain();
    } catch (switchError: unknown) {
      const err = switchError as { code?: number };
      // Chain not added — try adding it
      if (err.code === 4902) {
        const chain = SUPPORTED_CHAINS[targetChainId];
        if (chain) {
          try {
            await eth.request({
              method: 'wallet_addEthereumChain',
              params: [
                {
                  chainId: hexChainId,
                  chainName: chain.name,
                  rpcUrls: [chain.rpcUrl],
                  blockExplorerUrls: [chain.explorerUrl],
                  nativeCurrency: chain.nativeCurrency,
                },
              ],
            });
            // Adding a chain does not always switch the wallet onto it.
            await applyActiveChain();
          } catch (addError) {
            console.error('Failed to add chain:', addError);
          }
        }
      } else {
        console.error('Failed to switch chain:', switchError);
      }
    }
  }, [connectedProvider]);

  // ── Switch Network (by name — for navbar dropdown) ────────────────
  const switchNetwork = useCallback(
    (newNetwork: string) => {
      const targetChainId = networkNameToChainId(newNetwork);
      void switchChainInternal(targetChainId);
    },
    [switchChainInternal]
  );

  const switchChain = useCallback(async (targetChainId: number) => {
    await switchChainInternal(targetChainId);
  }, [switchChainInternal]);

  // ── Context Value ─────────────────────────────────────────────────
  return (
    <WalletContext.Provider
      value={useMemo(
        () => ({
          isConnected,
          isConnecting,
          connectingWallet,
          address,
          fullAddress,
          chainId,
          network,
          walletModalOpen,
          hasWallet,
          walletError,
          discoveredWallets,
          setWalletModalOpen,
          connectWallet,
          disconnectWallet,
          clearWalletError,
          switchNetwork,
          switchChain,
          provider: connectedProvider,
        }),
        [
          isConnected,
          isConnecting,
          connectingWallet,
          address,
          fullAddress,
          chainId,
          network,
          walletModalOpen,
          hasWallet,
          walletError,
          discoveredWallets,
          connectWallet,
          disconnectWallet,
          clearWalletError,
          switchNetwork,
          switchChain,
          connectedProvider,
        ]
      )}
    >
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet() {
  const context = useContext(WalletContext);
  if (!context) {
    throw new Error('useWallet must be used within a WalletProvider');
  }
  return context;
}
