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
//! balance below the published total. Every published epoch root
//! is kept on chain, and a customer can claim against any of
//! them, so an operator who omits a customer from a newer root
//! cannot kill that customer exit: the older proof still pays,
//! capped by what that customer has already been paid since
//! that epoch. Pause blocks operator operations only, never
//! customer exit.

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
    UnknownEpoch = 16,
    CreditNotBacked = 17,
    CheckpointMissing = 18,
    RefreshRangeTooLarge = 19,
}

/// Hard per-transaction bound for grouped checkpoint refresh.
/// A keeper refreshes long histories in ranges of at most this
/// many entries, so one refresh transaction stays bounded no
/// matter how many payouts a customer has accumulated.
pub const MAX_REFRESH_CHECKPOINTS_PER_TX: u32 = 64;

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
    /// Every published liabilities epoch, kept at maximum protocol TTL, refreshable by anyone, so a
    /// customer omitted from a newer root can still claim
    /// against the epoch that included them.
    Epoch(u64),
    /// Proven payout recorded against the epoch it created, per
    /// customer. A claim against an older epoch is capped at the
    /// proven balance minus everything paid to that customer in
    /// later epochs, so no proof can ever pay twice.
    PaidAt(u64, u64),
    /// Cumulative legitimate credit recorded for a customer.
    /// Every proven payout is capped at credited minus paid
    /// cumulative, so reallocating another customer balance
    /// into a fresh root at the same total cannot resurrect a
    /// balance that was already paid.
    Credited(u64),
    /// Cumulative proven payouts to a customer, all epochs.
    PaidTotal(u64),
    /// One cumulative payout checkpoint (epoch, paid total
    /// after that epoch) for one customer, at a sequential
    /// index. Each checkpoint is its own small entry, never an
    /// unbounded Vec in one entry, so no single storage value
    /// grows with the number of payouts.
    PaidCheckpoint(u64, u32),
    /// Number of PaidCheckpoint entries for one customer.
    /// paid_after binary-searches checkpoint indexes, reading
    /// O(log payouts) small entries, never the whole history
    /// and never one entry per epoch since the proof.
    PaidCheckpointMeta(u64),
    /// Credits recorded since the last publish. The next
    /// publish total must rise by at least this much, so a
    /// credit cannot be backed by shrinking another leaf.
    PendingCredits,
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
    /// Sum proven by this root. Equals total at publish time. A
    /// historical claim lowers the accounting total while the
    /// latest root stays untouched, so the two can differ until
    /// the next publish; inclusion proofs always verify against
    /// root_total, solvency always against total.
    pub root_total: i128,
    /// Epoch at which this root was published. A historical
    /// claim creates a new accounting epoch that inherits the
    /// previous root and its root_epoch, so payments recorded
    /// after root_epoch cap every later claim on that root.
    pub root_epoch: u64,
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

#[contracttype]
#[derive(Clone)]
pub struct PaidCheckpoint {
    pub epoch: u64,
    pub cumulative: i128,
}

fn extend_ttl(env: &Env) {
    // Maximum protocol TTL, refreshed on every state-changing call.
    // Entries still expire if nobody touches the vault for the full
    // maximum window, so refresh() below is permissionless: anyone,
    // including a customer protecting their own exit, can extend.
    let max = env.storage().max_ttl();
    env.storage().instance().extend_ttl(max / 2, max);
}

fn extend_persistent(env: &Env, key: &DataKey) {
    let max = env.storage().max_ttl();
    env.storage().persistent().extend_ttl(key, max / 2, max);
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

fn store_epoch(env: &Env, snapshot: &Liabilities) {
    let key = DataKey::Epoch(snapshot.epoch);
    env.storage().persistent().set(&key, snapshot);
    extend_persistent(env, &key);
}

/// Everything paid to this customer in epochs after `epoch`.
/// This is the double-claim cap: a proof from `epoch` can only
/// ever pay its proven balance minus this sum, no matter how
/// many newer roots omit, shrink, or repeat the customer.
fn checkpoint_count(env: &Env, customer_id: u64) -> u32 {
    let key = DataKey::PaidCheckpointMeta(customer_id);
    let count: u32 = env.storage().persistent().get(&key).unwrap_or(0);
    if count > 0 {
        extend_persistent(env, &key);
    }
    count
}

fn checkpoint_at(
    env: &Env,
    customer_id: u64,
    index: u32,
) -> Result<PaidCheckpoint, VaultError> {
    let key = DataKey::PaidCheckpoint(customer_id, index);
    // A checkpoint can be absent after TTL expiry while the meta
    // count survives. Fail closed with a typed error instead of
    // trapping, and never treat missing history as zero paid:
    // that would silently reopen a spent double-claim cap.
    let checkpoint: PaidCheckpoint = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(VaultError::CheckpointMissing)?;
    extend_persistent(env, &key);
    Ok(checkpoint)
}

fn paid_after(
    env: &Env,
    customer_id: u64,
    epoch: u64,
    _latest_epoch: u64,
) -> Result<i128, VaultError> {
    // O(log payouts) small entries: binary search checkpoint
    // indexes by epoch. Each checkpoint is a separate entry,
    // so neither one unbounded Vec nor the whole history is
    // ever loaded, however many payouts or epochs came before.
    let count = checkpoint_count(env, customer_id);
    if count == 0 {
        return Ok(0);
    }
    let total = checkpoint_at(env, customer_id, count - 1)?.cumulative;
    let mut lo = 0u32;
    let mut hi = count;
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        if checkpoint_at(env, customer_id, mid)?.epoch <= epoch {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    let before = if lo == 0 {
        0
    } else {
        checkpoint_at(env, customer_id, lo - 1)?.cumulative
    };
    Ok(total - before)
}

fn record_paid(env: &Env, customer_id: u64, epoch: u64, amount: i128) -> Result<(), VaultError> {
    let key = DataKey::PaidAt(customer_id, epoch);
    let previous: i128 = env.storage().persistent().get(&key).unwrap_or(0);
    env.storage().persistent().set(&key, &(previous + amount));
    extend_persistent(env, &key);
    let total_key = DataKey::PaidTotal(customer_id);
    let paid_total: i128 = env.storage().persistent().get(&total_key).unwrap_or(0);
    let new_total = paid_total + amount;
    env.storage().persistent().set(&total_key, &new_total);
    extend_persistent(env, &total_key);
    let count = checkpoint_count(env, customer_id);
    let checkpoint = PaidCheckpoint { epoch, cumulative: new_total };
    if count > 0 && checkpoint_at(env, customer_id, count - 1)?.epoch == epoch {
        // Same epoch as the last payout: fold into that entry.
        let key = DataKey::PaidCheckpoint(customer_id, count - 1);
        env.storage().persistent().set(&key, &checkpoint);
        extend_persistent(env, &key);
    } else {
        let key = DataKey::PaidCheckpoint(customer_id, count);
        env.storage().persistent().set(&key, &checkpoint);
        extend_persistent(env, &key);
        let meta_key = DataKey::PaidCheckpointMeta(customer_id);
        env.storage().persistent().set(&meta_key, &(count + 1));
        extend_persistent(env, &meta_key);
    }
    Ok(())
}

fn credited_of(env: &Env, customer_id: u64) -> i128 {
    env.storage().persistent().get(&DataKey::Credited(customer_id)).unwrap_or(0)
}

fn paid_total_of(env: &Env, customer_id: u64) -> i128 {
    env.storage().persistent().get(&DataKey::PaidTotal(customer_id)).unwrap_or(0)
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
    /// Epoch whose root proved this payout. Below the latest
    /// root epoch means a historical claim by a customer the
    /// newer root omitted.
    pub source_epoch: u64,
}

#[contractevent]
pub struct CreditRecorded {
    #[topic]
    pub customer_id: u64,
    pub amount: i128,
    pub credited_total: i128,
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
        if is_paused(&env) {
            return Err(VaultError::Paused);
        }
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
        let pending_credits: i128 = env
            .storage()
            .instance()
            .get(&DataKey::PendingCredits)
            .unwrap_or(0);
        if let Some(previous) = Self::liabilities(env.clone()) {
            if total < previous.total {
                return Err(VaultError::LiabilitiesDecrease);
            }
            // Credits recorded since the last publish must be
            // backed by a total increase of at least that much.
            // Publishing them at an unchanged total would fund
            // one customer by shrinking another leaf.
            if total - previous.total < pending_credits {
                return Err(VaultError::CreditNotBacked);
            }
            // Resurrection guard: the total may only rise by money
            // that actually arrived since the previous epoch
            // snapshot. Republishing a paid customer balance at
            // the same amount needs a total increase with no new
            // pooled inflow behind it, and is rejected. A genuine
            // new deposit raises the pooled balance first, so a
            // genuine re-credit passes. Operator money deposited
            // to back an increase also passes, and then the claim
            // is paid from that backing, not from other customers.
            let increase = total - previous.total;
            let inflow = held - previous.held;
            if increase > inflow {
                return Err(VaultError::LiabilitiesExceedBalance);
            }
        } else if total < pending_credits {
            return Err(VaultError::CreditNotBacked);
        }
        env.storage()
            .instance()
            .set(&DataKey::PendingCredits, &0i128);
        let epoch = Self::liabilities(env.clone()).map(|l| l.epoch + 1).unwrap_or(1);
        let snapshot = Liabilities {
            root: root.clone(),
            total,
            count,
            epoch,
            held,
            root_total: total,
            root_epoch: epoch,
        };
        env.storage()
            .instance()
            .set(&DataKey::Liabilities, &snapshot);
        store_epoch(&env, &snapshot);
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

    /// Record a legitimate customer credit, attributed to that
    /// customer, before it enters a published root. Admin only.
    /// Bounded by pooled inflow not yet allocated since the
    /// last epoch snapshot, so credits cannot exceed money
    /// that actually arrived. The next publish must raise the
    /// total by at least the pending credits. Every payout is
    /// capped at cumulative credited minus cumulative paid,
    /// which is what stops a same-total reallocation root from
    /// paying an already-paid balance again.
    pub fn record_credit(
        env: Env,
        customer_id: u64,
        amount: i128,
    ) -> Result<i128, VaultError> {
        let admin = admin(&env)?;
        admin.require_auth();
        if is_paused(&env) {
            return Err(VaultError::Paused);
        }
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let asset = asset(&env)?;
        let held = token::TokenClient::new(&env, &asset)
            .balance(&env.current_contract_address());
        let snapshot_held = Self::liabilities(env.clone()).map(|l| l.held).unwrap_or(0);
        let pending: i128 = env
            .storage()
            .instance()
            .get(&DataKey::PendingCredits)
            .unwrap_or(0);
        if pending + amount > held - snapshot_held {
            return Err(VaultError::CreditNotBacked);
        }
        let key = DataKey::Credited(customer_id);
        let credited_total = credited_of(&env, customer_id) + amount;
        env.storage().persistent().set(&key, &credited_total);
        extend_persistent(&env, &key);
        env.storage()
            .instance()
            .set(&DataKey::PendingCredits, &(pending + amount));
        extend_ttl(&env);
        CreditRecorded { customer_id, amount, credited_total }.publish(&env);
        Ok(credited_total)
    }

    /// Cumulative legitimate credit recorded for a customer.
    pub fn credited(env: Env, customer_id: u64) -> i128 {
        credited_of(&env, customer_id)
    }

    /// Cumulative proven payouts to a customer, all epochs.
    pub fn paid_total(env: Env, customer_id: u64) -> i128 {
        paid_total_of(&env, customer_id)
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
        extend_persistent(&env, &key);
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
        extend_persistent(&env, &key);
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
            0,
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
        source_epoch: u64,
    ) -> Result<u64, VaultError> {
        let latest = Self::liabilities(env.clone()).ok_or(VaultError::NoLiabilities)?;
        // source_epoch 0 means the latest published root (settle,
        // and claim_exit against the current epoch). Any other
        // value is a historical epoch the customer proves
        // against, used when a newer root omitted them.
        let historical = source_epoch != 0 && source_epoch != latest.root_epoch;
        let source = if historical {
            env.storage()
                .persistent()
                .get::<DataKey, Liabilities>(&DataKey::Epoch(source_epoch))
                .ok_or(VaultError::UnknownEpoch)?
        } else {
            latest.clone()
        };
        if amount > latest.total {
            return Err(VaultError::LiabilitiesDecrease);
        }
        if !historical && count != latest.count {
            return Err(VaultError::InvalidProof);
        }
        if !verify_inclusion(
            &env,
            customer_id,
            customer_balance,
            proof,
            &source.root,
            source.root_total,
        ) {
            return Err(VaultError::InvalidProof);
        }
        // Double-claim cap: this proof can only pay what is left
        // of its proven balance after every payout recorded in
        // later epochs, settle and claim alike.
        let already_paid = paid_after(env, customer_id, source.root_epoch, latest.epoch)?;
        if amount > customer_balance - already_paid {
            return Err(VaultError::ExceedsCustomerBalance);
        }
        // Cumulative entitlement cap, independent of which root
        // proves the balance: a fresh root reallocating another
        // customer balance at the same total resets root_epoch,
        // so paid_after alone would forget earlier payouts.
        // Credited minus paid cumulative never forgets.
        if amount > credited_of(env, customer_id) - paid_total_of(env, customer_id) {
            return Err(VaultError::ExceedsCustomerBalance);
        }
        if env.storage().persistent().has(&DataKey::Credited(customer_id)) {
            extend_persistent(env, &DataKey::Credited(customer_id));
        }
        if env.storage().persistent().has(&DataKey::PaidTotal(customer_id)) {
            extend_persistent(env, &DataKey::PaidTotal(customer_id));
        }
        extend_persistent(env, &DataKey::Epoch(source.epoch));
        let registered: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Payout(customer_id))
            .ok_or(VaultError::PayoutNotRegistered)?;
        extend_persistent(env, &DataKey::Payout(customer_id));
        if *to != registered {
            return Err(VaultError::PayoutMismatch);
        }
        // Latest-root payout: the fresh root must be the exact
        // transition, leaf reduced by everything already paid
        // against this root plus this amount, so a historical
        // claim cannot be paid again through the latest root.
        // Historical payout: the latest root is untouched, the
        // supplied root and count are ignored, and only the
        // accounting total falls.
        let (new_root, new_root_total, new_root_epoch, new_count) = if historical {
            (
                latest.root.clone(),
                latest.root_total,
                latest.root_epoch,
                latest.count,
            )
        } else {
            let expected_root = transition_root(
                &env,
                customer_id,
                customer_balance - already_paid - amount,
                proof,
            );
            if root != expected_root {
                return Err(VaultError::RootTransitionMismatch);
            }
            (root, latest.root_total - already_paid - amount, latest.epoch + 1, count)
        };
        let asset = asset(&env)?;
        let client = token::TokenClient::new(&env, &asset);
        let held = client.balance(&env.current_contract_address());
        if amount > held {
            return Err(VaultError::InsufficientBalance);
        }
        let total = latest.total - amount;
        let epoch = latest.epoch + 1;
        client.transfer(&env.current_contract_address(), to, &amount);
        let snapshot = Liabilities {
            root: new_root,
            total,
            count: new_count,
            epoch,
            // Preserve the epoch surplus exactly: a proven payout
            // must not unlock deposits that landed after the epoch.
            held: latest.held - amount,
            root_total: new_root_total,
            root_epoch: new_root_epoch,
        };
        env.storage()
            .instance()
            .set(&DataKey::Liabilities, &snapshot);
        store_epoch(env, &snapshot);
        record_paid(env, customer_id, epoch, amount)?;
        extend_ttl(&env);
        Settled {
            to: to.clone(),
            customer_id,
            amount,
            epoch,
            total,
            source_epoch: source.root_epoch,
        }
        .publish(&env);
        Ok(epoch)
    }

    /// Customer exit without the operator. The customer proves
    /// their balance inside a published root, signs the claim
    /// with their registered payout address, and the contract
    /// pays that registered address directly. No admin
    /// authorization is required or accepted as a substitute,
    /// and pause does not block this path: pause stops operator
    /// operations, never customer exit, so an operator who
    /// refuses, disappears, is compromised, or pauses the vault
    /// cannot hold customer money that entered a published
    /// epoch.
    ///
    /// `epoch` names the published epoch whose root proves the
    /// balance. Pass the latest root epoch for a normal exit
    /// with a verified root transition, or any older published
    /// epoch if a newer root omitted or shrank this customer:
    /// every published root is kept on chain, and the claim is
    /// capped at the proven balance minus everything already
    /// paid to this customer in later epochs, so the same
    /// balance can never be claimed twice across epochs, settle
    /// included. Honest bound: a balance that never entered any
    /// published epoch cannot claim, and a historical claim
    /// still needs pooled funds and accounting total to cover
    /// it, so an operator who first pays out inflated balances
    /// to others can leave the pool short. Omission alone no
    /// longer kills the exit.
    pub fn claim_exit(
        env: Env,
        amount: i128,
        customer_id: u64,
        customer_balance: i128,
        proof: Vec<ProofStep>,
        root: BytesN<32>,
        count: u32,
        epoch: u64,
    ) -> Result<u64, VaultError> {
        // Deliberately no pause check here. Pause is an operator
        // brake, not a customer lock.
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
            epoch,
        )
    }

    /// One published liabilities epoch by number, kept at maximum TTL
    /// so omitted customers can still prove and claim.
    pub fn epoch_snapshot(env: Env, epoch: u64) -> Option<Liabilities> {
        env.storage().persistent().get(&DataKey::Epoch(epoch))
    }

    /// Everything already paid to a customer in epochs after
    /// `epoch`. A claim against `epoch` is capped at the proven
    /// balance minus this amount.
    pub fn paid_after_epoch(
        env: Env,
        customer_id: u64,
        epoch: u64,
    ) -> Result<i128, VaultError> {
        match Self::liabilities(env.clone()) {
            Some(latest) => paid_after(&env, customer_id, epoch, latest.epoch),
            None => Ok(0),
        }
    }

    /// Number of payout checkpoints stored for a customer, one
    /// small entry each. Zero means never paid a proven payout.
    pub fn paid_checkpoint_count(env: Env, customer_id: u64) -> u32 {
        checkpoint_count(&env, customer_id)
    }

    /// Permissionless TTL refresh for one payout checkpoint
    /// entry, so a customer can keep every piece of their exit
    /// state alive without the operator.
    pub fn refresh_checkpoint(env: Env, customer_id: u64, index: u32) {
        extend_ttl(&env);
        let key = DataKey::PaidCheckpoint(customer_id, index);
        if env.storage().persistent().has(&key) {
            extend_persistent(&env, &key);
        }
        let meta_key = DataKey::PaidCheckpointMeta(customer_id);
        if env.storage().persistent().has(&meta_key) {
            extend_persistent(&env, &meta_key);
        }
    }

    /// Permissionless grouped TTL refresh for a bounded range of
    /// payout checkpoints. At most
    /// MAX_REFRESH_CHECKPOINTS_PER_TX entries per transaction;
    /// longer histories are refreshed range by range, which is
    /// exactly what the SDK keeper path does after reading
    /// paid_checkpoint_count. Missing entries are skipped and
    /// not counted, never a trap. Returns how many checkpoint
    /// entries were actually extended.
    pub fn refresh_checkpoints(
        env: Env,
        customer_id: u64,
        start_index: u32,
        count: u32,
    ) -> Result<u32, VaultError> {
        if count > MAX_REFRESH_CHECKPOINTS_PER_TX {
            return Err(VaultError::RefreshRangeTooLarge);
        }
        extend_ttl(&env);
        let meta_key = DataKey::PaidCheckpointMeta(customer_id);
        if env.storage().persistent().has(&meta_key) {
            extend_persistent(&env, &meta_key);
        }
        let mut refreshed = 0u32;
        let mut index = start_index;
        while index < start_index.saturating_add(count) {
            let key = DataKey::PaidCheckpoint(customer_id, index);
            if env.storage().persistent().has(&key) {
                extend_persistent(&env, &key);
                refreshed += 1;
            }
            index += 1;
        }
        Ok(refreshed)
    }

    /// Latest published liabilities snapshot, if any.
    pub fn liabilities(env: Env) -> Option<Liabilities> {
        env.storage().instance().get(&DataKey::Liabilities)
    }

    /// Permissionless TTL refresh. Anyone may extend the instance,
    /// one epoch record, one payout registration, and one paid
    /// record, so a customer can keep their own exit alive without
    /// the operator. Pass 0 to skip a part. No authorization: this
    /// only pays rent to keep existing state, it changes nothing.
    pub fn refresh(env: Env, epoch: u64, customer_id: u64, paid_epoch: u64) {
        extend_ttl(&env);
        if epoch != 0 && env.storage().persistent().has(&DataKey::Epoch(epoch)) {
            extend_persistent(&env, &DataKey::Epoch(epoch));
        }
        if customer_id != 0 && env.storage().persistent().has(&DataKey::Payout(customer_id)) {
            extend_persistent(&env, &DataKey::Payout(customer_id));
        }
        if customer_id != 0 && env.storage().persistent().has(&DataKey::Credited(customer_id)) {
            extend_persistent(&env, &DataKey::Credited(customer_id));
        }
        if customer_id != 0 && env.storage().persistent().has(&DataKey::PaidTotal(customer_id)) {
            extend_persistent(&env, &DataKey::PaidTotal(customer_id));
        }
        if customer_id != 0
            && env
                .storage()
                .persistent()
                .has(&DataKey::PaidCheckpointMeta(customer_id))
        {
            extend_persistent(&env, &DataKey::PaidCheckpointMeta(customer_id));
        }
        if customer_id != 0
            && paid_epoch != 0
            && env
                .storage()
                .persistent()
                .has(&DataKey::PaidAt(customer_id, paid_epoch))
        {
            extend_persistent(&env, &DataKey::PaidAt(customer_id, paid_epoch));
        }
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
    use soroban_sdk::testutils::{Address as _, Ledger as _};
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
        // Equal totals publish. Higher totals publish only when
        // new money actually arrived to back the increase.
        vault.publish_liabilities(&root(8, &f.env), &600_000, &3);
        StellarAssetClient::new(&f.env, &f.asset).mint(&f.vault_id, &100_000);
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

    fn proof_2002(env: &Env) -> Vec<ProofStep> {
        let mut proof = Vec::new(env);
        proof.push_back(ProofStep {
            sibling_hash: hex32(
                env,
                "348e37f95a7ccd55cad129f46cc11a00f27adc8051aab4af3f0d57cd296ffaa1",
            ),
            sibling_sum: 200_000,
            sibling_is_left: true,
        });
        proof
    }

    // Omission tree: only account 2001, inflated to the whole
    // 500_000 total, account 2002 gone. Single leaf root.
    fn omission_root(env: &Env) -> BytesN<32> {
        hex32(
            env,
            "22133d64471de467f58db05fe3b5236c54e7c8c44600b09b774d50ddcfc25f82",
        )
    }

    fn credit_tree(vault: &MuxPortVaultClient) {
        vault.record_credit(&2001, &200_000);
        vault.record_credit(&2002, &300_000);
    }

    #[test]
    fn settle_pays_customer_and_lowers_total_atomically() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.register_payout(&2001, &customer);
        assert_eq!(vault.payout_of(&2001), Some(customer.clone()));
        credit_tree(&vault);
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
        credit_tree(&vault);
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
        credit_tree(&vault);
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
        credit_tree(&vault);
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
        credit_tree(&vault);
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
        credit_tree(&vault);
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
        credit_tree(&vault);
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
            &1,
        );
        assert_eq!(epoch, 2);
        let token_client = token::TokenClient::new(&f.env, &f.asset);
        assert_eq!(token_client.balance(&customer), 200_000);
        assert_eq!(vault.liabilities().unwrap().total, 300_000);
        // Double claim with the old proof: the proof still folds
        // to epoch 1, but the paid cap for that epoch is spent.
        assert_eq!(
            vault.try_claim_exit(
                &200_000,
                &2001,
                &200_000,
                &proof_2001(&f.env),
                &root_after_full_settle(&f.env),
                &2,
                &1,
            ),
            Err(Ok(VaultError::ExceedsCustomerBalance))
        );
    }

    #[test]
    fn fake_or_unsigned_claim_rejected() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.register_payout(&2001, &customer);
        credit_tree(&vault);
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
                &1,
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
                &1,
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
                &1,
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
                &1,
            )
            .is_err());
        assert_eq!(vault.balance(), 1_000_000);
    }

    #[test]
    fn pause_blocks_operator_never_customer_exit() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.register_payout(&2001, &customer);
        credit_tree(&vault);
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        vault.pause();
        assert!(vault.paused());
        // Operator operations stop.
        assert_eq!(
            vault.try_withdraw(&customer, &10),
            Err(Ok(VaultError::Paused))
        );
        assert_eq!(
            vault.try_publish_liabilities(&tree_root(&f.env), &500_000, &2),
            Err(Ok(VaultError::Paused))
        );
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
            Err(Ok(VaultError::Paused))
        );
        // Customer exit stays open, payout signature only.
        let epoch = vault.claim_exit(
            &200_000,
            &2001,
            &200_000,
            &proof_2001(&f.env),
            &root_after_full_settle(&f.env),
            &2,
            &1,
        );
        assert_eq!(epoch, 2);
        let token_client = token::TokenClient::new(&f.env, &f.asset);
        assert_eq!(token_client.balance(&customer), 200_000);
        assert_eq!(vault.liabilities().unwrap().total, 300_000);
        vault.unpause();
        assert!(!vault.paused());
    }

    #[test]
    fn omitted_customer_claims_historical_epoch() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let first = Address::generate(&f.env);
        let second = Address::generate(&f.env);
        vault.register_payout(&2001, &first);
        vault.register_payout(&2002, &second);
        credit_tree(&vault);
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        // Operator omits 2002, inflates 2001 to the same total.
        vault.publish_liabilities(&omission_root(&f.env), &500_000, &1);
        assert_eq!(vault.liabilities().unwrap().epoch, 2);
        assert_eq!(vault.epoch_snapshot(&1).unwrap().total, 500_000);
        // Historical claim against epoch 1 still pays in full.
        let epoch = vault.claim_exit(
            &300_000,
            &2002,
            &300_000,
            &proof_2002(&f.env),
            &omission_root(&f.env),
            &1,
            &1,
        );
        assert_eq!(epoch, 3);
        let token_client = token::TokenClient::new(&f.env, &f.asset);
        assert_eq!(token_client.balance(&second), 300_000);
        let snapshot = vault.liabilities().unwrap();
        assert_eq!(snapshot.total, 200_000);
        assert_eq!(snapshot.root, omission_root(&f.env));
        assert_eq!(snapshot.root_epoch, 2);
        assert_eq!(vault.paid_after_epoch(&2002, &1), 300_000);
        // Second historical claim: cap is exhausted.
        assert_eq!(
            vault.try_claim_exit(
                &1,
                &2002,
                &300_000,
                &proof_2002(&f.env),
                &omission_root(&f.env),
                &1,
                &1,
            ),
            Err(Ok(VaultError::ExceedsCustomerBalance))
        );
        // Unknown epoch is rejected, not guessed.
        assert_eq!(
            vault.try_claim_exit(
                &1,
                &2002,
                &300_000,
                &proof_2002(&f.env),
                &omission_root(&f.env),
                &1,
                &99,
            ),
            Err(Ok(VaultError::UnknownEpoch))
        );
        assert_eq!(vault.balance(), 700_000);
    }

    #[test]
    fn settle_then_historical_claim_same_balance_rejected() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.register_payout(&2001, &customer);
        credit_tree(&vault);
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        vault.settle(
            &customer,
            &200_000,
            &2001,
            &200_000,
            &proof_2001(&f.env),
            &root_after_full_settle(&f.env),
            &2,
        );
        // Same epoch 1 proof, balance already paid by settle.
        assert_eq!(
            vault.try_claim_exit(
                &1,
                &2001,
                &200_000,
                &proof_2001(&f.env),
                &root_after_full_settle(&f.env),
                &2,
                &1,
            ),
            Err(Ok(VaultError::ExceedsCustomerBalance))
        );
    }

    #[test]
    fn historical_claim_then_settle_cannot_double_pay() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let first = Address::generate(&f.env);
        let second = Address::generate(&f.env);
        vault.register_payout(&2001, &first);
        vault.register_payout(&2002, &second);
        credit_tree(&vault);
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        vault.publish_liabilities(&omission_root(&f.env), &500_000, &1);
        // 2002 exits historically in full.
        vault.claim_exit(
            &300_000,
            &2002,
            &300_000,
            &proof_2002(&f.env),
            &omission_root(&f.env),
            &1,
            &1,
        );
        // Operator settles the inflated 2001 leaf in full: the
        // accounting total only has 200_000 left, so 500_000 is
        // rejected before any money moves.
        assert_eq!(
            vault.try_settle(
                &first,
                &500_000,
                &2001,
                &500_000,
                &Vec::new(&f.env),
                &root(8, &f.env),
                &1,
            ),
            Err(Ok(VaultError::LiabilitiesDecrease))
        );
        // Settling what accounting still covers works, with the
        // transition leaf reduced to 300_000.
        let settled_root = hex32(
            &f.env,
            "437d25259a2f41cb52dc5f24f8a93c48eff632c51c3d7988fdc3a9ebee599d7d",
        );
        vault.settle(
            &first,
            &200_000,
            &2001,
            &500_000,
            &Vec::new(&f.env),
            &settled_root,
            &1,
        );
        assert_eq!(vault.liabilities().unwrap().total, 0);
        assert_eq!(vault.balance(), 500_000);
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

    #[test]
    fn paid_balance_cannot_resurrect_without_new_inflow() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.register_payout(&2001, &customer);
        credit_tree(&vault);
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        vault.claim_exit(&200_000,&2001,&200_000,&proof_2001(&f.env),&root_after_full_settle(&f.env),&2,&1);
        assert_eq!(vault.liabilities().unwrap().total, 300_000);
        // Operator republishes the same paid balance, total back
        // to 500k, with no new money in the pool: rejected.
        assert_eq!(
            vault.try_publish_liabilities(&tree_root(&f.env), &500_000, &2),
            Err(Ok(VaultError::LiabilitiesExceedBalance))
        );
        // Genuine new deposit arrives, then the same root is a
        // genuine re-credit backed by inflow and passes.
        StellarAssetClient::new(&f.env, &f.asset).mint(&f.vault_id, &200_000);
        vault.record_credit(&2001, &200_000);
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        let epoch = vault.claim_exit(&200_000,&2001,&200_000,&proof_2001(&f.env),&root_after_full_settle(&f.env),&2,&3);
        assert_eq!(epoch, 4);
        let token_client = token::TokenClient::new(&f.env, &f.asset);
        assert_eq!(token_client.balance(&customer), 400_000);
    }

    #[test]
    fn refresh_extends_ttl_permissionless_near_expiry() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.register_payout(&2001, &customer);
        credit_tree(&vault);
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        // A real proven payout creates the PaidAt record whose
        // TTL refresh must keep alive.
        vault.claim_exit(&200_000, &2001, &200_000, &proof_2001(&f.env), &root_after_full_settle(&f.env), &2, &1);
        assert_eq!(vault.paid_after_epoch(&2001, &1), 200_000);
        let max = f.env.storage().max_ttl();
        assert!(max > 200_000);
        // Advance close to the old 200k ceiling: state must live.
        f.env.ledger().set_sequence_number(190_000);
        assert_eq!(vault.epoch_snapshot(&1).unwrap().total, 500_000);
        assert_eq!(vault.payout_of(&2001), Some(customer.clone()));
        // Anyone refreshes, no auth entries at all.
        f.env.mock_auths(&[]);
        vault.refresh(&1, &2001, &2);
        f.env.mock_all_auths();
        // Advance far past the old ceiling, still alive after refresh.
        f.env.ledger().set_sequence_number(400_000);
        assert_eq!(vault.epoch_snapshot(&1).unwrap().total, 500_000);
        assert_eq!(vault.payout_of(&2001), Some(customer));
        // The real PaidAt record, credited, and paid total all
        // survived past the old ceiling after permissionless refresh.
        assert_eq!(vault.paid_after_epoch(&2001, &1), 200_000);
        assert_eq!(vault.credited(&2001), 200_000);
        assert_eq!(vault.paid_total(&2001), 200_000);
    }

    #[test]
    fn same_total_reallocation_cannot_repay_paid_customer() {
        // Exact adversarial scenario: epoch 1 owes 2001 200k and
        // 2002 300k, total 500k. Operator omits 2002, inflating
        // 2001 to 500k at the same total. 2002 claims 300k
        // historically, total falls to 200k. Operator then
        // publishes 2001 0 and 2002 200k, total still 200k, zero
        // inflow. root_epoch resets, so paid_after forgets the
        // 300k, but credited minus paid cumulative does not.
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let first = Address::generate(&f.env);
        let second = Address::generate(&f.env);
        vault.register_payout(&2001, &first);
        vault.register_payout(&2002, &second);
        credit_tree(&vault);
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        vault.publish_liabilities(&omission_root(&f.env), &500_000, &1);
        vault.claim_exit(&300_000, &2002, &300_000, &proof_2002(&f.env), &omission_root(&f.env), &1, &1);
        assert_eq!(vault.liabilities().unwrap().total, 200_000);
        // Reallocation root: 2001 0, 2002 200k, total 200k.
        let realloc_root = hex32(&f.env, "91cd35ffd7807a859095566fe8bb3c93a5e0fb2aa9ceae08ee296ba626961918");
        vault.publish_liabilities(&realloc_root, &200_000, &2);
        let mut proof = Vec::new(&f.env);
        proof.push_back(ProofStep {
            sibling_hash: hex32(&f.env, "a8f6fc4ec65d384ff7664585a8da9b5e8d254d63b77071242cc913dfb1bc72a3"),
            sibling_sum: 0,
            sibling_is_left: true,
        });
        let zero_root = hex32(&f.env, "2f6cca17b5e3d725d74f2393deb9072802fb2496eae774256e7ec9a600701ddc");
        // Second claim of the reallocated 200k is rejected: 2002
        // was credited 300k and already paid 300k cumulative.
        assert_eq!(
            vault.try_claim_exit(&200_000, &2002, &200_000, &proof, &zero_root, &2, &4),
            Err(Ok(VaultError::ExceedsCustomerBalance))
        );
        // Recording a fresh credit without inflow is rejected.
        assert_eq!(
            vault.try_record_credit(&2002, &1),
            Err(Ok(VaultError::CreditNotBacked))
        );
        // 2001 entitlement is intact and still exits in full
        // against epoch 1.
        vault.claim_exit(&200_000, &2001, &200_000, &proof_2001(&f.env), &realloc_root, &2, &1);
        assert_eq!(vault.liabilities().unwrap().total, 0);
        let token_client = token::TokenClient::new(&f.env, &f.asset);
        assert_eq!(token_client.balance(&second), 300_000);
        assert_eq!(token_client.balance(&first), 200_000);
    }
    #[test]
    fn historical_exit_after_many_epochs_stays_capped() {
        // 500 epochs published after the proof epoch: paid_after
        // binary-searches payout checkpoints, so exit cost does
        // not scan every epoch, and the cap still holds exactly.
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let first = Address::generate(&f.env);
        let second = Address::generate(&f.env);
        vault.register_payout(&2001, &first);
        vault.register_payout(&2002, &second);
        credit_tree(&vault);
        vault.publish_liabilities(&tree_root(&f.env), &500_000, &2);
        for _ in 0..500 {
            vault.publish_liabilities(&omission_root(&f.env), &500_000, &1);
        }
        assert_eq!(vault.liabilities().unwrap().epoch, 501);
        let epoch = vault.claim_exit(
            &300_000, &2002, &300_000, &proof_2002(&f.env),
            &omission_root(&f.env), &1, &1,
        );
        assert_eq!(epoch, 502);
        assert_eq!(vault.paid_after_epoch(&2002, &1), 300_000);
        assert_eq!(vault.paid_after_epoch(&2002, &501), 300_000);
        assert_eq!(vault.paid_after_epoch(&2002, &502), 0);
        assert_eq!(
            vault.try_claim_exit(
                &1, &2002, &300_000, &proof_2002(&f.env),
                &omission_root(&f.env), &1, &1,
            ),
            Err(Ok(VaultError::ExceedsCustomerBalance))
        );
        let token_client = token::TokenClient::new(&f.env, &f.asset);
        assert_eq!(token_client.balance(&second), 300_000);
    }
    #[test]
    fn hundreds_of_checkpoints_stay_separate_entries_and_cap() {
        // 300 real proven payouts of 1_000 each against a
        // single-leaf tree. Every payout writes its own small
        // PaidCheckpoint(customer, index) entry plus the meta
        // count, never one unbounded Vec. Historical claim
        // after all 300 binary-searches those entries and the
        // double-claim cap still rejects.
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.register_payout(&2001, &customer);
        vault.record_credit(&2001, &300_000);
        vault.publish_liabilities(&leaf_hash(&f.env, 2001, 300_000), &300_000, &1);
        let empty_proof = Vec::new(&f.env);
        let mut balance = 300_000i128;
        for _ in 0..300 {
            let epoch = vault.liabilities().unwrap().root_epoch;
            vault.claim_exit(
                &1_000, &2001, &balance, &empty_proof,
                &leaf_hash(&f.env, 2001, balance - 1_000), &1, &epoch,
            );
            balance -= 1_000;
        }
        assert_eq!(balance, 0);
        assert_eq!(vault.paid_checkpoint_count(&2001), 300);
        assert_eq!(vault.paid_total(&2001), 300_000);
        assert_eq!(vault.paid_after_epoch(&2001, &1), 300_000);
        assert_eq!(vault.paid_after_epoch(&2001, &150), 151_000);
        assert_eq!(vault.paid_after_epoch(&2001, &301), 0);
        // Fresh inflow and a fresh root revive the total, but
        // the historical double claim against epoch 1 still
        // rejects on the checkpoint cap.
        StellarAssetClient::new(&f.env, &f.asset).mint(&f.vault_id, &1_000);
        vault.publish_liabilities(&leaf_hash(&f.env, 2001, 1_000), &1_000, &1);
        assert_eq!(
            vault.try_claim_exit(
                &1, &2001, &300_000, &empty_proof,
                &leaf_hash(&f.env, 2001, 0), &1, &1,
            ),
            Err(Ok(VaultError::ExceedsCustomerBalance))
        );
        // Permissionless refresh of one checkpoint entry works
        // with no auth entries at all.
        f.env.mock_auths(&[]);
        vault.refresh_checkpoint(&2001, &299);
        f.env.mock_all_auths();
        let token_client = token::TokenClient::new(&f.env, &f.asset);
        assert_eq!(token_client.balance(&customer), 300_000);
    }

    #[test]
    fn missing_checkpoint_fails_closed_not_trap() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.register_payout(&2001, &customer);
        vault.record_credit(&2001, &300_000);
        vault.publish_liabilities(&leaf_hash(&f.env, 2001, 300_000), &300_000, &1);
        let empty_proof = Vec::new(&f.env);
        vault.claim_exit(
            &1_000, &2001, &300_000, &empty_proof,
            &leaf_hash(&f.env, 2001, 299_000), &1, &1,
        );
        assert_eq!(vault.paid_checkpoint_count(&2001), 1);
        // Simulate TTL expiry of the checkpoint entry while the
        // meta count survives. Reads and claims must return the
        // typed CheckpointMissing error, never trap and never
        // treat missing paid history as zero.
        f.env.as_contract(&f.vault_id, || {
            f.env
                .storage()
                .persistent()
                .remove(&DataKey::PaidCheckpoint(2001, 0));
        });
        assert_eq!(
            vault.try_paid_after_epoch(&2001, &1),
            Err(Ok(VaultError::CheckpointMissing))
        );
        assert_eq!(
            vault.try_claim_exit(
                &1_000, &2001, &300_000, &empty_proof,
                &leaf_hash(&f.env, 2001, 298_000), &1, &1,
            ),
            Err(Ok(VaultError::CheckpointMissing))
        );
        // Grouped refresh skips the missing entry safely and
        // enforces the per-transaction bound.
        f.env.mock_auths(&[]);
        assert_eq!(vault.refresh_checkpoints(&2001, &0, &64), 0);
        assert_eq!(
            vault.try_refresh_checkpoints(
                &2001,
                &0,
                &(MAX_REFRESH_CHECKPOINTS_PER_TX + 1),
            ),
            Err(Ok(VaultError::RefreshRangeTooLarge))
        );
    }

    #[test]
    fn hundreds_of_checkpoints_refresh_grouped_near_ttl_then_historical_exit() {
        // Official keeper path end to end: 300 real payouts leave
        // 300 checkpoint entries and 1_000 still owed. Ledger
        // advances to near maximum TTL, anyone refreshes epoch,
        // payout, credited, paid total, and every checkpoint in
        // bounded ranges of 64 with no auth entries, then the
        // customer historical exit against epoch 1 still pays
        // exactly the remaining 1_000 and no more.
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.register_payout(&2001, &customer);
        vault.record_credit(&2001, &301_000);
        vault.publish_liabilities(&leaf_hash(&f.env, 2001, 301_000), &301_000, &1);
        let empty_proof = Vec::new(&f.env);
        let mut balance = 301_000i128;
        for _ in 0..300 {
            let epoch = vault.liabilities().unwrap().root_epoch;
            vault.claim_exit(
                &1_000, &2001, &balance, &empty_proof,
                &leaf_hash(&f.env, 2001, balance - 1_000), &1, &epoch,
            );
            balance -= 1_000;
        }
        assert_eq!(balance, 1_000);
        assert_eq!(vault.paid_checkpoint_count(&2001), 300);
        let max = f.env.storage().max_ttl();
        f.env.ledger().set_sequence_number(max - 1_000);
        // Permissionless official refresh: base records first,
        // then checkpoint ranges bounded per transaction.
        f.env.mock_auths(&[]);
        vault.refresh(&1, &2001, &2);
        let mut start = 0u32;
        let mut refreshed = 0u32;
        while start < 300 {
            let count = core::cmp::min(MAX_REFRESH_CHECKPOINTS_PER_TX, 300 - start);
            refreshed += vault.refresh_checkpoints(&2001, &start, &count);
            start += count;
        }
        assert_eq!(refreshed, 300);
        f.env.mock_all_auths();
        // Past the original maximum window: refreshed exit state
        // must still support the historical claim.
        f.env.ledger().set_sequence_number(max + 1_000);
        assert_eq!(vault.epoch_snapshot(&1).unwrap().total, 301_000);
        assert_eq!(vault.paid_after_epoch(&2001, &1), 300_000);
        vault.claim_exit(
            &1_000, &2001, &301_000, &empty_proof,
            &leaf_hash(&f.env, 2001, 0), &1, &1,
        );
        // Fresh backed root revives accounting total, but the
        // spent historical cap still rejects a second claim.
        StellarAssetClient::new(&f.env, &f.asset).mint(&f.vault_id, &1_000);
        vault.record_credit(&2001, &1_000);
        vault.publish_liabilities(&leaf_hash(&f.env, 2001, 1_000), &1_000, &1);
        assert_eq!(
            vault.try_claim_exit(
                &1, &2001, &301_000, &empty_proof,
                &leaf_hash(&f.env, 2001, 0), &1, &1,
            ),
            Err(Ok(VaultError::ExceedsCustomerBalance))
        );
        let token_client = token::TokenClient::new(&f.env, &f.asset);
        assert_eq!(token_client.balance(&customer), 301_000);
    }
}
