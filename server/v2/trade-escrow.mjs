// Non-custodial trade protection & escrow engine (Phase E1 + NEAR USDC / licensed card-escrow rail).
// Rarityfolio NEVER holds fiat or crypto funds:
//   - 'direct'      : classic P2P swap / meetup (cards move after both confirm)
//   - 'tracked'     : shipping protection with unique verification code (PK-XXXX), carrier tracking, deadlines & disputes
//   - 'escrow_near' : non-custodial NEAR Protocol USDC smart-contract escrow (with card on-ramp / IBAN off-ramp via CASP partner)
//   - 'escrow_card' : licensed EU fiat escrow partner rail (e.g. Trustap / Stripe Connect)
// Also provides an interactive sandbox step simulator for trades with `@demo-trader` so collectors
// can test the full lifecycle end-to-end without a second account.
import { randomBytes } from 'node:crypto';
import { one, run, str, fail, transaction } from '../db.mjs';
import { register } from './routes.mjs';
import { env } from '../env.mjs';
import { convert } from './value.mjs';
import { actTrade, tradeDetail } from './trades.mjs';

export const PROTECTION_MODES = ['direct', 'tracked', 'escrow_near', 'escrow_card'];
const ESCROW_MODES = ['escrow_near', 'escrow_card'];

// Escrow (NEAR USDC and the fiat card rail) is a sandbox and stays off unless RARITYFOLIO_ESCROW=1.
// The App Store build ships without it (guidelines 3.1.1 and 3.1.5); see docs/appstore/plan-kodu.md.
export const escrowEnabled = () => env('ESCROW') === '1';
export const activeModes = () => (escrowEnabled() ? PROTECTION_MODES : PROTECTION_MODES.filter((m) => !ESCROW_MODES.includes(m)));
const requireAvailable = (mode) => {
  if (ESCROW_MODES.includes(mode) && !escrowEnabled()) fail('protection_unavailable', 409);
};
export const DISPUTE_REASONS = ['not_received', 'wrong_card', 'counterfeit', 'worse_condition', 'damaged', 'no_show'];
export const CARRIERS = {
  zasilkovna: { name: 'Zásilkovna (Packeta)', track: (n) => 'https://tracking.packeta.com/cs/?id=' + encodeURIComponent(n) },
  balikovna: { name: 'Balíkovna / Česká pošta', track: (n) => 'https://www.postaonline.cz/trackandtrace/-/zasilka/cislo?parcelNumbers=' + encodeURIComponent(n) },
  ppl: { name: 'PPL', track: (n) => 'https://www.ppl.cz/vyhledat-zasilku?shipmentId=' + encodeURIComponent(n) },
  dpd: { name: 'DPD', track: (n) => 'https://tracking.dpd.de/status/cs_CZ/parcel/' + encodeURIComponent(n) },
  dhl: { name: 'DHL', track: (n) => 'https://www.dhl.com/cz-cs/home/sledovani-zasilek.html?submit=1&tracking-id=' + encodeURIComponent(n) },
  meetup: { name: 'Osobní předání', track: () => null },
};

export function makeTradeCode() {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = randomBytes(4);
  let out = 'PK-';
  for (let i = 0; i < 4; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

const addDaysIso = (days) => new Date(Date.now() + days * 86_400_000).toISOString();

/** Creates the initial protection record when a trade is proposed. */
export function initProtection(tradeId, { mode = 'direct', cashCzk = 0, totalValueCzk = 0 } = {}) {
  requireAvailable(mode);
  const cleanMode = PROTECTION_MODES.includes(mode) ? mode : 'direct';
  const amountCzk = Math.abs(Math.round(Number(cashCzk) || 0)) || Math.round(Number(totalValueCzk) || 0);
  const eur = amountCzk > 0 ? Math.round((convert(amountCzk, 'CZK', 'EUR') || amountCzk / 25) * 100) / 100 : 0;
  const asset = cleanMode === 'escrow_near' ? 'USDC' : cleanMode === 'escrow_card' ? 'EUR' : 'CZK';
  const status = cleanMode === 'direct' ? 'none' : cleanMode === 'tracked' ? 'none' : 'awaiting_deposit';
  const code = makeTradeCode();
  run(
    `INSERT INTO trade_protection(trade_id, mode, status, trade_code, amount_czk, amount_eur, asset)
     VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(trade_id) DO NOTHING`,
    tradeId,
    cleanMode,
    status,
    code,
    amountCzk,
    eur,
    asset,
  );
  return getProtection(tradeId);
}

/** Reads protection state for a trade (synthesizing a clean default for legacy trades). */
export function getProtection(tradeId) {
  const p = one('SELECT * FROM trade_protection WHERE trade_id=?', tradeId);
  if (!p) return null;
  const rawRef = p.escrow_ref || '';
  const txHash = rawRef.startsWith('near-testnet-tx:') ? rawRef.slice('near-testnet-tx:'.length) : null;
  return {
    mode: p.mode,
    status: p.status,
    tradeCode: p.trade_code,
    amountCzk: p.amount_czk,
    amountEur: p.amount_eur,
    asset: p.asset,
    escrowRef: p.escrow_ref,
    txHash,
    nearExplorerUrl: txHash ? `https://testnet.nearblocks.io/txns/${encodeURIComponent(txHash)}` : null,
    onChainVerified: !!txHash,
    carrier: p.carrier,
    carrierName: p.carrier ? CARRIERS[p.carrier]?.name || p.carrier : null,
    trackingNo: p.tracking_no,
    trackingUrl: p.tracking_url,
    packingNote: p.packing_note,
    shippedAt: p.shipped_at,
    shipDeadline: p.ship_deadline,
    inspectDeadline: p.inspect_deadline,
    disputeReason: p.dispute_reason,
    disputeBy: p.dispute_by,
    disputeNote: p.dispute_note,
    updated: p.updated,
    nonCustodial: p.mode === 'escrow_near' || p.mode === 'escrow_card',
    modes: activeModes(),
  };
}

/** Ensures a protection row exists for a trade so updates always succeed cleanly. */
function ensureRow(t) {
  const existing = one('SELECT * FROM trade_protection WHERE trade_id=?', t.id);
  if (existing) return existing;
  initProtection(t.id, { mode: 'direct', cashCzk: t.cash_czk });
  return one('SELECT * FROM trade_protection WHERE trade_id=?', t.id);
}

export function updateProtection(u, b) {
  return transaction(() => {
    const t = one('SELECT * FROM trade2 WHERE id=? AND (a_user=? OR b_user=?)', Number(b.id) || 0, u, u);
    if (!t) fail('trade_not_found', 404);
    const p = ensureRow(t);
    const act = String(b.action || '');

    if (act === 'set_mode') {
      if (!['proposed', 'accepted'].includes(t.state) || !['none', 'awaiting_deposit'].includes(p.status)) {
        fail('invalid_trade', 409);
      }
      const mode = PROTECTION_MODES.includes(b.mode) ? b.mode : fail('invalid_choice');
      requireAvailable(mode);
      const status = mode === 'escrow_near' || mode === 'escrow_card' ? 'awaiting_deposit' : 'none';
      const asset = mode === 'escrow_near' ? 'USDC' : mode === 'escrow_card' ? 'EUR' : 'CZK';
      run(
        'UPDATE trade_protection SET mode=?, status=?, asset=?, updated=CURRENT_TIMESTAMP WHERE trade_id=?',
        mode,
        status,
        asset,
        t.id,
      );
      return tradeDetail(u, t.id);
    }

    if (act === 'fund') {
      if (t.state !== 'accepted' || !['escrow_near', 'escrow_card'].includes(p.mode)) fail('invalid_trade', 409);
      requireAvailable(p.mode);
      if (p.status !== 'awaiting_deposit') fail('invalid_trade', 409);
      const ref = b.ref
        ? str(b.ref, 120)
        : (p.mode === 'escrow_near' ? 'near-testnet:' : 'fiat-escrow:') + randomBytes(6).toString('hex');
      run(
        `UPDATE trade_protection
         SET status='funded', escrow_ref=?, ship_deadline=?, updated=CURRENT_TIMESTAMP
         WHERE trade_id=?`,
        ref,
        addDaysIso(5),
        t.id,
      );
      return tradeDetail(u, t.id);
    }

    if (act === 'ship') {
      if (t.state !== 'accepted') fail('invalid_trade', 409);
      if (p.status === 'disputed') fail('invalid_trade', 409);
      const carrier = String(b.carrier || 'zasilkovna').toLowerCase();
      if (!CARRIERS[carrier]) fail('invalid_choice');
      const trackingNo = carrier === 'meetup' ? p.trade_code : str(b.tracking || '', 80);
      const trackingUrl = trackingNo ? CARRIERS[carrier].track(trackingNo) : null;
      const packingNote = b.packingNote ? str(b.packingNote, 400, false) : null;
      run(
        `UPDATE trade_protection
         SET status='shipped', carrier=?, tracking_no=?, tracking_url=?, packing_note=?,
             shipped_at=CURRENT_TIMESTAMP, inspect_deadline=?, updated=CURRENT_TIMESTAMP
         WHERE trade_id=?`,
        carrier,
        trackingNo || null,
        trackingUrl,
        packingNote,
        addDaysIso(17),
        t.id,
      );
      return tradeDetail(u, t.id);
    }

    if (act === 'dispute') {
      if (t.state !== 'accepted') fail('invalid_trade', 409);
      const reason = DISPUTE_REASONS.includes(b.reason) ? b.reason : fail('invalid_choice');
      const note = str(b.note || '', 600);
      run(
        `UPDATE trade_protection
         SET status='disputed', dispute_reason=?, dispute_by=?, dispute_note=?, updated=CURRENT_TIMESTAMP
         WHERE trade_id=?`,
        reason,
        u,
        note,
        t.id,
      );
      return tradeDetail(u, t.id);
    }

    if (act === 'close_dispute') {
      if (p.status !== 'disputed') fail('invalid_trade', 409);
      // Only the user who opened the dispute (or any participant on a demo-trader sandbox trade) can withdraw it.
      const other = one('SELECT handle FROM users WHERE id=?', t.a_user === u ? t.b_user : t.a_user);
      if (p.dispute_by !== u && other?.handle !== 'demo-trader') fail('forbidden', 403);
      const nextStatus = p.tracking_no ? 'shipped' : p.escrow_ref ? 'funded' : 'none';
      run(
        `UPDATE trade_protection
         SET status=?, dispute_reason=NULL, dispute_by=NULL, dispute_note=NULL, updated=CURRENT_TIMESTAMP
         WHERE trade_id=?`,
        nextStatus,
        t.id,
      );
      return tradeDetail(u, t.id);
    }

    fail('invalid_choice');
  });
}

/** Marks escrow released when a trade completes atomically. */
export function markProtectionReleased(tradeId) {
  run(
    `UPDATE trade_protection
     SET status=CASE WHEN status IN ('funded','shipped','delivered') THEN 'released' ELSE status END,
         updated=CURRENT_TIMESTAMP
     WHERE trade_id=?`,
    tradeId,
  );
}

/** Interactive sandbox simulator: lets a collector play out `@demo-trader`'s actions on their own trade. */
export function demoPartnerStep(u, b) {
  const t = one('SELECT * FROM trade2 WHERE id=? AND (a_user=? OR b_user=?)', Number(b.id) || 0, u, u);
  if (!t) fail('trade_not_found', 404);
  const partnerId = t.a_user === u ? t.b_user : t.a_user;
  const partner = one('SELECT id, handle FROM users WHERE id=?', partnerId);
  if (!partner || partner.handle !== 'demo-trader') fail('demo_only', 403);

  const step = String(b.step || '');
  if (step === 'accept') {
    actTrade(partner.id, { id: t.id, action: 'accept' });
    return tradeDetail(u, t.id);
  }
  if (step === 'fund') {
    updateProtection(partner.id, { id: t.id, action: 'fund', ref: 'near-sandbox:' + randomBytes(5).toString('hex') });
    return tradeDetail(u, t.id);
  }
  if (step === 'ship') {
    const p = ensureRow(t);
    updateProtection(partner.id, {
      id: t.id,
      action: 'ship',
      carrier: 'zasilkovna',
      tracking: 'Z ' + String(1000000000 + (t.id * 7919) % 8999999999),
      packingNote: `Demo video balení s kódem ${p.trade_code} (karta v toploaderu + bublinková obálka).`,
    });
    return tradeDetail(u, t.id);
  }
  if (step === 'done') {
    actTrade(partner.id, { id: t.id, action: 'done' });
    return tradeDetail(u, t.id);
  }
  fail('invalid_choice');
}

register({
  'POST trade-protection': { auth: 'member', fn: ({ u, b }) => updateProtection(u, b) },
  'POST trade-demo-step': { auth: 'member', fn: ({ u, b }) => demoPartnerStep(u, b) },
});
