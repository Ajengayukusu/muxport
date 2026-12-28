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
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN, Env,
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
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Admin,
    Asset,
    Paused,
    Liabilities,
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
    pub amount: i128,
    pub epoch: u64,
    pub total: i128,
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
            if held - amount < liabilities.total {
                return Err(VaultError::SolvencyBreach);
            }
        }
        client.transfer(&env.current_contract_address(), &to, &amount);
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

    /// Pay a customer what they are owed and lower the published
    /// total by exactly that amount, atomically, with the fresh
    /// root over the remaining balances. This is the only way the
    /// liabilities total can decrease, and the recipient and amount
    /// land on chain in the Settled event. Admin only.
    pub fn settle(
        env: Env,
        to: Address,
        amount: i128,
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
        let previous = Self::liabilities(env.clone()).ok_or(VaultError::NoLiabilities)?;
        if amount > previous.total {
            return Err(VaultError::LiabilitiesDecrease);
        }
        let asset = asset(&env)?;
        let client = token::TokenClient::new(&env, &asset);
        let held = client.balance(&env.current_contract_address());
        if amount > held {
            return Err(VaultError::InsufficientBalance);
        }
        let total = previous.total - amount;
        let epoch = previous.epoch + 1;
        client.transfer(&env.current_contract_address(), &to, &amount);
        env.storage().instance().set(
            &DataKey::Liabilities,
            &Liabilities {
                root,
                total,
                count,
                epoch,
            },
        );
        extend_ttl(&env);
        Settled {
            to,
            amount,
            epoch,
            total,
        }
        .publish(&env);
        Ok(epoch)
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

    #[test]
    fn settle_pays_customer_and_lowers_total_atomically() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        vault.publish_liabilities(&root(7, &f.env), &600_000, &3);
        let epoch = vault.settle(&customer, &250_000, &root(8, &f.env), &2);
        assert_eq!(epoch, 2);
        assert_eq!(vault.balance(), 750_000);
        let token_client = token::TokenClient::new(&f.env, &f.asset);
        assert_eq!(token_client.balance(&customer), 250_000);
        let snapshot = vault.liabilities().unwrap();
        assert_eq!(snapshot.total, 350_000);
        assert_eq!(snapshot.count, 2);
        // The solvency lock now guards the new total.
        vault.withdraw(&customer, &400_000);
        assert_eq!(
            vault.try_withdraw(&customer, &1),
            Err(Ok(VaultError::SolvencyBreach))
        );
    }

    #[test]
    fn settle_above_total_or_without_liabilities_rejected() {
        let f = setup();
        let vault = MuxPortVaultClient::new(&f.env, &f.vault_id);
        let customer = Address::generate(&f.env);
        assert_eq!(
            vault.try_settle(&customer, &10, &root(1, &f.env), &1),
            Err(Ok(VaultError::NoLiabilities))
        );
        vault.publish_liabilities(&root(7, &f.env), &600_000, &3);
        assert_eq!(
            vault.try_settle(&customer, &600_001, &root(8, &f.env), &2),
            Err(Ok(VaultError::LiabilitiesDecrease))
        );
        assert_eq!(
            vault.try_settle(&customer, &0, &root(8, &f.env), &2),
            Err(Ok(VaultError::InvalidAmount))
        );
        assert_eq!(vault.balance(), 1_000_000);
        assert_eq!(vault.liabilities().unwrap().total, 600_000);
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
