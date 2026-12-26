import type { NavLink, Feature, Step, Stat } from '@/types';

// ─── Navigation ─────────────────────────────────────────────────

export const NAV_LINKS: NavLink[] = [
  { label: 'Features', href: '#features' },
  { label: 'How It Works', href: '#how-it-works' },
  { label: 'Stats', href: '#stats' },
  {
    label: 'Docs',
    href: 'https://github.com/StabilityNexus/Windmill-EVM-Contracts',
    external: true,
  },
];

// ─── Features ───────────────────────────────────────────────────

export const FEATURES: Feature[] = [
  {
    title: 'Dynamic Price Curves',
    description:
      'Order prices adjust over time using configurable slopes. Buy orders decrease while sell orders increase, creating natural market convergence.',
    icon: 'curve',
  },
  {
    title: 'Keeper Network',
    description:
      'Autonomous keepers scan and match compatible orders using an efficient O(N log N) two-pointer sweep algorithm for optimal execution.',
    icon: 'network',
  },
  {
    title: 'Multi-Chain Support',
    description:
      'Deploy across Ethereum, Ethereum Classic, Polygon, BSC, and Base with pre-configured RPC endpoints and contract verification.',
    icon: 'chain',
  },
  {
    title: 'Transparent Fees',
    description:
      'A flat 0.1% keeper fee per matched order. No hidden costs, no front-running — everything is settled atomically on-chain.',
    icon: 'fee',
  },
];

// ─── How It Works ───────────────────────────────────────────────

export const STEPS: Step[] = [
  {
    number: 1,
    title: 'Create an Order',
    description:
      'Define your token pair, amount, starting price, and price slope to control how your order adjusts over time.',
  },
  {
    number: 2,
    title: 'Price Discovery',
    description:
      'Your order price dynamically moves along its configured curve, naturally converging with counterparty orders.',
  },
  {
    number: 3,
    title: 'Keeper Matching',
    description:
      'Autonomous keepers continuously scan for compatible buy and sell orders where buy price meets or exceeds sell price.',
  },
  {
    number: 4,
    title: 'On-Chain Settlement',
    description:
      'Matched orders are settled atomically on-chain. Tokens are exchanged at the settlement price with transparent keeper fees.',
  },
];

// ─── Stats ──────────────────────────────────────────────────────

export const STATS: Stat[] = [
  {
    label: 'Supported Chains',
    value: '6+',
    icon: 'chain',
    bgClass: 'bg-[#F0FDF4]',
    textClass: 'text-[#16A34A]',
  },
  {
    label: 'Matching Algorithm',
    value: 'O(N log N)',
    icon: 'trades',
    bgClass: 'bg-[#EFF6FF]',
    textClass: 'text-[#2563EB]',
  },
  {
    label: 'Keeper Fee',
    value: '0.1%',
    icon: 'fee',
    bgClass: 'bg-[#FAF5FF]',
    textClass: 'text-[#9333EA]',
  },
  {
    label: 'On-Chain Settlement',
    value: '100%',
    icon: 'uptime',
    bgClass: 'bg-[#FFFBEB]',
    textClass: 'text-[#D97706]',
  },
];

export const ORDER_MESSAGES = {
  invalidExpiry: 'Expiry must be in the future',
} as const;

// ─── Wallet Messages ────────────────────────────────────────────

export const WALLET_MESSAGES = {
  noWalletSwitch:
    'No Web3 wallet detected. Please install a wallet extension to switch networks.',
  noConnectedWallet:
    'No wallet connected. Please connect a wallet to switch networks.',
  switchRejected: 'Network switch was rejected in your wallet.',
  switchPending:
    'A network switch request is already pending. Please check your wallet extension.',
  switchFailed: 'Failed to switch network. Please try again.',
  chainVerifyFailed:
    'Could not confirm the active wallet network. Please check your wallet.',
  switchMismatch: (networkName: string) =>
    `Wallet did not switch to ${networkName}. Please switch networks in your wallet.`,
  addRejected: (networkName: string) =>
    `Adding ${networkName} network was rejected in your wallet.`,
  addFailed: (networkName: string) =>
    `Failed to add ${networkName} network to your wallet.`,
  addSwitchRejected: (networkName: string) =>
    `${networkName} was added, but switching to it was rejected in your wallet.`,
  addedNotSwitched: (networkName: string) =>
    `${networkName} was added, but your wallet did not switch to it. Please switch to ${networkName} manually.`,
  unsupportedNetwork: 'The selected network is not supported.',
  dismissError: 'Dismiss error',
} as const;

