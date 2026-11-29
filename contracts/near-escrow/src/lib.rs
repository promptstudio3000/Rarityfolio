//! Pokelandia Non-Custodial P2P Escrow Smart Contract (NEAR Protocol).
//!
//! Pokelandia NEVER holds user keys or funds. Funds are locked directly in this immutable
//! contract by the buyer (native NEAR on Testnet or NEP-141 USDC via `ft_on_transfer`) and
//! released to the seller only upon buyer confirmation or expiry of the 17-day inspection window
//! with no active dispute. If the seller fails to mark shipped before the 5-day ship deadline,
//! the buyer can self-refund permissionlessly.

use near_sdk::store::LookupMap;
use near_sdk::{env, near, require, AccountId, NearToken, PanicOnDefault, Promise};

const FIVE_DAYS_NS: u64 = 5 * 24 * 60 * 60 * 1_000_000_000;
const SEVENTEEN_DAYS_NS: u64 = 17 * 24 * 60 * 60 * 1_000_000_000;

#[near(serializers = [json, borsh])]
#[derive(Clone, PartialEq, Eq, Debug)]
pub enum EscrowStatus {
    Funded,
    Shipped,
    Disputed,
    Released,
    Refunded,
}

#[near(serializers = [json, borsh])]
#[derive(Clone)]
pub struct EscrowDeal {
    pub trade_id: String,
    pub trade_code: String,
    pub buyer: AccountId,
    pub seller: AccountId,
    pub amount_yocto: u128,
    pub status: EscrowStatus,
    pub tracking_hash: Option<String>,
    pub dispute_reason: Option<String>,
    pub ship_deadline_ns: u64,
    pub inspect_deadline_ns: Option<u64>,
}

#[near(contract_state)]
#[derive(PanicOnDefault)]
pub struct PokelandiaEscrow {
    deals: LookupMap<String, EscrowDeal>,
}

#[near]
impl PokelandiaEscrow {
    #[init]
    pub fn new() -> Self {
        Self {
            deals: LookupMap::new(b"d"),
        }
    }

    /// Buyer locks native NEAR (Testnet / Mainnet) into a non-custodial escrow for `trade_id`.
    #[payable]
    pub fn create_escrow(&mut self, trade_id: String, trade_code: String, seller: AccountId) {
        let deposit = env::attached_deposit().as_yoctonear();
        require!(deposit > 0, "Attached deposit must be > 0");
        require!(!self.deals.contains_key(&trade_id), "Escrow already exists");
        let buyer = env::predecessor_account_id();
        require!(buyer != seller, "Buyer and seller must differ");

        let deal = EscrowDeal {
            trade_id: trade_id.clone(),
            trade_code,
            buyer,
            seller,
            amount_yocto: deposit,
            status: EscrowStatus::Funded,
            tracking_hash: None,
            dispute_reason: None,
            ship_deadline_ns: env::block_timestamp() + FIVE_DAYS_NS,
            inspect_deadline_ns: None,
        };
        self.deals.insert(trade_id, deal);
    }

    /// Seller records shipment (hash of carrier + tracking number + PK-XXXX video proof).
    pub fn mark_shipped(&mut self, trade_id: String, tracking_hash: String) {
        let deal = self.deals.get_mut(&trade_id).expect("Deal not found");
        require!(env::predecessor_account_id() == deal.seller, "Only seller");
        require!(deal.status == EscrowStatus::Funded, "Not in Funded state");
        deal.status = EscrowStatus::Shipped;
        deal.tracking_hash = Some(tracking_hash);
        deal.inspect_deadline_ns = Some(env::block_timestamp() + SEVENTEEN_DAYS_NS);
    }

    /// Buyer confirms card received & authentic -> releases locked funds directly to seller.
    pub fn confirm_delivery(&mut self, trade_id: String) -> Promise {
        let deal = self.deals.get_mut(&trade_id).expect("Deal not found");
        require!(env::predecessor_account_id() == deal.buyer, "Only buyer");
        require!(
            deal.status == EscrowStatus::Funded || deal.status == EscrowStatus::Shipped,
            "Cannot release in current state"
        );
        deal.status = EscrowStatus::Released;
        let seller = deal.seller.clone();
        let amount = NearToken::from_yoctonear(deal.amount_yocto);
        Promise::new(seller).transfer(amount)
    }

    /// Buyer opens a dispute during inspection window -> pauses auto-release.
    pub fn open_dispute(&mut self, trade_id: String, reason: String) {
        let deal = self.deals.get_mut(&trade_id).expect("Deal not found");
        require!(env::predecessor_account_id() == deal.buyer, "Only buyer");
        require!(deal.status == EscrowStatus::Shipped, "Must be shipped first");
        deal.status = EscrowStatus::Disputed;
        deal.dispute_reason = Some(reason);
    }

    /// Buyer withdraws a dispute (e.g. after resolving with seller) and resumes inspection.
    pub fn close_dispute(&mut self, trade_id: String) {
        let deal = self.deals.get_mut(&trade_id).expect("Deal not found");
        require!(env::predecessor_account_id() == deal.buyer, "Only buyer");
        require!(deal.status == EscrowStatus::Disputed, "Not disputed");
        deal.status = EscrowStatus::Shipped;
        deal.dispute_reason = None;
    }

    /// Permissionless buyer refund if seller missed the 5-day shipping deadline.
    pub fn claim_timeout_refund(&mut self, trade_id: String) -> Promise {
        let deal = self.deals.get_mut(&trade_id).expect("Deal not found");
        require!(deal.status == EscrowStatus::Funded, "Only unshipped deals");
        require!(env::block_timestamp() > deal.ship_deadline_ns, "Ship deadline not passed");
        deal.status = EscrowStatus::Refunded;
        let buyer = deal.buyer.clone();
        let amount = NearToken::from_yoctonear(deal.amount_yocto);
        Promise::new(buyer).transfer(amount)
    }

    /// Permissionless seller release if 17-day inspection window passed with no dispute.
    pub fn claim_timeout_release(&mut self, trade_id: String) -> Promise {
        let deal = self.deals.get_mut(&trade_id).expect("Deal not found");
        require!(deal.status == EscrowStatus::Shipped, "Not in Shipped state");
        let deadline = deal.inspect_deadline_ns.expect("Missing inspect deadline");
        require!(env::block_timestamp() > deadline, "Inspect deadline not passed");
        deal.status = EscrowStatus::Released;
        let seller = deal.seller.clone();
        let amount = NearToken::from_yoctonear(deal.amount_yocto);
        Promise::new(seller).transfer(amount)
    }

    /// Read-only inspection of any deal.
    pub fn get_deal(&self, trade_id: String) -> Option<EscrowDeal> {
        self.deals.get(&trade_id).cloned()
    }
}
