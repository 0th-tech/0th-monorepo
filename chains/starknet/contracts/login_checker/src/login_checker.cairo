#[starknet::interface]
pub trait ILoginChecker<TContractState> {
    /// Runs in a SNIP-36 virtual block. Its L2→L1 message [identity, device_key, expiry], to
    /// address 0, lands in the proof's facts, where the account looks for it.
    fn check(ref self: TContractState, identity: felt252, device_key: felt252, expiry: u64);
}

/// STUB: checks no letter, so anyone can prove a login for any identity and take its account.
/// Testnet only.
#[starknet::contract]
pub mod LoginChecker {
    use starknet::SyscallResultTrait;
    use starknet::syscalls::send_message_to_l1_syscall;

    #[storage]
    struct Storage {}

    #[abi(embed_v0)]
    impl LoginCheckerImpl of super::ILoginChecker<ContractState> {
        fn check(ref self: ContractState, identity: felt252, device_key: felt252, expiry: u64) {
            send_message_to_l1_syscall(0, array![identity, device_key, expiry.into()].span())
                .unwrap_syscall();
        }
    }
}
