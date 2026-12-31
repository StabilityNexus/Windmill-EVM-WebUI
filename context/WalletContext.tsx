'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { SUPPORTED_CHAINS, DEFAULT_CHAIN_ID } from '@/lib/contractConfig';
import { WALLET_MESSAGES } from '@/utils/constants';

// ─── EIP-1193 Provider interface ────────────────────────────────────
export interface EthereumProvider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on: (event: string, handler: (...args: unknown[]) => void) => void;
  removeListener: (event: string, handler: (...args: unknown[]) => void) => void;
}

// ─── EIP-6963 Multi-provider discovery ──────────────────────────────
export interface EIP6963ProviderInfo {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
}

export interface EIP6963ProviderDetail {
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

// ─── Wallet options shown in the modal ──────────────────────────────
export interface WalletOption {
  /** Reverse-DNS id for EIP-6963 wallets, or INJECTED_WALLET_ID for window.ethereum. */
  id: string;
  name: string;
  /** Data-URI icon from the wallet's EIP-6963 announcement, if any. */
  icon: string | null;
  installed: boolean;
  installUrl: string | null;
}

// Popular wallets stay visible even when not installed so users can find
// the install link. They are matched to announcements by reverse-DNS only.
export const KNOWN_WALLETS = [
  { rdns: 'io.metamask', name: 'MetaMask', installUrl: 'https://metamask.io/download/' },
  { rdns: 'com.coinbase.wallet', name: 'Coinbase Wallet', installUrl: 'https://www.coinbase.com/wallet/downloads' },
  { rdns: 'me.rainbow', name: 'Rainbow', installUrl: 'https://rainbow.me/download' },
] as const;

// A legacy provider at window.ethereum that no EIP-6963 wallet claims. It is
// offered under a neutral label because its brand flags are self-reported.
export const INJECTED_WALLET_ID = 'injected';
export const INJECTED_WALLET_NAME = 'Browser Wallet';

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

  // Wallets the user can pick from (known + discovered + legacy injected)
  walletOptions: WalletOption[];

  // Actions
  setWalletModalOpen: (open: boolean) => void;
  refreshWallets: () => void;
  connectWallet: (walletId: string) => Promise<void>;
  disconnectWallet: () => void;
  cancelPendingRestore: () => void;
  clearWalletError: () => void;
  switchNetwork: (networkName: string) => void;
  switchChain: (chainId: number) => Promise<void>;

  // Web3 provider (the one currently connected)
  provider: EthereumProvider | null;
}

const WalletContext = createContext<WalletContextType | undefined>(undefined);

export const WALLET_SESSION_KEY = 'windmill.connectedWallet';

const RDNS_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;

const NO_PROVIDER_MESSAGE =
  'No Web3 provider found. Please install a Web3 wallet extension (such as MetaMask, Rabby, or Coinbase Wallet) to connect.';
const CONNECTION_FAILED_MESSAGE = 'Connection failed. Please try again.';

// ── Helpers ─────────────────────────────────────────────────────────
function shortenAddress(addr: string): string {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

function chainIdToNetworkName(chainId: number): string {
  const chain = SUPPORTED_CHAINS[chainId];
  return chain?.shortName || `Chain ${chainId}`;
}

function networkNameToChainId(name: string): number | null {
  const entry = Object.values(SUPPORTED_CHAINS).find(
    (c) => c.shortName.toLowerCase() === name.toLowerCase() || c.name.toLowerCase() === name.toLowerCase()
  );
  return entry?.chainId ?? null;
}

function getWalletErrorDetails(err: unknown): { code?: number; message?: string } {
  if (typeof err !== 'object' || err === null) return {};
  const e = err as {
    code?: unknown;
    message?: unknown;
    data?: { originalError?: { code?: unknown } };
  };
  const rawCode = e.code ?? e.data?.originalError?.code;
  return {
    code: typeof rawCode === 'number' ? rawCode : undefined,
    message: typeof e.message === 'string' && e.message.trim() !== '' ? e.message : undefined,
  };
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
  return CONNECTION_FAILED_MESSAGE;
}

function getInjectedProvider(): EthereumProvider | null {
  if (typeof window === 'undefined') return null;
  return isEthereumProvider(window.ethereum) ? window.ethereum : null;
}

// Only a wallet id this app wrote is restored; anything else is discarded.
function readSavedWalletId(): string | null {
  try {
    const saved = localStorage.getItem(WALLET_SESSION_KEY);
    if (saved === null) return null;
    if (saved === INJECTED_WALLET_ID || RDNS_PATTERN.test(saved)) return saved.toLowerCase();
    localStorage.removeItem(WALLET_SESSION_KEY);
    return null;
  } catch {
    return null;
  }
}

function writeSavedWalletId(walletId: string | null) {
  try {
    if (walletId) localStorage.setItem(WALLET_SESSION_KEY, walletId);
    else localStorage.removeItem(WALLET_SESSION_KEY);
  } catch {
    // Ignore storage access failures (private mode, blocked storage).
  }
}

function isEthereumProvider(value: unknown): value is EthereumProvider {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.request === 'function' &&
    typeof candidate.on === 'function' &&
    typeof candidate.removeListener === 'function'
  );
}

// Validate an EIP-6963 announcement. Incomplete or malformed ones are ignored.
export function parseAnnouncement(detail: unknown): EIP6963ProviderDetail | null {
  if (typeof detail !== 'object' || detail === null) return null;
  const { info, provider } = detail as { info?: unknown; provider?: unknown };
  if (typeof info !== 'object' || info === null || !isEthereumProvider(provider)) return null;

  const { uuid, name, icon, rdns } = info as Record<string, unknown>;
  if (typeof uuid !== 'string' || uuid.trim() === '') return null;
  if (typeof name !== 'string' || name.trim() === '') return null;
  if (typeof rdns !== 'string' || !RDNS_PATTERN.test(rdns)) return null;

  return {
    info: {
      uuid,
      name: name.trim(),
      icon: typeof icon === 'string' && icon.startsWith('data:image/') ? icon : '',
      rdns: rdns.toLowerCase(),
    },
    provider,
  };
}

export function buildWalletOptions(
  discovered: EIP6963ProviderDetail[],
  injected: EthereumProvider | null
): WalletOption[] {
  const options: WalletOption[] = KNOWN_WALLETS.map((known) => {
    const match = discovered.find((w) => w.info.rdns === known.rdns);
    return {
      id: known.rdns,
      name: known.name,
      icon: match?.info.icon || null,
      installed: Boolean(match),
      installUrl: known.installUrl,
    };
  });

  const seen = new Set(options.map((option) => option.id));
  for (const wallet of discovered) {
    if (seen.has(wallet.info.rdns)) continue;
    seen.add(wallet.info.rdns);
    options.push({
      id: wallet.info.rdns,
      name: wallet.info.name,
      icon: wallet.info.icon || null,
      installed: true,
      installUrl: null,
    });
  }

  if (injected && !discovered.some((w) => w.provider === injected)) {
    options.push({
      id: INJECTED_WALLET_ID,
      name: INJECTED_WALLET_NAME,
      icon: null,
      installed: true,
      installUrl: null,
    });
  }

  return options;
}

type ResolvedWallet =
  | { ok: true; provider: EthereumProvider; name: string }
  | { ok: false; error: string };

// Map a wallet id to exactly one provider. Never substitutes another wallet.
function resolveWallet(
  walletId: string,
  discovered: EIP6963ProviderDetail[],
  injected: EthereumProvider | null
): ResolvedWallet {
  const id = walletId.trim().toLowerCase();

  if (id === INJECTED_WALLET_ID) {
    return injected
      ? { ok: true, provider: injected, name: INJECTED_WALLET_NAME }
      : { ok: false, error: NO_PROVIDER_MESSAGE };
  }

  const known = KNOWN_WALLETS.find((w) => w.rdns === id);
  const matches = discovered.filter((w) => w.info.rdns === id);
  const providers = Array.from(new Set(matches.map((w) => w.provider)));
  const name = known?.name ?? matches[0]?.info.name ?? 'This wallet';

  if (providers.length > 1) {
    return {
      ok: false,
      error: `More than one installed extension claims to be ${name}. Disable the duplicate extension, then try again.`,
    };
  }
  if (providers.length === 1) return { ok: true, provider: providers[0], name };

  if (known) {
    return { ok: false, error: `${known.name} is not installed. Install the extension, then refresh this page.` };
  }
  return { ok: false, error: `${name} is no longer available. Refresh the page and try again.` };
}

function parseAccounts(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((a): a is string => typeof a === 'string' && ADDRESS_PATTERN.test(a));
}

function parseChainId(value: unknown): number | null {
  let id: number;
  if (typeof value === 'number') id = value;
  else if (typeof value === 'string' && /^0x[0-9a-f]+$/i.test(value)) id = parseInt(value, 16);
  else if (typeof value === 'string' && /^\d+$/.test(value)) id = parseInt(value, 10);
  else return null;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function readChainId(eth: EthereumProvider): Promise<number> {
  const id = parseChainId(await eth.request({ method: 'eth_chainId' }));
  if (id === null) throw new Error('Wallet returned an invalid chain id');
  return id;
}

async function readAccounts(eth: EthereumProvider): Promise<string[]> {
  return parseAccounts(await eth.request({ method: 'eth_accounts' }));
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

// ─── Provider Component ─────────────────────────────────────────────
export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [connectingWallet, setConnectingWallet] = useState<string | null>(null);
  const [fullAddress, setFullAddress] = useState<string | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [discoveredWallets, setDiscoveredWallets] = useState<EIP6963ProviderDetail[]>([]);
  const [injectedProvider, setInjectedProvider] = useState<EthereumProvider | null>(null);
  const [connectedProvider, setConnectedProvider] = useState<EthereumProvider | null>(null);

  const discoveredWalletsRef = useRef<EIP6963ProviderDetail[]>([]);
  const activeProviderRef = useRef<EthereumProvider | null>(null);
  // Bumped whenever a session is published or retired; async results from
  // an older session are dropped.
  const sessionEpochRef = useRef(0);
  // Bumped whenever the displayed chain changes, so a late eth_chainId read
  // cannot overwrite a newer network.
  const chainEpochRef = useRef(0);
  // Bumped by every connect/disconnect; only the latest operation may publish.
  const operationRef = useRef(0);
  // Once the user connects or disconnects, startup restore never runs again.
  const userActedRef = useRef(false);
  const restoreInFlightRef = useRef(false);
  const pendingConnectRef = useRef<string | null>(null);

  const address = fullAddress ? shortenAddress(fullAddress) : null;
  // Display-only network label; falls back to DEFAULT_CHAIN_ID only when chainId is null.
  const network = chainIdToNetworkName(chainId ?? DEFAULT_CHAIN_ID);
  const hasWallet = discoveredWallets.length > 0 || injectedProvider !== null;
  const walletOptions = useMemo(
    () => buildWalletOptions(discoveredWallets, injectedProvider),
    [discoveredWallets, injectedProvider]
  );

  const publishSession = (eth: EthereumProvider, account: string, nextChainId: number, walletId: string) => {
    sessionEpochRef.current += 1;
    activeProviderRef.current = eth;
    setFullAddress(account);
    setIsConnected(true);
    setConnectedProvider(eth);
    chainEpochRef.current += 1;
    setChainId(nextChainId);
    writeSavedWalletId(walletId);
  };

  // The wallet locked, revoked access or disconnected. Keep listening to the
  // same provider so unlocking it resumes the session, but block writes now.
  const invalidateSession = () => {
    sessionEpochRef.current += 1;
    setIsConnected(false);
    setFullAddress(null);
    chainEpochRef.current += 1;
    setChainId(null);
  };

  // ── EIP-6963 discovery: ask wallets to announce themselves ────────
  const refreshWallets = useCallback(() => {
    if (typeof window === 'undefined') return;
    setInjectedProvider(getInjectedProvider());
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  }, []);

  useEffect(() => {
    const onAnnounce = (event: CustomEvent<EIP6963ProviderDetail>) => {
      const detail = parseAnnouncement(event.detail);
      if (!detail) return;
      setDiscoveredWallets((prev) => {
        // Repeated announcements of the same wallet are expected.
        if (prev.some((w) => w.info.uuid === detail.info.uuid || w.provider === detail.provider)) return prev;
        const next = [...prev, detail];
        discoveredWalletsRef.current = next;
        return next;
      });
    };

    window.addEventListener('eip6963:announceProvider', onAnnounce);
    refreshWallets();
    return () => window.removeEventListener('eip6963:announceProvider', onAnnounce);
  }, [refreshWallets]);

  // ── Restore a persisted session after wallets have announced ─────
  const tryRestoreSession = useCallback(async (isCancelled: () => boolean) => {
    if (userActedRef.current || restoreInFlightRef.current || activeProviderRef.current) return;

    // Only restore a wallet the user explicitly connected; never fall back to
    // whichever extension owns window.ethereum.
    const savedId = readSavedWalletId();
    if (!savedId) return;

    // A legacy provider has no stable identity across reloads. Restoring
    // "injected" would attach to whichever extension now owns window.ethereum.
    if (savedId === INJECTED_WALLET_ID) {
      writeSavedWalletId(null);
      return;
    }

    const resolved = resolveWallet(savedId, discoveredWalletsRef.current, getInjectedProvider());
    // The saved wallet may still announce later; try again then.
    if (!resolved.ok) return;

    const op = operationRef.current;
    restoreInFlightRef.current = true;
    try {
      const snapshot = await readSessionSnapshot(resolved.provider);
      if (isCancelled() || userActedRef.current || op !== operationRef.current) return;
      if (!snapshot) return;
      publishSession(resolved.provider, snapshot.account, snapshot.chainId, savedId);
    } catch {
      // The wallet is locked or unavailable; the user can connect manually.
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

    void restoreSession();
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
    const eth = connectedProvider;
    if (!eth) return;

    const isActive = () => activeProviderRef.current === eth;

    const applyChain = (epoch: number) => {
      const chainEpoch = chainEpochRef.current;
      void readChainId(eth)
        .then((id) => {
          if (isActive() && epoch === sessionEpochRef.current && chainEpoch === chainEpochRef.current) {
            chainEpochRef.current += 1;
            setChainId(id);
          }
        })
        .catch(() => {});
    };

    const handleAccountsChanged = (accounts: unknown) => {
      if (!isActive()) return;
      setWalletError(null);
      const accts = parseAccounts(accounts);
      if (accts.length === 0) {
        invalidateSession();
        return;
      }
      sessionEpochRef.current += 1;
      setFullAddress(accts[0]);
      setIsConnected(true);
      applyChain(sessionEpochRef.current);
    };

    const handleChainChanged = (newChainId: unknown) => {
      if (!isActive()) return;
      const id = parseChainId(newChainId);
      if (id !== null) {
        setWalletError(null);
        chainEpochRef.current += 1;
        setChainId(id);
      }
    };

    const handleDisconnect = () => {
      if (isActive()) invalidateSession();
    };

    eth.on('accountsChanged', handleAccountsChanged);
    eth.on('chainChanged', handleChainChanged);
    eth.on('disconnect', handleDisconnect);

    // Catch account/chain changes that happened between the connect-time
    // snapshot and these subscriptions.
    const epoch = sessionEpochRef.current;
    const chainEpoch = chainEpochRef.current;
    void readSessionSnapshot(eth)
      .then((snapshot) => {
        if (!isActive() || epoch !== sessionEpochRef.current) return;
        if (!snapshot) {
          invalidateSession();
          return;
        }
        setFullAddress(snapshot.account);
        setIsConnected(true);
        if (chainEpoch === chainEpochRef.current) {
          chainEpochRef.current += 1;
          setChainId(snapshot.chainId);
        }
      })
      .catch(() => {});

    return () => {
      eth.removeListener('accountsChanged', handleAccountsChanged);
      eth.removeListener('chainChanged', handleChainChanged);
      eth.removeListener('disconnect', handleDisconnect);
    };
  }, [connectedProvider]);

  // ── Connect Wallet ────────────────────────────────────────────────
  const connectWallet = useCallback(async (walletId: string) => {
    // A second click on the wallet that is already prompting is a no-op.
    if (pendingConnectRef.current === walletId) return;

    setWalletError(null);
    // Any explicit choice cancels a restore, including a wallet that is unavailable.
    userActedRef.current = true;
    const resolved = resolveWallet(walletId, discoveredWalletsRef.current, getInjectedProvider());
    if (!resolved.ok) {
      operationRef.current += 1;
      setWalletError(resolved.error);
      return;
    }

    // Invalidate any in-flight restore or older connect before prompting.
    const op = ++operationRef.current;
    const eth = resolved.provider;
    pendingConnectRef.current = walletId;
    setIsConnecting(true);
    setConnectingWallet(resolved.name);

    try {
      const accounts = parseAccounts(await eth.request({ method: 'eth_requestAccounts' }));
      if (op !== operationRef.current) return;
      if (accounts.length === 0) {
        setWalletError(CONNECTION_FAILED_MESSAGE);
        return;
      }

      const snapshot = await readSessionSnapshot(eth);
      if (op !== operationRef.current) return;
      if (!snapshot) {
        setWalletError(CONNECTION_FAILED_MESSAGE);
        return;
      }

      publishSession(eth, snapshot.account, snapshot.chainId, walletId.trim().toLowerCase());
      setWalletModalOpen(false);
    } catch (err) {
      if (op !== operationRef.current) return;
      // A failed attempt leaves the previous session (if any) untouched.
      setWalletError(getWalletErrorMessage(err));
    } finally {
      if (op === operationRef.current) {
        pendingConnectRef.current = null;
        setIsConnecting(false);
        setConnectingWallet(null);
      }
    }
  }, []);

  const clearWalletError = useCallback(() => {
    setWalletError(null);
  }, []);

  // Any explicit wallet row click is a user choice, including a wallet that is
  // not installed. That has to beat a restore that is still in flight.
  const cancelPendingRestore = useCallback(() => {
    userActedRef.current = true;
    operationRef.current += 1;
  }, []);

  // ── Disconnect ────────────────────────────────────────────────────
  const disconnectWallet = useCallback(() => {
    userActedRef.current = true;
    operationRef.current += 1;
    sessionEpochRef.current += 1;
    activeProviderRef.current = null;
    pendingConnectRef.current = null;
    setIsConnecting(false);
    setConnectingWallet(null);
    setIsConnected(false);
    setFullAddress(null);
    chainEpochRef.current += 1;
    setChainId(null);
    setConnectedProvider(null);
    setWalletError(null);
    writeSavedWalletId(null);
  }, []);

  const syncChainFromWallet = useCallback(
    async (eth: EthereumProvider, epoch: number): Promise<number | null> => {
      const chainEpoch = chainEpochRef.current;
      try {
        const actualChainId = parseChainId(await eth.request({ method: 'eth_chainId' }));
        if (
          actualChainId !== null &&
          activeProviderRef.current === eth &&
          epoch === sessionEpochRef.current &&
          chainEpoch === chainEpochRef.current
        ) {
          chainEpochRef.current += 1;
          setChainId(actualChainId);
        }
        return actualChainId;
      } catch {
        return null;
      }
    },
    []
  );

  // ── Switch Chain (by chainId) ─────────────────────────────────────
  const switchChainInternal = useCallback(
    async (targetChainId: number) => {
      setWalletError(null);

      const eth = connectedProvider;
      if (!isConnected || !eth || activeProviderRef.current !== eth) {
        const walletAvailable =
          discoveredWalletsRef.current.length > 0 || getInjectedProvider() !== null;
        setWalletError(
          walletAvailable ? WALLET_MESSAGES.noConnectedWallet : WALLET_MESSAGES.noWalletSwitch
        );
        return;
      }

      const chain = SUPPORTED_CHAINS[targetChainId];
      if (!chain) {
        setWalletError(WALLET_MESSAGES.unsupportedNetwork);
        return;
      }

      const epoch = sessionEpochRef.current;
      const isCurrentSession = () =>
        activeProviderRef.current === eth && epoch === sessionEpochRef.current;
      const hexChainId = `0x${targetChainId.toString(16)}`;

      try {
        await eth.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: hexChainId }],
        });
        if (!isCurrentSession()) return;

        const actualChainId = await syncChainFromWallet(eth, epoch);
        if (!isCurrentSession()) return;
        if (actualChainId === null) {
          setWalletError(WALLET_MESSAGES.chainVerifyFailed);
        } else if (actualChainId !== targetChainId) {
          setWalletError(WALLET_MESSAGES.switchMismatch(chain.shortName));
        }
      } catch (switchError: unknown) {
        if (!isCurrentSession()) return;
        const { code, message } = getWalletErrorDetails(switchError);

        if (code === 4001) {
          setWalletError(WALLET_MESSAGES.switchRejected);
          return;
        }

        if (code === -32002) {
          setWalletError(WALLET_MESSAGES.switchPending);
          return;
        }

        // Chain not added — try adding it, then verify or switch explicitly
        if (code === 4902) {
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
          } catch (addError: unknown) {
            if (!isCurrentSession()) return;
            const addErr = getWalletErrorDetails(addError);
            if (addErr.code === 4001) {
              setWalletError(WALLET_MESSAGES.addRejected(chain.shortName));
            } else {
              setWalletError(addErr.message || WALLET_MESSAGES.addFailed(chain.shortName));
            }
            return;
          }

          if (!isCurrentSession()) return;
          // Adding a chain does not guarantee the wallet switched to it
          let actualChainId = await syncChainFromWallet(eth, epoch);
          if (!isCurrentSession()) return;
          if (actualChainId !== targetChainId) {
            try {
              await eth.request({
                method: 'wallet_switchEthereumChain',
                params: [{ chainId: hexChainId }],
              });
              if (!isCurrentSession()) return;
              actualChainId = await syncChainFromWallet(eth, epoch);
              if (!isCurrentSession()) return;
            } catch (postAddSwitchError: unknown) {
              if (!isCurrentSession()) return;
              const postErr = getWalletErrorDetails(postAddSwitchError);
              await syncChainFromWallet(eth, epoch);
              if (!isCurrentSession()) return;
              if (postErr.code === 4001) {
                setWalletError(WALLET_MESSAGES.addSwitchRejected(chain.shortName));
              } else {
                setWalletError(postErr.message || WALLET_MESSAGES.addedNotSwitched(chain.shortName));
              }
              return;
            }
          }

          if (actualChainId === null) {
            setWalletError(WALLET_MESSAGES.chainVerifyFailed);
          } else if (actualChainId !== targetChainId) {
            setWalletError(WALLET_MESSAGES.addedNotSwitched(chain.shortName));
          }
          return;
        }

        setWalletError(message || WALLET_MESSAGES.switchFailed);
      }
    },
    [connectedProvider, isConnected, syncChainFromWallet]
  );

  // ── Switch Network (by name — for navbar dropdown) ────────────────
  const switchNetwork = useCallback(
    (newNetwork: string) => {
      const targetChainId = networkNameToChainId(newNetwork);
      if (targetChainId === null) {
        setWalletError(WALLET_MESSAGES.unsupportedNetwork);
        return;
      }
      void switchChainInternal(targetChainId);
    },
    [switchChainInternal]
  );

  const switchChain = useCallback(
    async (targetChainId: number) => {
      await switchChainInternal(targetChainId);
    },
    [switchChainInternal]
  );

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
          walletOptions,
          setWalletModalOpen,
          refreshWallets,
          connectWallet,
          disconnectWallet,
          cancelPendingRestore,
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
          walletOptions,
          refreshWallets,
          connectWallet,
          disconnectWallet,
          cancelPendingRestore,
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
