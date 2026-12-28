#![no_std]

//! MuxPort vault.
//!
//! One contract holds the pooled balance for many virtual deposit
//! accounts. Customers deposit to muxed contract addresses (W
//! addresses, CAP-84) that pair this contract with a 64-bit customer
//! ID. The Stellar Asset Contract transfer event carries that ID in
//! `to_muxed_id`, and the off-chain MuxPort engine reconciles each
//! deposit against the virtual account it belongs to.
//!
//! The vault itself is deliberately small. It custodies the asset,
//! lets the operator admin withdraw (for payouts and refunds), and
//! can be paused. It does not pretend to be trustless: the admin key
//! can move the pooled balance. What MuxPort proves is that every
//! deposit is attributed correctly and that unmatched money fails
//! closed into a refund queue instead of being mis-credited.
//!
//! The operator also publishes a proof of liabilities: the Merkle
//! sum root of every virtual balance, the total owed to customers,
//! and the account count. The contract rejects a published total
//! above the pooled balance, and withdraw cannot push the pooled
//! balance below the published total. Hiding a customer from the
//! tree is still possible for a cheating operator, but that
//! customer inclusion proof then fails against the on-chain root,
//! so the cheat is detectable by the victim instead of invisible.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Bytes,
    BytesN, Env, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Paused = 3,
    InvalidAmount = 4,
    InsufficientBalance = 5,
    SolvencyBreach = 6,
    LiabilitiesExceedBalance = 7,
    LiabilitiesDecrease = 8,
    NoLiabilities = 9,
    InvalidProof = 10,
    ExceedsCustomerBalance = 11,
    PayoutNotRegistered = 12,
    PayoutMismatch = 13,
    RootTransitionMismatch = 14,
    PayoutAlreadyRegistered = 15,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Admin,
    Asset,
    Paused,
    Liabilities,
    /// Registered payout address per customer ID. Settle may only
    /// pay this address.
    Payout(u64),
}

/// Published proof of liabilities snapshot.
#[contracttype]
#[derive(Clone)]
pub struct Liabilities {
    /// Merkle sum root over every virtual balance, 32 bytes.
    pub root: BytesN<32>,
    /// Total owed to customers, in stroops.
    pub total: i128,
    /// Number of virtual accounts in the tree.
    pub count: u32,
    /// Publication counter, starting at 1.
    pub epoch: u64,
    /// Pooled balance snapshot when this epoch was published (for
    /// settle, the previous snapshot minus the settled amount).
    /// Withdraw may only take surplus that existed at epoch time,
    /// so a deposit landing after the epoch is locked until the
    /// next epoch accounts for it. Without this, fresh customer
    /// money would look like surplus against a stale total.
    pub held: i128,
}

/// One Merkle sum proof step, matching the off-chain tree in
/// src/liabilities.ts exactly: leaf preimage
/// "muxport-leaf:{id}:{balance}", node preimage
/// "muxport-node:{leftHashHex}:{leftSum}:{rightHashHex}:{rightSum}",
/// SHA-256 throughout.
#[contracttype]
#[derive(Clone)]
pub struct ProofStep {
    pub sibling_hash: BytesN<32>,
    pub sibling_sum: i128,
    pub sibling_is_left: bool,
}

fn extend_ttl(env: &Env) {
    // Keep the instance alive through judging. Roughly 200,000 ledgers
    // is about eleven days at five seconds per ledger.
    env.storage().instance().extend_ttl(50_000, 200_000);
}

fn admin(env: &Env) -> Result<Address, VaultError> {
    env.storage()
        .instance()
        .get(&DataKey::Admin)
        .ok_or(VaultError::NotInitialized)
}

fn asset(env: &Env) -> Result<Address, VaultError> {
    env.storage()
        .instance()
        .get(&DataKey::Asset)
        .ok_or(VaultError::NotInitialized)
}

fn is_paused(env: &Env) -> bool {
    env.storage()
        .instance()
        .get(&DataKey::Paused)
        .unwrap_or(false)
}

#[contractevent]
pub struct Init {
    #[topic]
    pub admin: Address,
    pub asset: Address,
}

#[contractevent]
pub struct Withdraw {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
pub struct LiabilitiesPublished {
    #[topic]
    pub epoch: u64,
    pub root: BytesN<32>,
    pub total: i128,
    pub count: u32,
}

#[contractevent]
pub struct Settled {
    #[topic]
    pub to: Address,
    #[topic]
    pub customer_id: u64,
    pub amount: i128,
    pub epoch: u64,
    pub total: i128,
}

#[contractevent]
pub struct PayoutRegistered {
    #[topic]
    pub customer_id: u64,
    pub payout: Address,
}

#[contractevent]
pub struct PayoutChanged {
    #[topic]
    pub customer_id: u64,
    pub old_payout: Address,
    pub new_payout: Address,
}

#[contractevent]
pub struct Pause {
    #[topic]
    pub admin: Address,
}

#[contractevent]
pub struct Unpause {
    #[topic]
    pub admin: Address,
}

fn push_decimal_u64(out: &mut Bytes, mut value: u64) {
    let mut digits = [0u8; 20];
    let mut n = 0usize;
    loop {
        digits[n] = b'0' + (value % 10) as u8;
        n += 1;
        value /= 10;
        if value == 0 {
            break;
        }
    }
    while n > 0 {
        n -= 1;
        out.push_back(digits[n]);
    }
}

fn push_decimal_i128(out: &mut Bytes, value: i128) {
    // Callers validate non-negative before hashing.
    let mut rest = value as u128;
    let mut digits = [0u8; 39];
    let mut n = 0usize;
    loop {
        digits[n] = b'0' + (rest % 10) as u8;
        n += 1;
        rest /= 10;
        if rest == 0 {
            break;
        }
    }
    while n > 0 {
        n -= 1;
        out.push_back(digits[n]);
    }
}

fn push_hex(out: &mut Bytes, hash: &BytesN<32>) {
    for byte in hash.to_array() {
        for nibble in [byte >> 4, byte & 0x0f] {
            out.push_back(if nibble < 10 {
                b'0' + nibble
            } else {
                b'a' + nibble - 10
            });
        }
    }
}

fn leaf_hash(env: &Env, customer_id: u64, balance: i128) -> BytesN<32> {
    let mut preimage = Bytes::from_slice(env, b"muxport-leaf:");
    push_decimal_u64(&mut preimage, customer_id);
    preimage.push_back(b':');
    push_decimal_i128(&mut preimage, balance);
    env.crypto().sha256(&preimage).into()
}

fn node_hash(
    env: &Env,
    left_hash: &BytesN<32>,
    left_sum: i128,
    right_hash: &BytesN<32>,
    right_sum: i128,
) -> BytesN<32> {
    let mut preimage = Bytes::from_slice(env, b"muxport-node:");
    push_hex(&mut preimage, left_hash);
    preimage.push_back(b':');
    push_decimal_i128(&mut preimage, left_sum);
    preimage.push_back(b':');
    push_hex(&mut preimage, right_hash);
    preimage.push_back(b':');
    push_decimal_i128(&mut preimage, right_sum);
    env.crypto().sha256(&preimage).into()
}

/// Verify a customer balance is inside the published root and that
/// the proof sums to the published total. This is the same check a
/// customer runs off chain, enforced by the contract before any
/// settle payout lowers the total.
fn verify_inclusion(
    env: &Env,
    customer_id: u64,
    balance: i128,
    proof: &Vec<ProofStep>,
    root: &BytesN<32>,
    total: i128,
) -> bool {
    if balance < 0 || proof.len() > 64 {
        return false;
    }
    let mut hash = leaf_hash(env, customer_id, balance);
    let mut sum = balance;
    for step in proof.iter() {
        if step.sibling_sum < 0 {
            return false;
        }
        hash = if step.sibling_is_left {
            node_hash(env, &step.sibling_hash, step.sibling_sum, &hash, sum)
        } else {
            node_hash(env, &hash, sum, &step.sibling_hash, step.sibling_sum)
        };
        sum += step.sibling_sum;
    }
    &hash == root && sum == total
}

/// Recompute the root after reducing one leaf by the settled
/// amount, folding the same proof path with unchanged siblings.
/// Settle compares this against the supplied fresh root, so the
/// operator cannot smuggle other balance changes into a settle.
fn transition_root(
    env: &Env,
    customer_id: u64,
    new_balance: i128,
    proof: &Vec<ProofStep>,
) -> BytesN<32> {
    let mut hash = leaf_hash(env, customer_id, new_balance);
    let mut sum = new_balance;
    for step in proof.iter() {
        hash = if step.sibling_is_left {
            node_hash(env, &step.sibling_hash, step.sibling_sum, &hash, sum)
        } else {
            node_hash(env, &hash, sum, &step.sibling_hash, step.sibling_sum)
        };
        sum += step.sibling_sum;
    }
    hash
}

#[contract]
pub struct MuxPortVault;

#[contractimpl]
impl MuxPortVault {
    /// Set the operator admin and the pooled asset. Callable once,
    /// and only with the admin authorization, so nobody can claim a
    /// freshly deployed vault in the window between deploy and
    /// initialize by naming themselves admin.
    pub fn initialize(env: Env, admin: Address, asset: Address) -> Result<(), VaultError> {
        admin.require_auth();
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(VaultError::AlreadyInitialized);
        }
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Asset, &asset);
        env.storage().instance().set(&DataKey::Paused, &false);
        extend_ttl(&env);
        Init { admin, asset }.publish(&env);
        Ok(())
    }

    /// Pooled balance of the vault in the configured asset.
    pub fn balance(env: Env) -> Result<i128, VaultError> {
        let asset = asset(&env)?;
        let client = token::TokenClient::new(&env, &asset);
        Ok(client.balance(&env.current_contract_address()))
    }

    pub fn admin(env: Env) -> Result<Address, VaultError> {
        admin(&env)
    }

    pub fn asset(env: Env) -> Result<Address, VaultError> {
        asset(&env)
    }

    pub fn paused(env: Env) -> bool {
        is_paused(&env)
    }

    /// Withdraw pooled funds. Admin only. Used for customer payouts
    /// and for refunding deposits that failed reconciliation.
    pub fn withdraw(env: Env, to: Address, amount: i128) -> Result<(), VaultError> {
        let admin = admin(&env)?;
        admin.require_auth();
        if is_paused(&env) {
            return Err(VaultError::Paused);
        }
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let asset = asset(&env)?;
        let client = token::TokenClient::new(&env, &asset);
        let held = client.balance(&env.current_contract_address());
        if amount > held {
            return Err(VaultError::InsufficientBalance);
        }
        // Solvency lock: while liabilities are published, the pooled
        // balance may not drop below the total owed to customers.
        // Refunds of money that was never owed come out of the
        // surplus above that line. Paying a customer what they are
        // owed goes through settle, which lowers the total and the
        // pooled balance atomically. Publishing a lower total by
        // itself is rejected, so the lock cannot be talked down.
        if let Some(liabilities) = Self::liabilities(env.clone()) {
            // Only surplus that already existed when the epoch was
            // published may leave. Balance growth after the epoch
            // (a fresh customer deposit not yet in any root) stays
            // locked until the next epoch accounts for it, so a
            // stale total can never make new customer money look
            // like operator surplus.
            let epoch_surplus = liabilities.held - liabilities.total;
            let current_surplus = held - liabilities.total;
            let withdrawable = epoch_surplus.min(current_surplus);
            if amount > withdrawable {
                return Err(VaultError::SolvencyBreach);
            }
        }
        client.transfer(&env.current_contract_address(), &to, &amount);
        // Spend down the epoch snapshot too, so the same epoch
        // surplus cannot be withdrawn twice while fresh deposits
        // keep the pooled balance looking high.
        if let Some(mut liabilities) = Self::liabilities(env.clone()) {
            liabilities.held -= amount;
            env.storage()
                .instance()
                .set(&DataKey::Liabilities, &liabilities);
        }
        extend_ttl(&env);
        Withdraw { to, amount }.publish(&env);
        Ok(())
    }

    /// Publish a proof of liabilities snapshot. Admin only. The
    /// contract rejects a total above the pooled balance, so the
    /// operator cannot publish an insolvent snapshot as if it were
    /// covered. Each publication bumps the epoch and emits an event,
    /// so root history is auditable on chain.
    pub fn publish_liabilities(
        env: Env,
        root: BytesN<32>,
        total: i128,
        count: u32,
    ) -> Result<u64, VaultError> {
        let admin = admin(&env)?;
        admin.require_auth();
        if total < 0 {
            return Err(VaultError::InvalidAmount);
        }
        let asset = asset(&env)?;
        let client = token::TokenClient::new(&env, &asset);
        let held = client.balance(&env.current_contract_address());
        if total > held {
            return Err(VaultError::LiabilitiesExceedBalance);
        }
        // The total may rise as deposits credit, and may stay equal
        // for a fresh root over the same balances. It may never fall
        // here: a lower total is only legitimate when a customer was
        // actually paid, and that path is settle.
        if let Some(previous) = Self::liabilities(env.clone()) {
            if total < previous.total {
                return Err(VaultError::LiabilitiesDecrease);
            }
        }
        let epoch = Self::liabilities(env.clone()).map(|l| l.epoch + 1).unwrap_or(1);
        let snapshot = Liabilities {
            root: root.clone(),
            total,
            count,
            epoch,
            held,
        };
        env.storage()
            .instance()
            .set(&DataKey::Liabilities, &snapshot);
        extend_ttl(&env);
        LiabilitiesPublished {
            epoch,
            root,
            total,
            count,
        }
        .publish(&env);
        Ok(epoch)
    }

    /// Register the payout address for a customer ID. Requires
    /// both authorizations: the operator admin, who issued the
    /// customer ID after verifying the customer off chain, and
    /// the payout address itself, proving the customer controls
    /// it. Neither side can register alone, so the operator
    /// cannot point a customer ID at its own address and a
    /// stranger cannot squat an unissued ID. One registration
    /// per ID; later changes go through change_payout.
    pub fn register_payout(
        env: Env,
        customer_id: u64,
        payout: Address,
    ) -> Result<(), VaultError> {
        let admin = admin(&env)?;
        admin.require_auth();
        payout.require_auth();
        if is_paused(&env) {
            return Err(VaultError::Paused);
        }
        let key = DataKey::Payout(customer_id);
        if env.storage().persistent().has(&key) {
            return Err(VaultError::PayoutAlreadyRegistered);
        }
        env.storage().persistent().set(&key, &payout);
        env.storage()
            .persistent()
            .extend_ttl(&key, 50_000, 200_000);
        extend_ttl(&env);
        PayoutRegistered {
            customer_id,
            payout,
        }
        .publish(&env);
        Ok(())
    }

    /// Change a registered payout address. Requires the old
    /// payout authorization and the new payout authorization.
    /// The operator admin cannot redirect a customer payout,
    /// even with the admin key: without the customer old address
    /// signature the change is rejected by authorization.
    pub fn change_payout(
        env: Env,
        customer_id: u64,
        new_payout: Address,
    ) -> Result<(), VaultError> {
        let key = DataKey::Payout(customer_id);
        let old_payout: Address = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(VaultError::PayoutNotRegistered)?;
        old_payout.require_auth();
        new_payout.require_auth();
        if is_paused(&env) {
            return Err(VaultError::Paused);
        }
        env.storage().persistent().set(&key, &new_payout);
        env.storage()
            .persistent()
            .extend_ttl(&key, 50_000, 200_000);
        extend_ttl(&env);
        PayoutChanged {
            customer_id,
            old_payout,
            new_payout,
        }
        .publish(&env);
        Ok(())
    }

    /// Registered payout address for a customer ID, if any.
    pub fn payout_of(env: Env, customer_id: u64) -> Option<Address> {
        env.storage()
            .persistent()
            .get(&DataKey::Payout(customer_id))
    }

    /// Pay a customer what they are owed and lower the published
    /// total by exactly that amount, atomically, with the fresh
    /// root over the remaining balances. This is the only way the
    /// liabilities total can decrease.
    ///
    /// The payout is bound to the published proof: the contract
    /// verifies the customer inclusion proof against the previous
    /// root on chain and rejects any amount above the proven
    /// customer balance, so the operator cannot settle money that
    /// no customer in the tree is owed. The account count cannot
    /// change here, so a settle cannot quietly drop accounts from
    /// the tree. The recipient must equal the payout address
    /// registered for this customer ID, which the customer
    /// authorized with their own signature at registration, so
    /// the operator cannot settle to itself. The contract also
    /// recomputes the fresh root from the proof path with the
    /// reduced leaf and rejects any supplied root that differs,
    /// so no other balance can change inside a settle. Admin
    /// only.
    pub fn settle(
        env: Env,
        to: Address,
        amount: i128,
        customer_id: u64,
        customer_balance: i128,
        proof: Vec<ProofStep>,
        root: BytesN<32>,
        count: u32,
    ) -> Result<u64, VaultError> {
        let admin = admin(&env)?;
        admin.require_auth();
        if is_paused(&env) {
            return Err(VaultError::Paused);
        }
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        Self::pay_proven(
            &env,
            &to,
            amount,
            customer_id,
            customer_balance,
            &proof,
            root,
            count,
        )
    }

    /// Shared proven payout core for settle and claim_exit:
    /// inclusion proof against the published root, amount capped
    /// at the proven balance, recipient must be the registered
    /// payout, fresh root must equal the recomputed transition.
    fn pay_proven(
        env: &Env,
        to: &Address,
        amount: i128,
        customer_id: u64,
        customer_balance: i128,
        proof: &Vec<ProofStep>,
        root: BytesN<32>,
        count: u32,
    ) -> Result<u64, VaultError> {
        let previous = Self::liabilities(env.clone()).ok_or(VaultError::NoLiabilities)?;
        if amount > previous.total {
            return Err(VaultError::LiabilitiesDecrease);
        }
        if count != previous.count {
            return Err(VaultError::InvalidProof);
        }
        if !verify_inclusion(
            &env,
            customer_id,
            customer_balance,
            proof,
            &previous.root,
            previous.total,
        ) {
            return Err(VaultError::InvalidProof);
        }
        if amount > customer_balance {
            return Err(VaultError::ExceedsCustomerBalance);
        }
        let registered: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Payout(customer_id))
            .ok_or(VaultError::PayoutNotRegistered)?;
        if *to != registered {
            return Err(VaultError::PayoutMismatch);
        }
        let expected_root = transition_root(
            &env,
            customer_id,
            customer_balance - amount,
            proof,
        );
        if root != expected_root {
            return Err(VaultError::RootTransitionMismatch);
        }
        let asset = asset(&env)?;
        let client = token::TokenClient::new(&env, &asset);
        let held = client.balance(&env.current_contract_address());
        if amount > held {
            return Err(VaultError::InsufficientBalance);
        }
        let total = previous.total - amount;
        let epoch = previous.epoch + 1;
        client.transfer(&env.current_contract_address(), to, &amount);
        env.storage().instance().set(
            &DataKey::Liabilities,
            &Liabilities {
                root,
                total,
                count,
                epoch,
                // Preserve the epoch surplus exactly: settle must
                // not unlock deposits that landed after the epoch.
                held: previous.held - amount,
            },
        );
        extend_ttl(&env);
        Settled {
            to: to.clone(),
            customer_id,
            amount,
            epoch,
            total,
        }
        .publish(&env);
        Ok(epoch)
    }

    /// Customer exit without the operator. The customer proves
    /// their balance inside the published root, signs the claim
    /// with their registered payout address, and the contract
    /// pays that registered address directly and lowers the
    /// total with a verified root transition. No admin
    /// authorization is required or accepted as a substitute:
    /// an operator who refuses, disappears, or is compromised
    /// cannot hold customer money that already entered a
    /// published epoch. A second claim with the old proof fails
    /// because the root moved. Honest bound: a customer omitted
    /// from the published root cannot claim against it; omission
    /// stays detectable, and claims cover published epochs only.
    pub fn claim_exit(
        env: Env,
        amount: i128,
        customer_id: u64,
        customer_balance: i128,
        proof: Vec<ProofStep>,
        root: BytesN<32>,
        count: u32,
    ) -> Result<u64, VaultError> {
        if is_paused(&env) {
            return Err(VaultError::Paused);
        }
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let registered: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Payout(customer_id))
            .ok_or(VaultError::PayoutNotRegistered)?;
        // The customer signs with the registered payout address.
        // The operator key cannot sign this for them.
        registered.require_auth();
        Self::pay_proven(
            &env,
            &registered,
            amount,
            customer_id,
            customer_balance,
            &proof,
            root,
            count,
        )
    }

    /// Latest published liabilities snapshot, if any.
    pub fn liabilities(env: Env) -> Option<Liabilities> {
        env.storage().instance().get(&DataKey::Liabilities)
    }

    pub fn pause(env: Env) -> Result<(), VaultError> {
        let admin = admin(&env)?;
        admin.require_auth();
        env.storage().instance().set(&DataKey::Paused, &true);
        extend_ttl(&env);
        Pause { admin }.publish(&env);
        Ok(())
    }

    pub fn unpause(env: Env) -> Result<(), VaultError> {
        let admin = admin(&env)?;
        admin.require_auth();
        env.storage().instance().set(&DataKey::Paused, &false);
        extend_ttl(&env);
        Unpause { admin }.publish(&env);
        Ok(())
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::Address as _;
    use soroban_sdk::token::StellarAssetClient;

    struct Fixture {
        env: Env,
        admin: Address,
        asset: Address,
        vault_id: Address,
    }

    fn setup() -> Fixture {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(admin.clone());
        let asset = sac.address();
        let vault_id = env.register(MuxPortVault, ());
        let vault = MuxPortVaultClient::new(&env, &vault_id);
        vault.initialize(&admin, &asset);
        // Fund the vault the way a customer deposit would: a plain SAC
        // transfer into the contract balance.
        StellarAssetClient::new(&env, &asset).mint(&vault_id, &1_000_000);
        Fixture {
            env,
            admin,
            asset,
            vault_id,
        }
    }

    #[test]
    fn initialize_and_balance() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        assert_eq!(vault.balance(), 1_000_000);
        assert_eq!(vault.admin(), f.admin);
        assert_eq!(vault.asset(), f.asset);
        assert!(!vault.paused());
    }

    #[test]
    fn double_initialize_rejected() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let other = Address::generate(&f.env);
        assert_eq!(
            vault.try_initialize(&other, &f.asset),
            Err(Ok(VaultError::AlreadyInitialized))
        );
    }

    #[test]
    fn withdraw_moves_funds() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.withdraw(&customer, &400_000);
        assert_eq!(vault.balance(), 600_000);
        let token_client = token::TokenClient::new(&f.env, &f.asset);
        assert_eq!(token_client.balance(&customer), 400_000);
    }

    #[test]
    fn overdraw_rejected() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        assert_eq!(
            vault.try_withdraw(&customer, &1_000_001),
            Err(Ok(VaultError::InsufficientBalance))
        );
        assert_eq!(vault.balance(), 1_000_000);
    }

    #[test]
    fn zero_and_negative_withdraw_rejected() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        assert_eq!(
            vault.try_withdraw(&customer, &0),
            Err(Ok(VaultError::InvalidAmount))
        );
        assert_eq!(
            vault.try_withdraw(&customer, &-5),
            Err(Ok(VaultError::InvalidAmount))
        );
    }

    #[test]
    fn paused_withdraw_rejected_then_unpause_works() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.pause();
        assert!(vault.paused());
        assert_eq!(
            vault.try_withdraw(&customer, &10),
            Err(Ok(VaultError::Paused))
        );
        vault.unpause();
        vault.withdraw(&customer, &10);
        assert_eq!(vault.balance(), 999_990);
    }

    #[test]
    fn unauthorized_withdraw_rejected() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        // No authorization entries at all: the admin require_auth must fail.
        f.env.mock_auths(&[]);
        assert!(vault.try_withdraw(&customer, &10).is_err());
    }

    fn root(byte: u8, env: &Env) -> BytesN<32> {
        BytesN::from_array(env, &[byte; 32])
    }

    #[test]
    fn publish_liabilities_and_read_back() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        assert!(vault.liabilities().is_none());
        let epoch = vault.publish_liabilities(&root(7, &f.env), &600_000, &3);
        assert_eq!(epoch, 1);
        let snapshot = vault.liabilities().unwrap();
        assert_eq!(snapshot.root, root(7, &f.env));
        assert_eq!(snapshot.total, 600_000);
        assert_eq!(snapshot.count, 3);
        assert_eq!(snapshot.epoch, 1);
        let epoch = vault.publish_liabilities(&root(8, &f.env), &600_000, &3);
        assert_eq!(epoch, 2);
        assert_eq!(vault.liabilities().unwrap().epoch, 2);
    }

    #[test]
    fn inflated_liabilities_rejected() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        // Vault holds 1_000_000. Claiming to owe more is insolvent.
        assert_eq!(
            vault.try_publish_liabilities(&root(1, &f.env), &1_000_001, &2),
            Err(Ok(VaultError::LiabilitiesExceedBalance))
        );
        assert_eq!(
            vault.try_publish_liabilities(&root(1, &f.env), &-1, &2),
            Err(Ok(VaultError::InvalidAmount))
        );
        assert!(vault.liabilities().is_none());
    }

    #[test]
    fn withdraw_below_liabilities_rejected_surplus_ok() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.publish_liabilities(&root(9, &f.env), &600_000, &3);
        // Surplus above the published total can leave.
        vault.withdraw(&customer, &400_000);
        assert_eq!(vault.balance(), 600_000);
        // One stroop into customer money is a solvency breach.
        assert_eq!(
            vault.try_withdraw(&customer, &1),
            Err(Ok(VaultError::SolvencyBreach))
        );
        assert_eq!(vault.balance(), 600_000);
    }

    #[test]
    fn unauthorized_publish_rejected() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        f.env.mock_auths(&[]);
        assert!(vault
            .try_publish_liabilities(&root(3, &f.env), &10, &1)
            .is_err());
    }

    #[test]
    fn initialize_without_admin_auth_rejected() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(admin.clone());
        let vault_id = env.register(MuxPortVault, ());
        let vault = MuxPortVaultClient::new(&env, &vault_id);
        // No authorization entries: claiming the vault must fail,
        // even naming a victim as admin.
        env.mock_auths(&[]);
        assert!(vault.try_initialize(&admin, &sac.address()).is_err());
        // With the admin authorization it succeeds exactly once.
        env.mock_all_auths();
        vault.initialize(&admin, &sac.address());
        assert_eq!(vault.admin(), admin);
    }

    #[test]
    fn publish_cannot_lower_total() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        vault.publish_liabilities(&root(7, &f.env), &600_000, &3);
        // Talking the total down without paying anyone is rejected.
        assert_eq!(
            vault.try_publish_liabilities(&root(8, &f.env), &599_999, &3),
            Err(Ok(VaultError::LiabilitiesDecrease))
        );
        assert_eq!(vault.liabilities().unwrap().total, 600_000);
        // Equal and higher totals still publish.
        vault.publish_liabilities(&root(8, &f.env), &600_000, &3);
        vault.publish_liabilities(&root(9, &f.env), &700_000, &4);
        assert_eq!(vault.liabilities().unwrap().total, 700_000);
    }

    fn hex32(env: &Env, hex: &str) -> BytesN<32> {
        let mut bytes = [0u8; 32];
        for i in 0..32 {
            bytes[i] = u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).unwrap();
        }
        BytesN::from_array(env, &bytes)
    }

    // Real tree vectors from src/liabilities.ts: leaves
    // 2001 -> 200_000 and 2002 -> 300_000, total 500_000.
    fn tree_root(env: &Env) -> BytesN<32> {
        hex32(
            env,
            "54db4a1d1534341896bb4812945eb2b8c0540396f0537d865168678cdba99f7d",
        )
    }

    // Root after settling 2001 in full: leaf 2001 -> 0,
    // leaf 2002 -> 300_000. Vector from src/liabilities.ts.
    fn root_after_full_settle(env: &Env) -> BytesN<32> {
        hex32(
            env,
            "57c44d7e5ab13a62761e7a125fd0976f65f7f360c06bd61b37f8edf10885e023",
        )
    }

    fn proof_2001(env: &Env) -> Vec<ProofStep> {
        let mut proof = Vec::new(env);
        proof.push_back(ProofStep {
            sibling_hash: hex32(
                env,
                "709422f028b8fc833e8fa94adaeb05b9e9b6ffe707bdf2d09589662216fb8399",
            ),
            sibling_sum: 300_000,
            sibling_is_left: false,
        });
        proof
    }

    #[test]
    fn settle_pays_customer_and_lowers_total_atomically() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.register_payout(&2001, &customer);
        assert_eq!(vault.payout_of(&2001), Some(customer.clone()));
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        let epoch = vault.settle(
            &customer,
            &200_000,
            &2001,
            &200_000,
            &proof_2001(&f.env),
            &root_after_full_settle(&f.env),
            &2,
        );
        assert_eq!(epoch, 2);
        assert_eq!(vault.balance(), 800_000);
        let token_client = token::TokenClient::new(&f.env, &f.asset);
        assert_eq!(token_client.balance(&customer), 200_000);
        let snapshot = vault.liabilities().unwrap();
        assert_eq!(snapshot.total, 300_000);
        assert_eq!(snapshot.count, 2);
        // Epoch surplus was 500_000 and stays exactly that.
        assert_eq!(snapshot.held - snapshot.total, 500_000);
        vault.withdraw(&customer, &500_000);
        assert_eq!(
            vault.try_withdraw(&customer, &1),
            Err(Ok(VaultError::SolvencyBreach))
        );
    }

    #[test]
    fn settle_with_bad_proof_or_above_proven_balance_rejected() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        // Wrong customer balance: leaf does not fold to the root.
        assert_eq!(
            vault.try_settle(
                &customer,
                &10,
                &2001,
                &199_999,
                &proof_2001(&f.env),
                &root(8, &f.env),
                &2,
            ),
            Err(Ok(VaultError::InvalidProof))
        );
        // Customer not in the tree at all.
        assert_eq!(
            vault.try_settle(
                &customer,
                &10,
                &9999,
                &200_000,
                &proof_2001(&f.env),
                &root(8, &f.env),
                &2,
            ),
            Err(Ok(VaultError::InvalidProof))
        );
        // Valid proof, amount above the proven balance.
        assert_eq!(
            vault.try_settle(
                &customer,
                &200_001,
                &2001,
                &200_000,
                &proof_2001(&f.env),
                &root(8, &f.env),
                &2,
            ),
            Err(Ok(VaultError::ExceedsCustomerBalance))
        );
        // Count cannot change inside settle.
        assert_eq!(
            vault.try_settle(
                &customer,
                &10,
                &2001,
                &200_000,
                &proof_2001(&f.env),
                &root(8, &f.env),
                &1,
            ),
            Err(Ok(VaultError::InvalidProof))
        );
        assert_eq!(vault.balance(), 1_000_000);
        assert_eq!(vault.liabilities().unwrap().total, 500_000);
    }

    #[test]
    fn settle_above_total_or_without_liabilities_rejected() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        assert_eq!(
            vault.try_settle(
                &customer,
                &10,
                &2001,
                &200_000,
                &proof_2001(&f.env),
                &root(1, &f.env),
                &2,
            ),
            Err(Ok(VaultError::NoLiabilities))
        );
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        assert_eq!(
            vault.try_settle(
                &customer,
                &500_001,
                &2001,
                &200_000,
                &proof_2001(&f.env),
                &root(8, &f.env),
                &2,
            ),
            Err(Ok(VaultError::LiabilitiesDecrease))
        );
        assert_eq!(
            vault.try_settle(
                &customer,
                &0,
                &2001,
                &200_000,
                &proof_2001(&f.env),
                &root(8, &f.env),
                &2,
            ),
            Err(Ok(VaultError::InvalidAmount))
        );
        assert_eq!(vault.balance(), 1_000_000);
        assert_eq!(vault.liabilities().unwrap().total, 500_000);
    }

    #[test]
    fn fresh_deposit_after_epoch_locked_until_next_epoch() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let operator = Address::generate(&f.env);
        // Epoch: held 1_000_000, total 600_000, surplus 400_000.
        vault.publish_liabilities(&root(9, &f.env), &600_000, &3);
        // A fresh customer deposit lands after the epoch.
        StellarAssetClient::new(&f.env, &f.asset).mint(&f.vault_id, &100_000);
        assert_eq!(vault.balance(), 1_100_000);
        // The stale total makes 500_000 look like surplus, but only
        // the 400_000 that existed at epoch time may leave.
        assert_eq!(
            vault.try_withdraw(&operator, &400_001),
            Err(Ok(VaultError::SolvencyBreach))
        );
        vault.withdraw(&operator, &400_000);
        assert_eq!(vault.balance(), 700_000);
        assert_eq!(
            vault.try_withdraw(&operator, &1),
            Err(Ok(VaultError::SolvencyBreach))
        );
        // Next epoch accounts for the fresh deposit: total rises to
        // 700_000 and the pooled balance is fully locked behind it.
        vault.publish_liabilities(&root(10, &f.env), &700_000, &4);
        assert_eq!(
            vault.try_withdraw(&operator, &1),
            Err(Ok(VaultError::SolvencyBreach))
        );
    }

    #[test]
    fn settle_does_not_unlock_fresh_deposit() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.register_payout(&2001, &customer);
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        StellarAssetClient::new(&f.env, &f.asset).mint(&f.vault_id, &100_000);
        vault.settle(
            &customer,
            &200_000,
            &2001,
            &200_000,
            &proof_2001(&f.env),
            &root_after_full_settle(&f.env),
            &2,
        );
        // Pooled 900_000, total 300_000, epoch surplus still
        // 500_000. The fresh 100_000 stays locked.
        assert_eq!(
            vault.try_withdraw(&customer, &500_001),
            Err(Ok(VaultError::SolvencyBreach))
        );
        vault.withdraw(&customer, &500_000);
        assert_eq!(vault.balance(), 400_000);
    }

    #[test]
    fn settle_to_unregistered_or_wrong_recipient_rejected() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        let operator = Address::generate(&f.env);
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        // No payout registered yet: settle cannot pay anyone.
        assert_eq!(
            vault.try_settle(
                &customer,
                &200_000,
                &2001,
                &200_000,
                &proof_2001(&f.env),
                &root_after_full_settle(&f.env),
                &2,
            ),
            Err(Ok(VaultError::PayoutNotRegistered))
        );
        // Registered to the customer: operator cannot settle to
        // itself, even with a valid proof and honest root.
        vault.register_payout(&2001, &customer);
        assert_eq!(
            vault.try_settle(
                &operator,
                &200_000,
                &2001,
                &200_000,
                &proof_2001(&f.env),
                &root_after_full_settle(&f.env),
                &2,
            ),
            Err(Ok(VaultError::PayoutMismatch))
        );
        assert_eq!(vault.balance(), 1_000_000);
        assert_eq!(vault.liabilities().unwrap().total, 500_000);
    }

    #[test]
    fn settle_with_tampered_new_root_rejected() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.register_payout(&2001, &customer);
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        // Honest recipient and proof, but the supplied fresh root
        // is not the transition root: rejected, nothing moves.
        assert_eq!(
            vault.try_settle(
                &customer,
                &200_000,
                &2001,
                &200_000,
                &proof_2001(&f.env),
                &root(8, &f.env),
                &2,
            ),
            Err(Ok(VaultError::RootTransitionMismatch))
        );
        // Partial settle with the exact transition root passes:
        // leaf 2001 200_000 -> 150_000, sibling unchanged.
        let partial_root = hex32(
            &f.env,
            "081dd4f8f46e13e7ef9171cab413cc9cc873ca528ef6843a617ab8f00d0f696d",
        );
        let epoch = vault.settle(
            &customer,
            &50_000,
            &2001,
            &200_000,
            &proof_2001(&f.env),
            &partial_root,
            &2,
        );
        assert_eq!(epoch, 2);
        assert_eq!(vault.liabilities().unwrap().total, 450_000);
        assert_eq!(vault.liabilities().unwrap().root, partial_root);
    }

    #[test]
    fn payout_registry_auth_rules() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        let other = Address::generate(&f.env);
        vault.register_payout(&2001, &customer);
        // Second registration for the same ID is rejected.
        assert_eq!(
            vault.try_register_payout(&2001, &other),
            Err(Ok(VaultError::PayoutAlreadyRegistered))
        );
        // Change with old plus new authorization works.
        vault.change_payout(&2001, &other);
        assert_eq!(vault.payout_of(&2001), Some(other.clone()));
        // Without any authorization entries, register and change
        // both fail: the operator alone cannot redirect payout.
        f.env.mock_auths(&[]);
        assert!(vault.try_register_payout(&2002, &customer).is_err());
        assert!(vault.try_change_payout(&2001, &customer).is_err());
        assert_eq!(vault.payout_of(&2001), Some(other));
    }

    #[test]
    fn customer_claims_exit_without_operator() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.register_payout(&2001, &customer);
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        // No admin authorization in the claim path: the customer
        // payout signature alone exits the full proven balance.
        let epoch = vault.claim_exit(
            &200_000,
            &2001,
            &200_000,
            &proof_2001(&f.env),
            &root_after_full_settle(&f.env),
            &2,
        );
        assert_eq!(epoch, 2);
        let token_client = token::TokenClient::new(&f.env, &f.asset);
        assert_eq!(token_client.balance(&customer), 200_000);
        assert_eq!(vault.liabilities().unwrap().total, 300_000);
        // Double claim with the old proof: the root moved, the
        // same proof no longer folds to the published root.
        assert_eq!(
            vault.try_claim_exit(
                &200_000,
                &2001,
                &200_000,
                &proof_2001(&f.env),
                &root_after_full_settle(&f.env),
                &2,
            ),
            Err(Ok(VaultError::InvalidProof))
        );
    }

    #[test]
    fn fake_or_unsigned_claim_rejected() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.register_payout(&2001, &customer);
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        // Fake balance in the proof.
        assert_eq!(
            vault.try_claim_exit(
                &10,
                &2001,
                &199_999,
                &proof_2001(&f.env),
                &root_after_full_settle(&f.env),
                &2,
            ),
            Err(Ok(VaultError::InvalidProof))
        );
        // Above the proven balance.
        assert_eq!(
            vault.try_claim_exit(
                &200_001,
                &2001,
                &200_000,
                &proof_2001(&f.env),
                &root_after_full_settle(&f.env),
                &2,
            ),
            Err(Ok(VaultError::ExceedsCustomerBalance))
        );
        // Tampered transition root.
        assert_eq!(
            vault.try_claim_exit(
                &200_000,
                &2001,
                &200_000,
                &proof_2001(&f.env),
                &root(8, &f.env),
                &2,
            ),
            Err(Ok(VaultError::RootTransitionMismatch))
        );
        // No authorization entries: the payout signature is
        // required, the operator cannot claim for the customer.
        f.env.mock_auths(&[]);
        assert!(vault
            .try_claim_exit(
                &200_000,
                &2001,
                &200_000,
                &proof_2001(&f.env),
                &root_after_full_settle(&f.env),
                &2,
            )
            .is_err());
        assert_eq!(vault.balance(), 1_000_000);
    }

    #[test]
    fn uninitialized_vault_rejects_calls() {
        let env = Env::default();
        env.mock_all_auths();
        let vault_id = env.register(MuxPortVault, ());
        let vault = MuxPortVaultClient::new(&env, &vault_id);
        let customer = Address::generate(&env);
        assert_eq!(vault.try_balance(), Err(Ok(VaultError::NotInitialized)));
        assert_eq!(
            vault.try_withdraw(&customer, &10),
            Err(Ok(VaultError::NotInitialized))
        );
    }
}
