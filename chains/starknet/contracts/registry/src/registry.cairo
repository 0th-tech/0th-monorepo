// A key not renewed for 30 days stops being valid
pub const KEY_VALIDITY: u64 = 30 * 24 * 3600;

#[starknet::interface]
pub trait IKeyRegistry<TContractState> {
    fn is_key(self: @TContractState, key_hash: felt252) -> bool;
    fn renew_key(ref self: TContractState, key_hash: felt252);
    fn remove_key(ref self: TContractState, key_hash: felt252);
}

#[starknet::contract]
pub mod Registry {
    // OpenZeppelin
    use openzeppelin_access::accesscontrol::{AccessControlComponent, DEFAULT_ADMIN_ROLE};
    use openzeppelin_introspection::src5::SRC5Component;

    // Starknet
    use starknet::storage::{Map, StorageMapReadAccess, StorageMapWriteAccess};
    use starknet::{ContractAddress, get_block_timestamp};
    use super::KEY_VALIDITY;

    component!(path: AccessControlComponent, storage: accesscontrol, event: AccessControlEvent);
    component!(path: SRC5Component, storage: src5, event: SRC5Event);

    #[abi(embed_v0)]
    impl AccessControlImpl =
        AccessControlComponent::AccessControlImpl<ContractState>;
    impl AccessControlInternalImpl = AccessControlComponent::InternalImpl<ContractState>;

    #[storage]
    struct Storage {
        #[substorage(v0)]
        accesscontrol: AccessControlComponent::Storage,
        #[substorage(v0)]
        src5: SRC5Component::Storage,
        // A Google key, as login_checker hashes it, to the time it stops being valid; 0 if absent
        keys: Map<felt252, u64>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        #[flat]
        AccessControlEvent: AccessControlComponent::Event,
        #[flat]
        SRC5Event: SRC5Component::Event,
        KeyRenewed: KeyRenewed,
        KeyRemoved: KeyRemoved,
    }

    // The admin can add any key (not only Google's), so every change is public for anyone to watch
    #[derive(Drop, Debug, PartialEq, starknet::Event)]
    pub struct KeyRenewed {
        #[key]
        pub key_hash: felt252,
        pub valid_until: u64,
    }

    #[derive(Drop, Debug, PartialEq, starknet::Event)]
    pub struct KeyRemoved {
        #[key]
        pub key_hash: felt252,
    }

    #[constructor]
    fn constructor(ref self: ContractState, admin: ContractAddress) {
        self.accesscontrol.initializer();
        self.accesscontrol._grant_role(DEFAULT_ADMIN_ROLE, admin);
    }

    #[abi(embed_v0)]
    impl KeyRegistryImpl of super::IKeyRegistry<ContractState> {
        fn is_key(self: @ContractState, key_hash: felt252) -> bool {
            self.keys.read(key_hash) > get_block_timestamp()
        }

        fn renew_key(ref self: ContractState, key_hash: felt252) {
            self.accesscontrol.assert_only_role(DEFAULT_ADMIN_ROLE);
            let valid_until = get_block_timestamp() + KEY_VALIDITY;
            self.keys.write(key_hash, valid_until);
            self.emit(KeyRenewed { key_hash, valid_until });
        }

        fn remove_key(ref self: ContractState, key_hash: felt252) {
            self.accesscontrol.assert_only_role(DEFAULT_ADMIN_ROLE);
            self.keys.write(key_hash, 0);
            self.emit(KeyRemoved { key_hash });
        }
    }
}
