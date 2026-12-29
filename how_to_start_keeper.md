# How to Start the Windmill Keeper

This guide walks a new user from zero to running the local **Windmill-EVM-Keeper** and controlling it from the **Windmill WebUI** (`/keepers` → **Run a Keeper**).

---

## Prerequisites

- **Node.js 20+** and **npm** installed (check with `node -v` and `npm -v`)
- **Git** installed (check with `git --version`)
- A terminal (Command Prompt or PowerShell on Windows, or Terminal on macOS/Linux)
- *(Only for live on-chain matching)* A wallet **private key** funded with gas and the deployed `WindmillExchange` contract address

---

## 1. Clone both repositories side by side

Keep both repos inside the **same parent folder** so the local bridge server detects `Windmill-EVM-Keeper` automatically:

```text
your-folder/
├── Windmill-EVM-WebUI/
└── Windmill-EVM-Keeper/
```

```bash
git clone https://github.com/StabilityNexus/Windmill-EVM-WebUI.git
git clone https://github.com/StabilityNexus/Windmill-EVM-Keeper.git
```

*(If `Windmill-EVM-Keeper` is stored in a different location, set `KEEPER_DIR` before starting the bridge — see [Environment Overrides](#optional-environment-overrides) below.)*

---

## 2. Install dependencies in both repos

**In `Windmill-EVM-Keeper`:**
```bash
cd Windmill-EVM-Keeper
npm ci
```

**In `Windmill-EVM-WebUI`:**
```bash
cd ../Windmill-EVM-WebUI
npm ci
```

> **Windows note:** Always put `cd` before a folder path; in Command Prompt, use `cd /d` to switch drives as well.

---

## 3. Configure `Windmill-EVM-Keeper/.env`

Inside **`Windmill-EVM-Keeper`**, copy `.env.example` to `.env`:

- **macOS / Linux:**
  ```bash
  cd ../Windmill-EVM-Keeper
  cp .env.example .env
  ```
- **Windows (Command Prompt or PowerShell):**
  ```bat
  cd ..\Windmill-EVM-Keeper
  copy .env.example .env
  ```

Open `Windmill-EVM-Keeper/.env` and choose **one** mode:

### Option A: Safe test mode (recommended first — no private key or funds needed)
Use this to verify the bridge, WebUI connection, and live log streaming without sending transactions:

```env
KEEPER_STRATEGY=noop
RPC_URL=https://sepolia.base.org
EXPECTED_CHAIN_ID=84532
KEEPER_INTERVAL_MS=5000
DRY_RUN=true
LOG_LEVEL=info
```

### Option B: Live matching mode (`windmill` strategy)
Use this to scan and match real orders on-chain:

```env
KEEPER_STRATEGY=windmill
RPC_URL=https://sepolia.base.org
EXPECTED_CHAIN_ID=84532
PRIVATE_KEY=<your-keeper-wallet-private-key>
CONTRACT_ADDRESS=<deployed-windmill-exchange-address>
KEEPER_INTERVAL_MS=15000
DRY_RUN=false
LOG_LEVEL=info
```

> **Security:** Never commit `.env` to Git, and never share or paste your real `PRIVATE_KEY`.

---

## 4. Start the local keeper bridge server

Open a terminal inside **`Windmill-EVM-WebUI`** (not `Windmill-EVM-Keeper`) and run:

```bash
npm run keeper:server
```

You should see:

```text
[keeper-server] Listening on http://127.0.0.1:4310/api/keeper
[keeper-server] Keeper repo: .../Windmill-EVM-Keeper (found)
```

**Keep this terminal open** while using the keeper controls in the browser.

### Optional environment overrides

- **Custom keeper folder:**
  - macOS / Linux: `KEEPER_DIR=/path/to/Windmill-EVM-Keeper npm run keeper:server`
  - Windows PowerShell: `$env:KEEPER_DIR="C:\path\to\Windmill-EVM-Keeper"; npm run keeper:server`
  - Windows Command Prompt:
    ```bat
    set "KEEPER_DIR=C:\path\to\Windmill-EVM-Keeper"
    npm run keeper:server
    ```
- **Custom port (if `4310` is busy):**
  - macOS / Linux: `KEEPER_SERVER_PORT=4311 npm run keeper:server`
  - Windows PowerShell: `$env:KEEPER_SERVER_PORT="4311"; npm run keeper:server`
  - Windows Command Prompt:
    ```bat
    set "KEEPER_SERVER_PORT=4311"
    npm run keeper:server
    ```
  - Also set `NEXT_PUBLIC_KEEPER_API_URL=http://127.0.0.1:4311/api/keeper` in `Windmill-EVM-WebUI/.env.local` and restart the WebUI.

---

## 5. Open the WebUI and connect

Use **either**:
- **Local WebUI:** Open a **second** terminal inside `Windmill-EVM-WebUI`, run `npm run dev`, and open `http://localhost:3000/keepers`.
- **Live site / Vercel preview:** Open `<site-url>/keepers` in Chrome, Brave, or Edge.

Then:
1. Click the **Run a Keeper** tab.
   - Before connecting, the controls stay visible in an inactive/muted state with the **Server Required** badge.
2. Click **Check Connection** inside the amber banner.
   - If the browser prompts for **Local network access**, click **Allow**.
   - The badge switches to **Stopped**, the controls turn active/dark, and you will see **Bridge connected on port 4310**.
3. *(Optional)* Check **Dry Run** to force `--dry-run` mode regardless of `.env`.
4. Click **Start Keeper Bot**.
   - The status changes to **Running** with the process `PID` and uptime counter.
   - Real `[stdout]` / `[stderr]` logs from `Windmill-EVM-Keeper` stream into the log viewer.
5. Click **Stop Keeper Bot** when you are done.

---

## Optional: Run the keeper directly via CLI (without the WebUI)

Inside `Windmill-EVM-Keeper`:

```bash
npm run start:dry-run   # simulation only, no transactions
npm run start:once      # single cycle test
npm run start           # continuous daemon
```

---

## Common Beginner Mistakes & How to Fix Them

| Mistake | What you'll see | How to fix it |
| :--- | :--- | :--- |
| Running `npm run keeper:server` inside `Windmill-EVM-Keeper` | `Missing script: "keeper:server"` | Run it inside **`Windmill-EVM-WebUI`**, not `Windmill-EVM-Keeper`. |
| Running only `npm run dev` without the bridge | **Server Required** badge, controls stay muted | `npm run dev` only serves the UI (port `3000`). Run `npm run keeper:server` in a second terminal for port `4310`. |
| Closing the bridge terminal | Controls fail or disconnect | Keep the `npm run keeper:server` terminal open while controlling the keeper. |
| Forgetting `cd` before a folder path on Windows | `... is not recognized as the name of a cmdlet` (PowerShell) or `... is not recognized as an internal or external command` (Command Prompt) | Use `cd "C:\path\to\Windmill-EVM-WebUI"`. |
| Using `cp` or `Copy-Item` in Command Prompt | `'cp' is not recognized as an internal or external command` | Use `copy .env.example .env`. |
| Missing `Windmill-EVM-Keeper/.env` (or wrong RPC) | Keeper exits immediately with `ECONNREFUSED 127.0.0.1:8545` | Create `.env` inside `Windmill-EVM-Keeper` (Step 3) and set a valid `RPC_URL` like `https://sepolia.base.org`. |
| Putting `.env` inside `Windmill-EVM-WebUI` instead of `Windmill-EVM-Keeper` | Keeper still uses default `noop` + `127.0.0.1:8545` | Keeper config belongs in **`Windmill-EVM-Keeper/.env`**, not in WebUI. |
| Using `KEEPER_STRATEGY=windmill` without `PRIVATE_KEY` or `CONTRACT_ADDRESS` | `[keeper] fatal -> Strategy "windmill" requires ...` | Either fill both values in `.env`, or switch to `KEEPER_STRATEGY=noop` for safe testing. |
| `RPC_URL` doesn't match `EXPECTED_CHAIN_ID` | `Chain ID mismatch. Expected ..., got ...` | Match them (for example Base Sepolia uses `https://sepolia.base.org` and `84532`). |
| Forgetting to run `npm ci` in `Windmill-EVM-Keeper` | `ERR_MODULE_NOT_FOUND` (e.g. `dotenv` or `ethers`) | Run `npm ci` inside `Windmill-EVM-Keeper`. |
| Cloning `Windmill-EVM-Keeper` somewhere else | `Windmill-EVM-Keeper repo not found next to WebUI` | Move it next to `Windmill-EVM-WebUI`, or set `KEEPER_DIR` before running `npm run keeper:server`. |
| Blocking the browser's Local Network Access prompt on an HTTPS preview/live site | **Check Connection** stays disconnected | Click **Allow** on the prompt (or site permissions → Local network access → Allow), or test on `http://localhost:3000/keepers`. |
| Port `4310` already in use | `EADDRINUSE: address already in use 127.0.0.1:4310` | Stop the old bridge (`Ctrl+C`), or set `KEEPER_SERVER_PORT` to another port (see [Optional environment overrides](#optional-environment-overrides)). |
| Node.js version older than 20 | Syntax or module errors when starting | Upgrade Node.js to **20+** and re-run `npm ci`. |
