#[starknet::interface]
pub trait IAccount<TContractState> {
    /// 0 for an unknown key, NO_EXPIRY for a key that never expires
    fn get_device_key_expiry(self: @TContractState, device_key: felt252) -> u64;
}

/// A login with expiry 0 registers a key that never expires
pub const NO_EXPIRY: u64 = 0xffffffffffffffff;

/// Validation rounds the block time down to the hour
pub const EXPIRY_MARGIN: u64 = 3600;

/// Max age in blocks (~1 h on Sepolia) of a login proof's base block, where the letter's expiry and
/// the registry's keys were checked
pub const MAX_PROOF_AGE: u64 = 2000;

/// A Starknet account owned by one login identity. A device key joins it with a SNIP-36 proof that
/// the login checker ran for this identity and key; then the key signs alone
#[starknet::contract(account)]
pub mod Account {
    use core::num::traits::Zero;
    use openzeppelin_account::utils::{is_tx_version_valid, is_valid_stark_signature};
    use openzeppelin_interfaces::accounts::ISRC6_ID;
    use openzeppelin_introspection::src5::SRC5Component;
    use openzeppelin_utils::execution::execute_calls;
    use starknet::account::Call;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{
        ContractAddress, VALIDATED, get_block_number, get_block_timestamp, get_caller_address,
        get_tx_info,
    };
    use crate::proof_facts;
    use super::{EXPIRY_MARGIN, MAX_PROOF_AGE, NO_EXPIRY};

    component!(path: SRC5Component, storage: src5, event: SRC5Event);

    #[abi(embed_v0)]
    impl SRC5Impl = SRC5Component::SRC5Impl<ContractState>;
    impl SRC5InternalImpl = SRC5Component::InternalImpl<ContractState>;

    #[storage]
    struct Storage {
        #[substorage(v0)]
        src5: SRC5Component::Storage,
        identity: felt252,
        login_checker: ContractAddress,
        // Device key → expiry; 0 for a key never registered
        device_keys: Map<felt252, u64>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        #[flat]
        SRC5Event: SRC5Component::Event,
        DeviceKeyRegistered: DeviceKeyRegistered,
    }

    #[derive(Drop, Debug, PartialEq, starknet::Event)]
    pub struct DeviceKeyRegistered {
        #[key]
        pub device_key: felt252,
        pub expiry: u64,
    }

    #[constructor]
    fn constructor(ref self: ContractState, identity: felt252, login_checker: ContractAddress) {
        self.src5.register_interface(ISRC6_ID);
        self.identity.write(identity);
        self.login_checker.write(login_checker);
    }

    #[abi(embed_v0)]
    impl AccountImpl of super::IAccount<ContractState> {
        fn get_device_key_expiry(self: @ContractState, device_key: felt252) -> u64 {
            self.device_keys.read(device_key)
        }
    }

    #[external(v0)]
    fn __validate__(ref self: ContractState, calls: Array<Call>) -> felt252 {
        assert(get_caller_address().is_zero(), 'invalid caller');
        let tx_info = get_tx_info().unbox();
        let signature = tx_info.signature;
        // [device_key, r, s], plus the expiry for a login, which carries its proof. Other
        // transactions may carry proof facts of their own
        let is_login = signature.len() == 4;
        assert(is_login || signature.len() == 3, 'invalid signature length');
        let device_key = *signature[0];
        // A proof only names the key. The signature binds the key to these calls, so a copied proof
        // cannot carry other calls
        if is_login {
            register_device_key(ref self, device_key, *signature[3], tx_info.proof_facts);
        }
        assert(is_live(@self, device_key), 'invalid device key');
        assert(signed_by(tx_info.transaction_hash, signature), 'invalid signature');
        VALIDATED
    }

    #[external(v0)]
    fn __execute__(ref self: ContractState, calls: Array<Call>) {
        assert(get_caller_address().is_zero(), 'invalid caller');
        assert(is_tx_version_valid(), 'invalid tx version');
        execute_calls(calls.span());
    }

    #[external(v0)]
    fn is_valid_signature(
        self: @ContractState, hash: felt252, signature: Array<felt252>,
    ) -> felt252 {
        let signature = signature.span();
        if signature.len() == 3 && is_live(self, *signature[0]) && signed_by(hash, signature) {
            VALIDATED
        } else {
            0
        }
    }

    // Runs in validation, before any fee is charged, so a refused proof costs nothing
    fn register_device_key(
        ref self: ContractState, device_key: felt252, expiry: felt252, facts: Span<felt252>,
    ) {
        let login = proof_facts::message_hash(
            self.login_checker.read(), 0, array![self.identity.read(), device_key, expiry].span(),
        );
        let mut proved = false;
        for hash in proof_facts::message_hashes(facts) {
            if *hash == login {
                proved = true;
                break;
            }
        }
        assert(proved, 'login not proved');
        // Validation rounds the block number down to a multiple of 100
        let base_block = proof_facts::base_block_number(facts);
        assert(get_block_number() <= base_block + MAX_PROOF_AGE, 'login proof too old');

        // A key registers once, so replaying its proof cannot change its expiry
        assert(self.device_keys.read(device_key) == 0, 'device key already registered');
        let expiry: u64 = expiry.try_into().expect('invalid expiry');
        let expiry = if expiry == 0 {
            NO_EXPIRY
        } else {
            assert(is_before(expiry), 'login expired');
            expiry
        };
        self.device_keys.write(device_key, expiry);
        self.emit(DeviceKeyRegistered { device_key, expiry });
    }

    // An unknown key reads as expiry 0, so it fails like an expired one
    fn is_live(self: @ContractState, device_key: felt252) -> bool {
        is_before(self.device_keys.read(device_key))
    }

    fn is_before(expiry: u64) -> bool {
        get_block_timestamp() + EXPIRY_MARGIN < expiry
    }

    // signature: [device_key, r, s, ...]
    fn signed_by(hash: felt252, signature: Span<felt252>) -> bool {
        is_valid_stark_signature(hash, *signature[0], signature.slice(1, 2))
    }
}
