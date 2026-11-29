// Live NEAR Protocol Testnet JSON-RPC client (zero npm dependencies, Node 24 native fetch).
// Powers live Testnet health/block display, real *.testnet account balance lookup, and real
// on-chain transaction verification with NearBlocks Testnet Explorer links.
import { one, run, str, fail } from './db.mjs';
import { register } from './v2/routes.mjs';
import { updateProtection } from './v2/trade-escrow.mjs';

export const NEAR_TESTNET_RPC = process.env.NEAR_TESTNET_RPC || 'https://rpc.testnet.near.org';
export const NEAR_TESTNET_RPC_FALLBACK = 'https://test.rpc.fastnear.com';
export const NEAR_TESTNET_EXPLORER = 'https://testnet.nearblocks.io';
export const NEAR_TESTNET_WALLET = 'https://testnet.mynearwallet.com';
export const NEAR_TESTNET_FAUCET = 'https://near-faucet.io/';
export const DEFAULT_ESCROW_CONTRACT = 'escrow.pokelandia.testnet';

const ACCOUNT_RE = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?)*$/;
const TX_HASH_RE = /^[1-9A-HJ-NP-Za-km-z]{32,64}$/;

let statusCache = { at: 0, data: null };

export function getEscrowContract() {
  const env = String(process.env.NEAR_ESCROW_CONTRACT || '').trim();
  if (env) return env;
  return one("SELECT value FROM meta WHERE key='near:contract'")?.value || DEFAULT_ESCROW_CONTRACT;
}

export function yoctoToNear(yoctoStr) {
  try {
    const v = BigInt(String(yoctoStr || '0'));
    const whole = v / 10n ** 24n;
    const frac = ((v % 10n ** 24n) / 10n ** 20n).toString().padStart(4, '0');
    return `${whole}.${frac}`;
  } catch {
    return '0.0000';
  }
}

export async function nearRpc(method, params, fetchImpl = fetch) {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 'pokelandia', method, params });
  let lastErr = null;
  for (const url of [NEAR_TESTNET_RPC, NEAR_TESTNET_RPC_FALLBACK]) {
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 5000);
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: ac.signal,
      }).finally(() => clearTimeout(timer));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.error) {
        const msg = json.error.data || json.error.message || 'rpc_error';
        const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
        err.rpcError = json.error;
        throw err;
      }
      return json.result;
    } catch (err) {
      lastErr = err;
      if (err?.rpcError) throw err; // Definite on-chain error (e.g. UNKNOWN_ACCOUNT), don't retry fallback
    }
  }
  throw lastErr || new Error('near_rpc_unavailable');
}

export async function nearStatus(fetchImpl = fetch) {
  const now = Date.now();
  if (fetchImpl === fetch && statusCache.data && now - statusCache.at < 30_000) {
    return statusCache.data;
  }
  const contractId = getEscrowContract();
  try {
    const r = await nearRpc('status', [], fetchImpl);
    const data = {
      online: true,
      network: 'testnet',
      chainId: r?.chain_id || 'testnet',
      latestBlock: r?.sync_info?.latest_block_height || null,
      latestBlockTime: r?.sync_info?.latest_block_time || null,
      contractId,
      walletUrl: NEAR_TESTNET_WALLET,
      faucetUrl: NEAR_TESTNET_FAUCET,
      explorerUrl: NEAR_TESTNET_EXPLORER,
    };
    if (fetchImpl === fetch) statusCache = { at: now, data };
    return data;
  } catch {
    return {
      online: false,
      network: 'testnet',
      chainId: 'testnet',
      latestBlock: null,
      contractId,
      walletUrl: NEAR_TESTNET_WALLET,
      faucetUrl: NEAR_TESTNET_FAUCET,
      explorerUrl: NEAR_TESTNET_EXPLORER,
    };
  }
}

export async function lookupNearAccount(rawId, fetchImpl = fetch) {
  const accountId = str(rawId || '', 64).toLowerCase();
  if (!ACCOUNT_RE.test(accountId)) fail('invalid_near_account');
  try {
    const r = await nearRpc(
      'query',
      { request_type: 'view_account', finality: 'final', account_id: accountId },
      fetchImpl,
    );
    return {
      exists: true,
      accountId,
      nearBalance: yoctoToNear(r?.amount),
      blockHeight: r?.block_height || null,
      explorerUrl: `${NEAR_TESTNET_EXPLORER}/address/${encodeURIComponent(accountId)}`,
    };
  } catch (err) {
    if (err?.rpcError) {
      return {
        exists: false,
        accountId,
        nearBalance: '0.0000',
        explorerUrl: `${NEAR_TESTNET_EXPLORER}/address/${encodeURIComponent(accountId)}`,
        walletCreateUrl: `${NEAR_TESTNET_WALLET}/create`,
      };
    }
    fail('near_rpc_unavailable', 503);
  }
}

export async function verifyNearTx(rawHash, rawSigner, fetchImpl = fetch) {
  const txHash = str(rawHash || '', 80);
  const signerId = str(rawSigner || '', 64).toLowerCase();
  if (!TX_HASH_RE.test(txHash)) fail('invalid_tx_hash');
  if (!ACCOUNT_RE.test(signerId)) fail('invalid_near_account');
  try {
    const r = await nearRpc('tx', [txHash, signerId], fetchImpl);
    const status = r?.status || {};
    const succeeded = Boolean('SuccessValue' in status || 'SuccessReceiptId' in status);
    return {
      verified: succeeded,
      txHash,
      signerId: r?.transaction?.signer_id || signerId,
      receiverId: r?.transaction?.receiver_id || null,
      explorerUrl: `${NEAR_TESTNET_EXPLORER}/txns/${encodeURIComponent(txHash)}`,
    };
  } catch (err) {
    if (err?.rpcError) fail('tx_not_found', 404);
    fail('near_rpc_unavailable', 503);
  }
}

register({
  'GET near/status': { auth: 'user', fn: () => nearStatus() },
  'GET near/account': { auth: 'user', fn: ({ q }) => lookupNearAccount(q.id) },
  'POST near/verify-tx': {
    auth: 'member',
    fn: async ({ u, b }) => {
      const check = await verifyNearTx(b.txHash, b.signerId);
      if (!check.verified) fail('tx_failed', 409);
      const trade = updateProtection(u, {
        id: Number(b.tradeId) || 0,
        action: 'fund',
        ref: 'near-testnet-tx:' + check.txHash,
      });
      return { check, trade };
    },
  },
  'POST admin/near-contract': {
    auth: 'admin',
    fn: ({ b }) => {
      const contractId = str(b.contractId || '', 64).toLowerCase();
      if (!ACCOUNT_RE.test(contractId)) fail('invalid_near_account');
      run("INSERT INTO meta(key,value) VALUES('near:contract',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", contractId);
      statusCache = { at: 0, data: null };
      return { ok: true, contractId };
    },
  },
});
