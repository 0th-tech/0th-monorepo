// Project
use account::account::Account::{Event, SessionRegistered};
use account::account::{IAccountDispatcherTrait, MAX_SESSION};

// OpenZeppelin
use openzeppelin_interfaces::accounts::ISRC6DispatcherTrait;

// Registry
use registry::registry::IKeyRegistryDispatcherTrait;

// Snforge
use snforge_std::signature::stark_curve::{StarkCurveKeyPairImpl, StarkCurveSignerImpl};
use snforge_std::{
    EventSpyAssertionsTrait, spy_events, start_cheat_block_timestamp_global,
    start_cheat_caller_address, stop_cheat_caller_address,
};

// Starknet
use starknet::account::Call;

// Tests
use crate::utils::helpers::{
    EXPIRY, IDeployValidatorDispatcher, IDeployValidatorDispatcherTrait, KEY_HASH_INPUT,
    PROOF_POINTS_FELTS, REGISTRY, REGISTRY_ADMIN, SESSION_KEY_INPUT, SESSION_PRIVKEY, TX_HASH,
    cheat_tx, fixture_inputs, load_proof, login_signature, mock_proof, session_key,
    session_signature,
};
use crate::utils::setup::{fixture_identity, fixture_key_hash, key_registry, setup, src6};

#[test]
fn test_validate_registers_session() {
    let account = setup("MockVerifier", fixture_identity());
    let inputs = fixture_inputs();
    let proof = mock_proof(inputs.span());
    cheat_tx(account.contract_address, login_signature(TX_HASH, proof.span()).span());
    let mut spy = spy_events();

    let result = src6(account).__validate__(array![]);

    assert_eq!(result, starknet::VALIDATED);
    let session_key = session_key(inputs.span());
    assert_eq!(account.get_session_expiry(session_key), EXPIRY);
    let event = SessionRegistered { session_key, expiry: EXPIRY };
    spy.assert_emitted(@array![(account.contract_address, Event::SessionRegistered(event))]);
}

#[test]
fn test_validate_deploy_registers_session() {
    let account = setup("MockVerifier", fixture_identity());
    let inputs = fixture_inputs();
    let proof = mock_proof(inputs.span());
    cheat_tx(account.contract_address, login_signature(TX_HASH, proof.span()).span());
    let deploy = IDeployValidatorDispatcher { contract_address: account.contract_address };

    let result = deploy
        .__validate_deploy__(0, 0, 0.try_into().unwrap(), REGISTRY, fixture_identity());

    assert_eq!(result, starknet::VALIDATED);
    assert_eq!(account.get_session_expiry(session_key(inputs.span())), EXPIRY);
}

#[test]
#[should_panic(expected: ('invalid proof', 'ENTRYPOINT_FAILED'))]
fn test_validate_rejected_proof() {
    let account = setup("MockVerifierRejecting", fixture_identity());
    let proof = mock_proof(fixture_inputs().span());
    cheat_tx(account.contract_address, login_signature(TX_HASH, proof.span()).span());

    src6(account).__validate__(array![]); // (must panic)
}

#[test]
#[should_panic(expected: ('wrong identity', 'ENTRYPOINT_FAILED'))]
fn test_validate_wrong_identity() {
    // A real proof, but for another user's account
    let account = setup("MockVerifier", fixture_identity() + 1);
    let proof = mock_proof(fixture_inputs().span());
    cheat_tx(account.contract_address, login_signature(TX_HASH, proof.span()).span());

    src6(account).__validate__(array![]); // (must panic)
}

#[test]
#[should_panic(expected: ('wrong session key', 'ENTRYPOINT_FAILED'))]
fn test_validate_proof_for_another_key() {
    let account = setup("MockVerifier", fixture_identity());
    let other = StarkCurveKeyPairImpl::from_secret_key(SESSION_PRIVKEY + 1);
    let (r, s) = other.sign(TX_HASH).unwrap();
    let mut signature = array![other.public_key, r, s];
    signature.append_span(mock_proof(fixture_inputs().span()).span());
    cheat_tx(account.contract_address, signature.span());

    src6(account).__validate__(array![]); // (must panic)
}

#[test]
#[should_panic(expected: ('invalid signature', 'ENTRYPOINT_FAILED'))]
fn test_validate_proof_without_its_key() {
    let account = setup("MockVerifier", fixture_identity());
    let proof = mock_proof(fixture_inputs().span());

    // The proof is read off another transaction, but its session key signs no other hash
    cheat_tx(account.contract_address, login_signature(TX_HASH + 1, proof.span()).span());

    src6(account).__validate__(array![]); // (must panic)
}

#[test]
#[should_panic(expected: ('session expired', 'ENTRYPOINT_FAILED'))]
fn test_validate_expired_proof() {
    let account = setup("MockVerifier", fixture_identity());
    let proof = mock_proof(fixture_inputs().span());
    cheat_tx(account.contract_address, login_signature(TX_HASH, proof.span()).span());

    // The clock is at the session's expiry
    start_cheat_block_timestamp_global(EXPIRY);

    src6(account).__validate__(array![]); // (must panic)
}

#[test]
#[should_panic(expected: ('session too long', 'ENTRYPOINT_FAILED'))]
fn test_validate_session_too_long() {
    let account = setup("MockVerifier", fixture_identity());
    let proof = mock_proof(fixture_inputs().span());
    cheat_tx(account.contract_address, login_signature(TX_HASH, proof.span()).span());

    // The clock is one second too early, so the session is longer than MAX_SESSION
    start_cheat_block_timestamp_global(EXPIRY - MAX_SESSION - 1);

    src6(account).__validate__(array![]); // (must panic)
}

#[test]
#[should_panic(expected: ('unknown provider key', 'ENTRYPOINT_FAILED'))]
fn test_validate_key_hash_zero() {
    let account = setup("MockVerifier", fixture_identity());
    let inputs = fixture_inputs();
    let mut zero_key_hash = array![];
    for i in 0..inputs.len() {
        zero_key_hash.append(if i == KEY_HASH_INPUT {
            0
        } else {
            *inputs[i]
        });
    }
    let proof = mock_proof(zero_key_hash.span());
    cheat_tx(account.contract_address, login_signature(TX_HASH, proof.span()).span());

    src6(account).__validate__(array![]); // (must panic)
}

#[test]
fn test_pending_session_signs_transactions_only() {
    let account = setup("MockVerifier", fixture_identity());
    let proof = mock_proof(fixture_inputs().span());
    cheat_tx(account.contract_address, login_signature(TX_HASH, proof.span()).span());
    src6(account).__validate__(array![]);

    cheat_tx(account.contract_address, session_signature(TX_HASH).span());
    assert_eq!(src6(account).__validate__(array![]), starknet::VALIDATED);
    assert_eq!(src6(account).is_valid_signature(TX_HASH, session_signature(TX_HASH)), 0);
}

#[test]
fn test_execute_confirms_session() {
    let account = setup("MockVerifier", fixture_identity());
    let proof = mock_proof(fixture_inputs().span());
    cheat_tx(account.contract_address, login_signature(TX_HASH, proof.span()).span());
    src6(account).__validate__(array![]);

    src6(account).__execute__(array![]);

    let signature = session_signature(TX_HASH);
    assert_eq!(src6(account).is_valid_signature(TX_HASH, signature), starknet::VALIDATED);
}

#[test]
fn test_execute_refuses_unknown_key() {
    let account = setup("MockVerifier", fixture_identity());
    start_cheat_caller_address(REGISTRY, REGISTRY_ADMIN);
    key_registry().remove_key(fixture_key_hash());
    stop_cheat_caller_address(REGISTRY);
    let proof = mock_proof(fixture_inputs().span());
    cheat_tx(account.contract_address, login_signature(TX_HASH, proof.span()).span());
    src6(account).__validate__(array![]);

    // The call would panic if it ran
    let call = Call {
        to: account.contract_address,
        selector: selector!("no_such_entry_point"),
        calldata: [].span(),
    };
    src6(account).__execute__(array![call]);

    // The session reads as expired, so it signs nothing more
    assert_eq!(account.get_session_expiry(session_key(fixture_inputs().span())), 1);
    assert_eq!(src6(account).is_valid_signature(TX_HASH, session_signature(TX_HASH)), 0);
}

#[test]
#[should_panic(expected: ('session already registered', 'ENTRYPOINT_FAILED'))]
fn test_validate_replay() {
    let account = setup("MockVerifier", fixture_identity());
    let proof = mock_proof(fixture_inputs().span());
    cheat_tx(account.contract_address, login_signature(TX_HASH, proof.span()).span());
    src6(account).__validate__(array![]);

    src6(account).__validate__(array![]); // (must panic)
}

#[test]
#[ignore]
#[fork("SEPOLIA")]
fn test_validate_real_proof() {
    let account = setup("Groth16VerifierBN254", fixture_identity());
    let proof = load_proof();
    cheat_tx(account.contract_address, login_signature(TX_HASH, proof.span()).span());

    src6(account).__validate__(array![]);

    assert_eq!(account.get_session_expiry(session_key(fixture_inputs().span())), EXPIRY);
}

// Garaga's MSM class panics in its hint check before the verifier can return an error
#[test]
#[ignore]
#[fork("SEPOLIA")]
#[should_panic(
    expected: (
        'Wrong GLV/FakeGLV decomposition',
        'ENTRYPOINT_FAILED',
        'ENTRYPOINT_FAILED',
        'ENTRYPOINT_FAILED',
    ),
)]
fn test_validate_real_proof_tampered_session_key() {
    let account = setup("Groth16VerifierBN254", fixture_identity());
    let proof = load_proof();

    // Session key 2 replaces the real one (its low half 2, its high half 0), the rest is unchanged
    let low = PROOF_POINTS_FELTS + 1 + 2 * SESSION_KEY_INPUT;
    let mut tampered = array![];
    for i in 0..proof.len() {
        tampered.append(if i == low {
            2
        } else if i == low + 1 {
            0
        } else {
            *proof[i]
        });
    }
    cheat_tx(account.contract_address, login_signature(TX_HASH, tampered.span()).span());

    src6(account).__validate__(array![]); // (must panic)
}
