// A proof can still trust a provider key removed after its base block, so its age is limited
// __validate__ sees the block number rounded down to 100, so a proof lasts up to 99 blocks more
pub const PROOF_VALIDITY_BLOCKS: u64 = 1000;

// First item of every signature, so the signature layout can change later
pub const SIGNATURE_VERSION: felt252 = 1;
// Each key type has its own number, so key types other than Stark can be added later
pub const STARK_KEY: felt252 = 1;

#[starknet::interface]
pub trait IAccount<TContractState> {
    fn register_key(ref self: TContractState, key_hash: felt252, valid_until: u64);
    fn is_key(self: @TContractState, key_hash: felt252) -> bool;
}

#[starknet::contract(account)]
pub mod Account {
    // Core
    use core::num::traits::Zero;
    use core::poseidon::poseidon_hash_span;

    // Login checker
    use login_checker::login_checker::login_note;

    // Openzeppelin
    use openzeppelin_account::utils::{is_tx_version_valid, is_valid_stark_signature};
    use openzeppelin_interfaces::account::accounts::ISRC6_ID;
    use openzeppelin_introspection::src5::SRC5Component;
    use openzeppelin_utils::execution::execute_calls;

    // Starknet
    use starknet::account::Call;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{
        ContractAddress, VALIDATED, get_block_number, get_block_timestamp, get_caller_address,
        get_contract_address, get_tx_info,
    };

    component!(path: SRC5Component, storage: src5, event: SRC5Event);

    #[abi(embed_v0)]
    impl SRC5Impl = SRC5Component::SRC5Impl<ContractState>;
    impl SRC5InternalImpl = SRC5Component::InternalImpl<ContractState>;

    const VIRTUAL_SNOS: felt252 = 'VIRTUAL_SNOS';
    const VIRTUAL_SNOS0: felt252 = 'VIRTUAL_SNOS0';

    #[derive(Drop, Serde)]
    struct ProofFacts {
        proof_version: felt252,
        program_variant: felt252,
        program_hash: felt252,
        os_output_version: felt252,
        base_block_number: u64,
        base_block_hash: felt252,
        os_config_hash: felt252,
        message_hashes: Span<felt252>,
    }

    #[storage]
    struct Storage {
        #[substorage(v0)]
        src5: SRC5Component::Storage,
        identity: felt252,
        login_checker: ContractAddress,
        keys: Map<felt252, u64>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        #[flat]
        SRC5Event: SRC5Component::Event,
        KeyRegistered: KeyRegistered,
    }

    #[derive(Drop, Debug, PartialEq, starknet::Event)]
    pub struct KeyRegistered {
        #[key]
        pub key_hash: felt252,
        pub valid_until: u64,
    }

    #[constructor]
    fn constructor(ref self: ContractState, identity: felt252, login_checker: ContractAddress) {
        self.src5.register_interface(ISRC6_ID);
        self.identity.write(identity);
        self.login_checker.write(login_checker);
    }

    #[abi(embed_v0)]
    impl AccountImpl of super::IAccount<ContractState> {
        fn register_key(ref self: ContractState, key_hash: felt252, valid_until: u64) {
            self.check_login(key_hash, valid_until);
            self.keys.write(key_hash, valid_until);
            self.emit(KeyRegistered { key_hash, valid_until });
        }

        fn is_key(self: @ContractState, key_hash: felt252) -> bool {
            self.is_live(key_hash)
        }
    }

    // Outside OpenZeppelin's ISRC6 trait, which does not let __validate__ store a new key
    #[external(v0)]
    fn __execute__(self: @ContractState, calls: Array<Call>) {
        assert(get_caller_address().is_zero(), 'invalid caller');
        assert(is_tx_version_valid(), 'invalid tx version');
        // __validate__ sees time rounded down to the hour, so it can accept an expired key
        // Only a fee estimate has no signature, since __validate__ refuses an empty one
        let signature = get_tx_info().unbox().signature;
        assert(signature.is_empty() || self.is_live(signer_hash(signature)), 'session expired');
        execute_calls(calls.span());
    }

    // Saves the new key first, so it can sign the transaction that adds it
    #[external(v0)]
    fn __validate__(ref self: ContractState, calls: Array<Call>) -> felt252 {
        if let Some(call) = calls.span().get(0) {
            let call = call.unbox();
            if *call.selector == selector!("register_key") && *call.to == get_contract_address() {
                let mut calldata = *call.calldata;
                let (key_hash, valid_until) = Serde::<(felt252, u64)>::deserialize(ref calldata)
                    .expect('invalid login');
                self.check_login(key_hash, valid_until);
                self.keys.write(key_hash, valid_until);
            }
        }
        let tx_info = get_tx_info().unbox();
        assert(self.is_valid(tx_info.transaction_hash, tx_info.signature), 'invalid signature');
        VALIDATED
    }

    #[external(v0)]
    fn is_valid_signature(
        self: @ContractState, hash: felt252, signature: Array<felt252>,
    ) -> felt252 {
        if self.is_valid(hash, signature.span()) {
            VALIDATED
        } else {
            0
        }
    }

    // No key exists before the first login, so anyone may create the account
    // Anyone could raise the user's fee with a tip or a long signature, so both are refused
    #[external(v0)]
    fn __validate_deploy__(
        self: @ContractState,
        class_hash: felt252,
        contract_address_salt: felt252,
        identity: felt252,
        login_checker: ContractAddress,
    ) -> felt252 {
        let tx_info = get_tx_info().unbox();
        assert(tx_info.tip == 0, 'invalid tip');
        assert(tx_info.signature.is_empty(), 'invalid signature');
        VALIDATED
    }

    #[generate_trait]
    impl InternalImpl of InternalTrait {
        fn check_login(self: @ContractState, key_hash: felt252, valid_until: u64) {
            let mut facts_span = get_tx_info().unbox().proof_facts;
            let facts: ProofFacts = Serde::deserialize(ref facts_span).expect('invalid proof');
            assert(facts_span.is_empty(), 'invalid proof');

            // The network already checked that the proof is genuine and based on a real block
            assert(facts.program_variant == VIRTUAL_SNOS, 'invalid proof');
            assert(facts.os_output_version == VIRTUAL_SNOS0, 'invalid proof');

            // No lower bound, since __validate__ sees the block number rounded down to 100
            assert(
                get_block_number() <= facts.base_block_number + super::PROOF_VALIDITY_BLOCKS,
                'proof expired',
            );
            assert(valid_until > get_block_timestamp(), 'invalid expiry');

            // A message hash covers the sender, the L1 address, the note length and the note
            let note = login_note(self.identity.read(), key_hash, valid_until);
            let mut message = array![self.login_checker.read().into(), 0, note.len().into()];
            message.append_span(note.span());
            let message_hash = poseidon_hash_span(message.span());
            assert(facts.message_hashes == [message_hash].span(), 'invalid proof');
        }

        fn is_live(self: @ContractState, key_hash: felt252) -> bool {
            self.keys.read(key_hash) > get_block_timestamp()
        }

        fn is_valid(self: @ContractState, hash: felt252, signature: Span<felt252>) -> bool {
            if signature.len() != 5 {
                return false;
            }
            if *signature[0] != super::SIGNATURE_VERSION || *signature[1] != super::STARK_KEY {
                return false;
            }
            self.is_live(signer_hash(signature))
                && is_valid_stark_signature(hash, *signature[2], signature.slice(3, 2))
        }
    }

    // A signature holds the version, the key type, the public key, then r and s
    fn signer_hash(signature: Span<felt252>) -> felt252 {
        poseidon_hash_span(signature.slice(1, 2))
    }
}
