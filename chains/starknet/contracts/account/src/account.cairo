// A proof may trust a provider's JWT key up to 1000 blocks after its removal from the registry
pub const PROOF_VALIDITY_BLOCKS: u64 = 1000;

#[starknet::interface]
pub trait IAccount<TContractState> {
    fn register_key(ref self: TContractState, key: felt252, valid_until: u64);
    fn is_key(self: @TContractState, key: felt252) -> bool;
}

#[starknet::contract(account)]
pub mod Account {
    // Core
    use core::num::traits::{Bounded, Zero};
    use core::poseidon::poseidon_hash_span;

    // Openzeppelin
    use openzeppelin_account::utils::{is_tx_version_valid, is_valid_stark_signature};
    use openzeppelin_interfaces::account::accounts::{ISRC6, ISRC6_ID};
    use openzeppelin_introspection::src5::SRC5Component;
    use openzeppelin_utils::execution::execute_calls;

    // Starknet
    use starknet::account::Call;
    use starknet::storage::{Map, StorageMapReadAccess, StorageMapWriteAccess};
    use starknet::{
        VALIDATED, get_block_number, get_block_timestamp, get_caller_address, get_contract_address,
        get_execution_info, get_tx_info,
    };
    use super::PROOF_VALIDITY_BLOCKS;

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
        pub key: felt252,
        pub valid_until: u64,
    }

    #[constructor]
    fn constructor(ref self: ContractState, owner_key: felt252) {
        self.src5.register_interface(ISRC6_ID);
        // Stub signer until login proofs can be made
        self.keys.write(owner_key, Bounded::MAX);
    }

    #[abi(embed_v0)]
    impl AccountImpl of super::IAccount<ContractState> {
        // Public function, gated by a proof that this account's login check approved the key
        fn register_key(ref self: ContractState, key: felt252, valid_until: u64) {
            let mut facts_span = get_execution_info().tx_info.proof_facts;
            let facts: ProofFacts = Serde::deserialize(ref facts_span).expect('invalid proof');
            assert(facts_span.is_empty(), 'invalid proof');

            // The network already checked that the proof is genuine and based on a real block
            assert(facts.program_variant == VIRTUAL_SNOS, 'invalid proof');
            assert(facts.os_output_version == VIRTUAL_SNOS0, 'invalid proof');

            let block = get_block_number();
            assert(facts.base_block_number < block, 'invalid proof');
            assert(block <= facts.base_block_number + PROOF_VALIDITY_BLOCKS, 'proof expired');

            let payload = [key, valid_until.into()].span();
            let mut message = array![get_contract_address().into(), 0, payload.len().into()];
            message.append_span(payload);
            let message_hash = poseidon_hash_span(message.span());
            assert(facts.message_hashes == [message_hash].span(), 'invalid proof');

            self.keys.write(key, valid_until);
            self.emit(KeyRegistered { key, valid_until });
        }

        fn is_key(self: @ContractState, key: felt252) -> bool {
            self.is_live(key)
        }
    }

    #[abi(embed_v0)]
    impl SRC6Impl of ISRC6<ContractState> {
        fn __execute__(self: @ContractState, calls: Array<Call>) {
            assert(get_caller_address().is_zero(), 'invalid caller');
            assert(is_tx_version_valid(), 'invalid tx version');
            execute_calls(calls.span());
        }

        fn __validate__(self: @ContractState, calls: Array<Call>) -> felt252 {
            let tx_info = get_tx_info().unbox();
            assert(self.is_valid(tx_info.transaction_hash, tx_info.signature), 'invalid signature');
            VALIDATED
        }

        fn is_valid_signature(
            self: @ContractState, hash: felt252, signature: Array<felt252>,
        ) -> felt252 {
            if self.is_valid(hash, signature.span()) {
                VALIDATED
            } else {
                0
            }
        }
    }

    // Without this check, anyone could deploy the account
    #[external(v0)]
    fn __validate_deploy__(
        self: @ContractState,
        class_hash: felt252,
        contract_address_salt: felt252,
        owner_key: felt252,
    ) -> felt252 {
        let tx_info = get_tx_info().unbox();
        assert(self.is_valid(tx_info.transaction_hash, tx_info.signature), 'invalid signature');
        VALIDATED
    }

    #[generate_trait]
    impl InternalImpl of InternalTrait {
        // __validate__ sees time rounded down to the hour, so a key lasts up to an hour past expiry
        fn is_live(self: @ContractState, key: felt252) -> bool {
            self.keys.read(key) > get_block_timestamp()
        }

        // The signature is [public key, r, s], so the account knows which registered key signed
        fn is_valid(self: @ContractState, hash: felt252, signature: Span<felt252>) -> bool {
            if signature.len() != 3 {
                return false;
            }
            let key = *signature.at(0);
            self.is_live(key) && is_valid_stark_signature(hash, key, signature.slice(1, 2))
        }
    }
}
