import { vi } from 'vitest';
import type { EIP6963ProviderInfo, EthereumProvider } from '@/context/WalletContext';

type Handler = (...args: unknown[]) => void;
type RequestArgs = { method: string; params?: unknown[] };
type Override = (params?: unknown[]) => unknown;

export const ACCOUNT_A = '0x' + 'a'.repeat(40);
export const ACCOUNT_B = '0x' + 'b'.repeat(40);
export const ACCOUNT_C = '0x' + 'c'.repeat(40);
export const SEPOLIA = '0xaa36a7'; // 11155111
export const LOCALHOST = '0x7a69'; // 31337
export const TX_HASH = '0x' + '1'.repeat(64);

/** ABI-encoded uint256 for a whole number of 18-decimal tokens. */
export function encodeTokens(amount: number): string {
  return '0x' + BigInt(amount * 1e18).toString(16).padStart(64, '0');
}

export interface MockProviderOptions {
  accounts?: unknown;
  chainId?: unknown;
  /** Already authorized for this site, so eth_accounts returns accounts without a prompt. */
  authorized?: boolean;
}

/** A scriptable EIP-1193 provider. Override any RPC method with `respond`. */
export class MockProvider implements EthereumProvider {
  accounts: unknown;
  chainId: unknown;
  authorized: boolean;
  private listeners = new Map<string, Set<Handler>>();
  private overrides = new Map<string, Override>();

  constructor({ accounts = [ACCOUNT_A], chainId = SEPOLIA, authorized = false }: MockProviderOptions = {}) {
    this.accounts = accounts;
    this.chainId = chainId;
    this.authorized = authorized;
  }

  request = vi.fn(async ({ method, params }: RequestArgs): Promise<unknown> => {
    const override = this.overrides.get(method);
    if (override) return override(params);

    switch (method) {
      case 'eth_requestAccounts':
        this.authorized = true;
        return this.accounts;
      case 'eth_accounts':
        return this.authorized ? this.accounts : [];
      case 'eth_chainId':
        return this.chainId;
      case 'wallet_switchEthereumChain':
        this.chainId = (params?.[0] as { chainId: string }).chainId;
        return null;
      case 'eth_sendTransaction':
        return TX_HASH;
      case 'eth_getTransactionReceipt':
        return { status: '0x1' };
      case 'eth_call':
        return '0x' + '0'.repeat(64);
      default:
        throw new Error(`Unsupported method ${method}`);
    }
  });

  on = vi.fn((event: string, handler: Handler) => {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(handler);
  });

  removeListener = vi.fn((event: string, handler: Handler) => {
    this.listeners.get(event)?.delete(handler);
  });

  respond(method: string, handler: Override) {
    this.overrides.set(method, handler);
    return this;
  }

  emit(event: string, ...args: unknown[]) {
    for (const handler of [...(this.listeners.get(event) ?? [])]) handler(...args);
  }

  listenerCount(event?: string): number {
    if (event) return this.listeners.get(event)?.size ?? 0;
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }

  callsTo(method: string) {
    return this.request.mock.calls.filter(([args]) => args.method === method);
  }
}

export function deferred<T = unknown>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const announcers = new Set<() => void>();

/**
 * Announce `provider` over EIP-6963 now and again on every
 * `eip6963:requestProvider`, like a real extension does.
 */
export function announceWallet<P extends EthereumProvider>(
  provider: P,
  info: Partial<EIP6963ProviderInfo> & { rdns: string; name: string }
): P {
  const detail = {
    info: { uuid: info.uuid ?? `uuid-${info.rdns}`, icon: info.icon ?? 'data:image/svg+xml,%3Csvg%2F%3E', ...info },
    provider,
  };
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
  window.addEventListener('eip6963:requestProvider', announce);
  announcers.add(announce);
  announce();
  return provider;
}

export function resetMockWallets() {
  if (typeof window === 'undefined') return;
  for (const announce of announcers) window.removeEventListener('eip6963:requestProvider', announce);
  announcers.clear();
}

export const METAMASK = { rdns: 'io.metamask', name: 'MetaMask' };
export const COINBASE = { rdns: 'com.coinbase.wallet', name: 'Coinbase Wallet' };
export const RAINBOW = { rdns: 'me.rainbow', name: 'Rainbow' };
export const RABBY = { rdns: 'io.rabby', name: 'Rabby Wallet' };
export const PHANTOM = { rdns: 'app.phantom', name: 'Phantom' };

/** Wait long enough for the startup restore window (200 ms) to pass. */
export const settle = (ms = 350) => new Promise((resolve) => setTimeout(resolve, ms));
