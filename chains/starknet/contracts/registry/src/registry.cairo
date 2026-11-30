// A key not renewed for 30 days stops being valid
pub const KEY_VALIDITY: u64 = 30 * 24 * 3600;

#[starknet::interface]
pub trait IKeyRegistry<TContractState> {
    fn is_key(self: @TContractState, key_hash: u256) -> bool;
    fn renew_key(ref self: TContractState, key_hash: u256);
    fn remove_key(ref self: TContractState, key_hash: u256);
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
        // The login circuit's hash of a key, to the time the key was last renewed
        keys: Map<u256, u64>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    enum Event {
        #[flat]
        AccessControlEvent: AccessControlComponent::Event,
        #[flat]
        SRC5Event: SRC5Component::Event,
    }

    #[constructor]
    fn constructor(ref self: ContractState, admin: ContractAddress) {
        self.accesscontrol.initializer();
        self.accesscontrol._grant_role(DEFAULT_ADMIN_ROLE, admin);
    }

    #[abi(embed_v0)]
    impl KeyRegistryImpl of super::IKeyRegistry<ContractState> {
        fn is_key(self: @ContractState, key_hash: u256) -> bool {
            // A key never renewed reads 0, which would pass as fresh during a chain's first 30 days
            let renewed = self.keys.read(key_hash);
            renewed != 0 && renewed + KEY_VALIDITY > get_block_timestamp()
        }

        fn renew_key(ref self: ContractState, key_hash: u256) {
            self.accesscontrol.assert_only_role(DEFAULT_ADMIN_ROLE);
            self.keys.write(key_hash, get_block_timestamp());
        }

        fn remove_key(ref self: ContractState, key_hash: u256) {
            self.accesscontrol.assert_only_role(DEFAULT_ADMIN_ROLE);
            self.keys.write(key_hash, 0);
        }
    }
}
