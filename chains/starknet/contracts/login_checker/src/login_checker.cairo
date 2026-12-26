// Core
use core::poseidon::poseidon_hash_span;

pub const ADD_SESSION_KEY: felt252 = 'add session key';

// The proof keeps only a hash of each note, so an account builds the note again to compare
pub fn login_note(identity: felt252, key_hash: felt252, valid_until: u64) -> Array<felt252> {
    array![identity, ADD_SESSION_KEY, key_hash, valid_until.into()]
}

// The provider signs it as text, in hexadecimal with no leading zero
pub fn login_nonce(key_hash: felt252, valid_until: u64, randomness: felt252) -> ByteArray {
    let nonce = poseidon_hash_span(
        [ADD_SESSION_KEY, key_hash, valid_until.into(), randomness].span(),
    );
    format!("0x{nonce:x}")
}

#[starknet::interface]
pub trait ILoginChecker<TContractState> {
    fn prove_jwt(
        ref self: TContractState,
        signed: ByteArray,
        modulus: Span<felt252>,
        hint: Span<felt252>,
        salt: felt252,
        key_hash: felt252,
        valid_until: u64,
        randomness: felt252,
    );
}

// A proved run can show its result only as L1 messages, sent here as login notes
// Accounts take any L1 message from this contract as a login, so it must send nothing else
#[starknet::contract(account)]
pub mod LoginChecker {
    // Core
    use core::num::traits::Zero;

    // Registry
    use registry::registry::{IKeyRegistryDispatcher, IKeyRegistryDispatcherTrait};

    // Rsa
    use rsa::rsa::is_valid_rs256;

    // Starknet
    use starknet::account::Call;
    use starknet::storage::{StoragePointerReadAccess, StoragePointerWriteAccess};
    use starknet::syscalls::{call_contract_syscall, send_message_to_l1_syscall};
    use starknet::{
        ContractAddress, SyscallResultTrait, VALIDATED, get_block_timestamp, get_caller_address,
        get_contract_address, get_tx_info,
    };

    // Token
    use crate::token::{decode_payload, identity, provider_key_hash, read_claims};

    #[storage]
    struct Storage {
        registry: ContractAddress,
    }

    #[constructor]
    fn constructor(ref self: ContractState, registry: ContractAddress) {
        self.registry.write(registry);
    }

    #[abi(embed_v0)]
    impl LoginCheckerImpl of super::ILoginChecker<ContractState> {
        // The signed part of the token is its header, a dot, then its payload
        fn prove_jwt(
            ref self: ContractState,
            signed: ByteArray,
            modulus: Span<felt252>,
            hint: Span<felt252>,
            salt: felt252,
            key_hash: felt252,
            valid_until: u64,
            randomness: felt252,
        ) {
            let claims = read_claims(decode_payload(@signed));
            assert(claims.expiry > get_block_timestamp(), 'token expired');
            assert(
                claims.nonce == super::login_nonce(key_hash, valid_until, randomness),
                'invalid nonce',
            );

            let registry = IKeyRegistryDispatcher { contract_address: self.registry.read() };
            let provider_key = provider_key_hash(@claims.issuer, modulus);
            assert(registry.is_key(provider_key), 'unknown provider key');
            assert(is_valid_rs256(modulus, hint, @signed), 'invalid signature');

            let note = super::login_note(identity(@claims, salt), key_hash, valid_until);
            send_message_to_l1_syscall(0, note.span()).unwrap_syscall();
        }
    }

    // Anyone may send a proved run from this contract, since prove_jwt does every check
    #[external(v0)]
    fn __validate__(self: @ContractState, calls: Array<Call>) -> felt252 {
        check_run(calls.span());
        VALIDATED
    }

    #[external(v0)]
    fn __execute__(self: @ContractState, calls: Array<Call>) {
        assert(get_caller_address().is_zero(), 'invalid caller');
        let Call { to, selector, calldata } = check_run(calls.span());
        call_contract_syscall(to, selector, calldata).unwrap_syscall();
    }

    // A proved run is free. With a price, this contract would pay for a transaction on chain
    fn check_run(calls: Span<Call>) -> Call {
        let tx_info = get_tx_info().unbox();
        assert(tx_info.version == 3, 'invalid tx version');
        assert(tx_info.tip == 0, 'invalid tip');
        for bounds in tx_info.resource_bounds {
            assert(*bounds.max_price_per_unit == 0, 'invalid price');
        }

        assert(calls.len() == 1, 'invalid call');
        let call = *calls[0];
        assert(call.to == get_contract_address(), 'invalid call');
        assert(call.selector == selector!("prove_jwt"), 'invalid call');
        call
    }
}
