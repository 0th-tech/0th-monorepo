use login_checker::login_checker::{ILoginCheckerDispatcher, ILoginCheckerDispatcherTrait};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, MessageToL1, MessageToL1SpyAssertionsTrait, declare,
    spy_messages_to_l1,
};

#[test]
fn check_sends_identity_device_key_and_expiry_to_address_zero() {
    let (address, _) = declare("LoginChecker").unwrap().contract_class().deploy(@array![]).unwrap();
    let mut spy = spy_messages_to_l1();

    ILoginCheckerDispatcher { contract_address: address }.check('identity', 'device key', 1234);

    spy
        .assert_sent(
            @array![
                (
                    address,
                    MessageToL1 {
                        to_address: 0.try_into().unwrap(),
                        payload: array!['identity', 'device key', 1234],
                    },
                ),
            ],
        );
}
