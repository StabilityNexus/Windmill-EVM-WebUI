import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEBUI_ROOT = path.resolve(__dirname, '..');

const HOST = process.env.KEEPER_SERVER_HOST || '127.0.0.1';
const PORT = Number(process.env.KEEPER_SERVER_PORT || process.env.PORT || 4310);
const MAX_LOG_LINES = 200;
const MAX_BODY_BYTES = 64 * 1024;

/**
 * Resolve the local Windmill-EVM-Keeper directory.
 * Checks KEEPER_DIR first, then sibling directories next to Windmill-EVM-WebUI.
 */
function resolveKeeperDir() {
  const candidates = [
    process.env.KEEPER_DIR ? path.resolve(process.env.KEEPER_DIR) : null,
    path.resolve(WEBUI_ROOT, '..', 'Windmill-EVM-Keeper'),
    path.resolve(WEBUI_ROOT, '..', 'Windmill-EVM-Keeper2'),
  ].filter(Boolean);

  for (const dir of candidates) {
    const entry = path.join(dir, 'src', 'index.js');
    if (fs.existsSync(entry)) {
      return { dir, entry, available: true };
    }
  }

  const fallbackDir = candidates[0] || path.resolve(WEBUI_ROOT, '..', 'Windmill-EVM-Keeper');
  return { dir: fallbackDir, entry: path.join(fallbackDir, 'src', 'index.js'), available: false };
}

/** @type {{ process: import('node:child_process').ChildProcess | null; pid: number | null; running: boolean; startedAt: string | null; logs: string[]; mode: string | null }} */
const state = {
  process: null,
  pid: null,
  running: false,
  startedAt: null,
  logs: [],
  mode: null,
};

function pushLog(line) {
  const timestamp = new Date().toISOString().slice(11, 19);
  state.logs.push(`[${timestamp}] ${line}`);
  if (state.logs.length > MAX_LOG_LINES) {
    state.logs.splice(0, state.logs.length - MAX_LOG_LINES);
  }
}

function getAllowedOrigin(origin) {
  if (!origin) return '*';

  const extraOrigins = (process.env.KEEPER_ALLOWED_ORIGINS || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  if (extraOrigins.includes(origin)) return origin;

  try {
    const parsed = new URL(origin);
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      return origin;
    }
    if (parsed.hostname === 'stabilitynexus.github.io' || parsed.hostname.endsWith('.vercel.app')) {
      return origin;
    }
  } catch {
    return null;
  }

  return null;
}

function setCorsHeaders(req, res) {
  const allowedOrigin = getAllowedOrigin(req.headers.origin);
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

function sendJson(req, res, statusCode, payload) {
  setCorsHeaders(req, res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let bytes = 0;

    req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      raw += chunk.toString('utf8');
    });

    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });

    req.on('error', reject);
  });
}

function buildStatusPayload() {
  const keeperLocation = resolveKeeperDir();
  return {
    ok: true,
    running: state.running,
    pid: state.pid,
    startedAt: state.startedAt,
    mode: state.mode,
    port: PORT,
    keeperDir: keeperLocation.dir,
    keeperAvailable: keeperLocation.available,
    logs: state.logs,
  };
}

function stopKeeperProcess(reason = 'Keeper stopped by user') {
  if (!state.process) {
    state.running = false;
    state.pid = null;
    state.mode = null;
    return false;
  }

  const proc = state.process;
  state.process = null;
  state.running = false;
  state.pid = null;
  state.mode = null;

  try {
    proc.kill('SIGTERM');
  } catch {
    // Process may already have exited.
  }

  pushLog(`[api] ${reason}`);
  return true;
}

async function handleMatchAction(req, res, body) {
  const { buyOrderId, sellOrderId } = body;
  if (!buyOrderId || !sellOrderId) {
    sendJson(req, res, 400, { ok: false, error: 'Missing buyOrderId or sellOrderId' });
    return;
  }

  const privateKey = process.env.KEEPER_PRIVATE_KEY || process.env.PRIVATE_KEY;
  if (!privateKey) {
    sendJson(req, res, 400, {
      ok: false,
      error: 'KEEPER_PRIVATE_KEY or PRIVATE_KEY is not set on the local keeper server.',
    });
    return;
  }

  const rpcUrl =
    body.rpcUrl ||
    process.env.NEXT_PUBLIC_RPC_URL ||
    process.env.RPC_URL ||
    'http://127.0.0.1:8545';
  const contractAddress =
    body.contractAddress ||
    process.env.NEXT_PUBLIC_CONTRACT_ADDRESS_LOCAL ||
    process.env.CONTRACT_ADDRESS;

  if (!contractAddress) {
    sendJson(req, res, 400, { ok: false, error: 'Missing contractAddress' });
    return;
  }

  try {
    const { ethers } = await import('ethers');
    const provider = new ethers.JsonRpcProvider(rpcUrl);
    const signer = new ethers.Wallet(privateKey, provider);
    const abi = [
      'function matchOrders(uint256 buyOrderId, uint256 sellOrderId, uint256 deadline) external',
    ];
    const contract = new ethers.Contract(contractAddress, abi, signer);
    const deadline = Math.floor(Date.now() / 1000) + 3600;

    pushLog(`[api] Match requested: Buy #${buyOrderId} ↔ Sell #${sellOrderId}`);

    let tx;
    try {
      tx = await contract.matchOrders(buyOrderId, sellOrderId, deadline);
    } catch {
      tx = await contract.matchOrders(buyOrderId, sellOrderId, deadline, { gasLimit: BigInt(800000) });
    }
    const receipt = await tx.wait();
    const txHash = receipt?.hash || tx.hash;

    pushLog(`[api] Match settled: Buy #${buyOrderId} ↔ Sell #${sellOrderId} (tx: ${txHash})`);
    sendJson(req, res, 200, { ok: true, txHash, buyOrderId, sellOrderId });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    pushLog(`[api] Match error for Buy #${buyOrderId} ↔ Sell #${sellOrderId}: ${msg}`);
    sendJson(req, res, 500, { ok: false, error: msg });
  }
}

async function handleStartAction(req, res, body) {
  if (state.running && state.process) {
    sendJson(req, res, 409, {
      ok: false,
      error: 'Keeper is already running.',
      pid: state.pid,
    });
    return;
  }

  const keeperLocation = resolveKeeperDir();
  if (!keeperLocation.available) {
    const message = `Windmill-EVM-Keeper not found at ${keeperLocation.dir}. Clone it next to Windmill-EVM-WebUI or set KEEPER_DIR.`;
    pushLog(`[api] ${message}`);
    sendJson(req, res, 404, { ok: false, error: message });
    return;
  }

  const dryRun = body.dryRun === true || process.env.DRY_RUN === 'true';
  const once = body.once === true;
  const args = [keeperLocation.entry];
  if (dryRun) args.push('--dry-run');
  if (once) args.push('--once');

  const mode = dryRun ? 'dry-run' : once ? 'once' : 'live';
  state.logs = [];
  pushLog(`[api] Spawning keeper (${mode}) from ${keeperLocation.dir}`);
  pushLog(`[api] Entry: ${keeperLocation.entry}`);

  try {
    const child = spawn(process.execPath, args, {
      cwd: keeperLocation.dir,
      env: { ...process.env, ...(dryRun ? { DRY_RUN: 'true' } : {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: false,
      windowsHide: true,
    });

    state.process = child;
    state.pid = child.pid ?? null;
    state.running = true;
    state.startedAt = new Date().toISOString();
    state.mode = mode;

    pushLog(`[api] Keeper started pid=${state.pid} mode=${mode}`);

    child.stdout?.on('data', (chunk) => {
      const lines = chunk.toString('utf8').split(/\r?\n/).filter(Boolean);
      for (const line of lines) pushLog(`[stdout] ${line}`);
    });

    child.stderr?.on('data', (chunk) => {
      const lines = chunk.toString('utf8').split(/\r?\n/).filter(Boolean);
      for (const line of lines) pushLog(`[stderr] ${line}`);
    });

    child.on('exit', (code, signal) => {
      pushLog(`[api] Keeper exited code=${code ?? 'null'} signal=${signal ?? 'null'}`);
      if (state.process === child) {
        state.running = false;
        state.process = null;
        state.pid = null;
        state.mode = null;
      }
    });

    child.on('error', (err) => {
      pushLog(`[api] Keeper process error: ${err.message}`);
      if (state.process === child) {
        state.running = false;
        state.process = null;
        state.pid = null;
        state.mode = null;
      }
    });

    sendJson(req, res, 200, {
      ok: true,
      status: 'started',
      pid: state.pid,
      startedAt: state.startedAt,
      mode: state.mode,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    pushLog(`[api] Failed to spawn keeper: ${message}`);
    sendJson(req, res, 500, { ok: false, error: `Failed to spawn keeper: ${message}` });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || `${HOST}:${PORT}`}`);

  if (req.method === 'OPTIONS') {
    setCorsHeaders(req, res);
    res.writeHead(204);
    res.end();
    return;
  }

  if (url.pathname === '/api/keeper' || url.pathname === '/health') {
    if (req.method === 'GET') {
      sendJson(req, res, 200, buildStatusPayload());
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/keeper') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Invalid request body';
        sendJson(req, res, 400, { ok: false, error: message });
        return;
      }

      const action = typeof body.action === 'string' ? body.action : 'start';

      if (action === 'match') {
        await handleMatchAction(req, res, body);
        return;
      }

      if (action === 'stop') {
        if (!state.running || !state.process) {
          sendJson(req, res, 400, { ok: false, error: 'Keeper is not running.' });
          return;
        }
        stopKeeperProcess('Keeper stopped by user');
        sendJson(req, res, 200, { ok: true, status: 'stopped' });
        return;
      }

      if (action === 'start') {
        await handleStartAction(req, res, body);
        return;
      }

      sendJson(req, res, 400, { ok: false, error: `Unsupported action: ${action}` });
      return;
    }
  }

  sendJson(req, res, 404, { ok: false, error: 'Not found' });
});

server.listen(PORT, HOST, () => {
  const keeperLocation = resolveKeeperDir();
  console.log(`[keeper-server] Listening on http://${HOST}:${PORT}/api/keeper`);
  console.log(
    `[keeper-server] Keeper repo: ${keeperLocation.dir} (${keeperLocation.available ? 'found' : 'NOT FOUND'})`
  );
  pushLog(`[api] Bridge server ready on http://${HOST}:${PORT}/api/keeper`);
});

function shutdown(signal) {
  console.log(`\n[keeper-server] Received ${signal}, shutting down...`);
  stopKeeperProcess(`Keeper stopped on bridge ${signal}`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
