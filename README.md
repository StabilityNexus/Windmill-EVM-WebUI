<!-- Don't delete it -->
<div name="readme-top"></div>

<!-- Organization Logo -->
<div align="center" style="display: flex; align-items: center; justify-content: center; gap: 16px;">
  <img alt="Windmill" src="public/windmill-logo.svg" width="120">
  <img alt="Stability Nexus" src="public/stability.svg" width="175">
</div>

&nbsp;

<div align="center">

[![Static Badge](https://img.shields.io/badge/Stability_Nexus-Windmill_Exchange_WebUI-228B22?style=for-the-badge&labelColor=FFC517)](https://stability.nexus/)

</div>

<!-- Organization/Project Social Handles -->
<p align="center">
<!-- Telegram -->
<a href="https://t.me/StabilityNexus">
<img src="https://img.shields.io/badge/Telegram-black?style=flat&logo=telegram&logoColor=white&logoSize=auto&color=24A1DE" alt="Telegram Badge"/></a>
&nbsp;&nbsp;
<!-- X (formerly Twitter) -->
<a href="https://x.com/StabilityNexus">
<img src="https://img.shields.io/twitter/follow/StabilityNexus" alt="X (formerly Twitter) Badge"/></a>
&nbsp;&nbsp;
<!-- Discord -->
<a href="https://discord.gg/YzDKeEfWtS">
<img src="https://img.shields.io/discord/995968619034984528?style=flat&logo=discord&logoColor=white&logoSize=auto&label=Discord&labelColor=5865F2&color=57F287" alt="Discord Badge"/></a>
&nbsp;&nbsp;
<!-- OpenSSF Scorecard -->
<a href="https://securityscorecards.dev/viewer/?uri=github.com/StabilityNexus/Windmill-EVM-WebUI">
<img src="https://api.securityscorecards.dev/projects/github.com/StabilityNexus/Windmill-EVM-WebUI/badge" alt="OpenSSF Scorecard"/></a>
</p>

---

<div align="center">
<h1>Windmill Exchange</h1>
</div>

**Windmill Exchange** is a decentralized on-chain order matching engine with configurable dynamic pricing curves and autonomous keeper matching. It brings an auction-house model to EVM chains, where buy and sell orders are continuously matched by keeper bots rather than by a central limit order book.

---

## 🚀 Features

- **Auction-based matching**: buy and sell orders are matched continuously by keepers, not through a traditional order book.
- **Dynamic pricing curves**: configurable price curves (`PriceCurve.sol`) adapt to market conditions for each trading pair.
- **Autonomous keeps**: an off-chain keeper bot monitors protocol state and executes settlement transactions safely (`DRY_RUN` and confirmation controls included).
- **Multi-network support**: Ethereum, Polygon, Base, BNB Smart Chain and more.
- **Wallet-first UI**: connects to MetaMask and other Web3 wallets, with in-app network switching.
- **Live statistics**: real-time stats and market views powered by an indexed subgraph.
- **Transparent infrastructure**: every match, fill and repricing event is settled on-chain and verifiable in the explorer.

---

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js (App Router), React, TypeScript |
| Styling | Tailwind CSS |
| UI Components | Custom glassmorphism components + shadcn-style primitives |
| Blockchain | Wagmi, Ethers.js, Web3 wallets (MetaMask, WalletConnect, etc.) |
| Smart Contracts | [Windmill-EVM-Contracts](https://github.com/StabilityNexus/Windmill-EVM-Contracts) (Solidity + Foundry) |
| Keepers | [Windmill-EVM-Keeper](https://github.com/StabilityNexus/Windmill-EVM-Keeper) (Node.js + Ethers.js) |
| Indexing | The Graph subgraph (`subgraph/`) |

---

## ▶️ Getting Started

### Prerequisites

- **Node.js 20+** and npm
- A Web3 wallet (e.g. MetaMask) to connect

### Installation

```bash
# 1. Clone the repository
git clone https://github.com/StabilityNexus/Windmill-EVM-WebUI.git
cd Windmill-EVM-WebUI

# 2. Install dependencies
npm install
```

### Run the development server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### Support requests

The support form opens a prefilled email draft addressed to AOSSIE at
`aossie.oss@gmail.com`, as listed on [AOSSIE's website](https://aossie.org/en).
Users send the draft from their email app. If no app opens, the address is also
shown on the form so they can copy their message into webmail.
The form keeps entered details and does not claim delivery or a response time.
No email API keys, external delivery service, Redis, or application rate limit
are required.

### Build, lint and type-check

```bash
npm run build      # production build
npm run lint       # ESLint
npm test           # unit tests
npx tsc --noEmit   # TypeScript type-check
```
Access the application at [http://localhost:3000](http://localhost:3000).

### Build for Production

### Test

```bash
npm test
```

### Price encoding migration

Mixed-decimal pairs use decimal-aware RAY prices. Before enabling automatic matching on an existing
deployment, cancel its legacy mixed-decimal orders and set
`NEXT_PUBLIC_PRICE_ENCODING_V2_DEPLOYMENTS` to a JSON map from each deployment to the first order ID
created with the corrected encoding, for example
`{"11155111:0xlowercasecontractaddress": 1}`. Until a chain-and-contract entry is configured, the
dashboard blocks new mixed-decimal orders and keeps automatic matching paused for existing ones.
Equal-decimal pairs are unaffected.

Only enable a deployment that includes the settlement fix from
[Windmill-EVM-Contracts#37](https://github.com/StabilityNexus/Windmill-EVM-Contracts/pull/37). The current
default Sepolia contract, `0x96dce657ba9bd3db2533bbee0b2e2dbf334232d2`, does not, so the dashboard keeps its
mixed-decimal orders paused even if it is listed. Once a new contract is deployed, set its address in
`NEXT_PUBLIC_CONTRACT_ADDRESS_SEPOLIA` and add an entry for it. Both are read at build time, so the GitHub
Pages workflow needs them too.

---

## 📁 Project Structure

```text
.
├── app/                    # Next.js App Router pages + metadata
│   ├── dashboard/          # Connected-user dashboard
│   ├── how-it-works/       # Protocol explainer
│   ├── stats/              # Live protocol statistics
│   ├── keepers/            # Keeper network overview
│   ├── support/            # Help & support
│   ├── docs/               # Documentation
│   ├── layout.tsx          # Root layout (metadata, theme, fonts)
│   └── globals.css         # Global design system
├── components/
│   ├── layout/             # Navbar, Footer
│   └── landing/            # Landing sections
├── context/                # Wallet provider (Wagmi)
├── hooks/                  # Shared React hooks
├── lib/                    # Utilities and helpers
├── types/                  # Shared TypeScript types
├── subgraph/               # The Graph indexing definitions
├── public/                 # Static assets and logos
├── brand/                  # Project branding assets (logo, palette, typography)
└── next.config.ts          # Next.js configuration
```

---

## 🤝 Contributing

We welcome contributions of all kinds! Please read our [CONTRIBUTING.md](CONTRIBUTING.md) first — it explains the mandatory Discord workflow and our AI-use disclosure policy.

---

## 🌐 Deployment

The repo ships with a GitHub Actions workflow (`.github/workflows/nextjs.yml`) that builds and deploys the static export to **GitHub Pages** on every push to `main`.

---

## 🙌 Thanks to All Contributors

Thanks for spending your time helping Windmill Exchange grow. Keep rocking!

[![Contributors](https://contrib.rocks/image?repo=StabilityNexus/Windmill-EVM-WebUI)](https://github.com/StabilityNexus/Windmill-EVM-WebUI/graphs/contributors)

© Stability Nexus
