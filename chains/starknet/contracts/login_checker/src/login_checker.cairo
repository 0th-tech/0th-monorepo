#[starknet::interface]
pub trait ILoginChecker<TContractState> {
    /// Runs in a SNIP-36 virtual block. Checks a Google letter naming device_key and expiry, then
    /// sends the L2→L1 message [identity, device_key, expiry] to address 0, which lands in the
    /// proof's facts for the account to read
    ///
    /// signed: the letter without its seal, `header.payload` in base64url
    /// modulus: the Google key, 24 limbs of 96 bits, lowest first
    /// rsa_hint: Garaga's hint for the seal (`rsa2048Sha256CalldataBuilder`, without the key)
    /// randomness: the browser's secret in the letter's nonce
    fn check(
        ref self: TContractState,
        signed: ByteArray,
        modulus: Span<felt252>,
        rsa_hint: Span<felt252>,
        salt: felt252,
        device_key: felt252,
        expiry: u64,
        randomness: felt252,
    );
}

#[starknet::contract]
pub mod LoginChecker {
    use registry::registry::{IKeyRegistryDispatcher, IKeyRegistryDispatcherTrait};
    use rsa::is_valid_rs256;
    use starknet::storage::{StoragePointerReadAccess, StoragePointerWriteAccess};
    use starknet::syscalls::send_message_to_l1_syscall;
    use starknet::{ContractAddress, SyscallResultTrait, get_block_timestamp};
    use crate::letter::{claims, identity, is_google, key_hash, nonce, parse_hex, payload};

    #[storage]
    struct Storage {
        // Set once: the account trusts this checker, so the checker's registry cannot change
        registry: ContractAddress,
    }

    #[constructor]
    fn constructor(ref self: ContractState, registry: ContractAddress) {
        self.registry.write(registry);
    }

    #[abi(embed_v0)]
    impl LoginCheckerImpl of super::ILoginChecker<ContractState> {
        fn check(
            ref self: ContractState,
            signed: ByteArray,
            modulus: Span<felt252>,
            rsa_hint: Span<felt252>,
            salt: felt252,
            device_key: felt252,
            expiry: u64,
            randomness: felt252,
        ) {
            let claims = claims(@payload(@signed));
            assert(is_google(@claims.iss), 'letter not from Google');
            // The virtual block's time is its base block's
            assert(claims.exp > get_block_timestamp(), 'letter expired');
            assert(
                parse_hex(@claims.nonce) == nonce(device_key, expiry, randomness),
                'letter names another key',
            );
            let registry = IKeyRegistryDispatcher { contract_address: self.registry.read() };
            assert(registry.is_key(key_hash(modulus)), 'unknown Google key');
            assert(is_valid_rs256(modulus, rsa_hint, @signed), 'invalid seal');

            let identity = identity(@claims.aud, @claims.sub, salt);
            send_message_to_l1_syscall(0, array![identity, device_key, expiry.into()].span())
                .unwrap_syscall();
        }
    }
}
