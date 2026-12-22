pub const ADD_SESSION_KEY: felt252 = 'add session key';

// The proof keeps only a hash of each note, so an account builds the note again to compare
pub fn login_note(identity: felt252, key_hash: felt252, valid_until: u64) -> Array<felt252> {
    array![identity, ADD_SESSION_KEY, key_hash, valid_until.into()]
}

#[starknet::interface]
pub trait ILoginChecker<TContractState> {
    fn stub_login(
        ref self: TContractState, key_hash: felt252, valid_until: u64, signature: Span<felt252>,
    );
}

// A proved run can show its result only as L1 messages, sent here as login notes
// Accounts take any L1 message from this contract as a login, so it must send nothing else
#[starknet::contract]
pub mod LoginChecker {
    // Core
    use core::ecdsa::check_ecdsa_signature;
    use core::poseidon::poseidon_hash_span;

    // Starknet
    use starknet::SyscallResultTrait;
    use starknet::syscalls::send_message_to_l1_syscall;

    #[storage]
    struct Storage {}

    #[abi(embed_v0)]
    impl LoginCheckerImpl of super::ILoginChecker<ContractState> {
        // STUB until the provider token check exists
        fn stub_login(
            ref self: ContractState, key_hash: felt252, valid_until: u64, signature: Span<felt252>,
        ) {
            assert(signature.len() == 3, 'invalid login');
            let identity = *signature[0];
            let approval = poseidon_hash_span(
                [super::ADD_SESSION_KEY, key_hash, valid_until.into()].span(),
            );
            assert(
                check_ecdsa_signature(approval, identity, *signature[1], *signature[2]),
                'invalid login',
            );

            let note = super::login_note(identity, key_hash, valid_until);
            send_message_to_l1_syscall(0, note.span()).unwrap_syscall();
        }
    }
}
