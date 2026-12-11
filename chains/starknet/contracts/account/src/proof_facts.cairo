use core::poseidon::poseidon_hash_span;
use starknet::ContractAddress;

// Header written by the Starknet OS. The sequencer checks it before __validate__ runs
const VIRTUAL_SNOS: felt252 = 'VIRTUAL_SNOS';
const VIRTUAL_SNOS0: felt252 = 'VIRTUAL_SNOS0';
const HEADER_LEN: u32 = 7;
const PROGRAM_VARIANT: u32 = 1;
const OUTPUT_VERSION: u32 = 3;
const BASE_BLOCK_NUMBER: u32 = 4;

fn check_header(facts: Span<felt252>) {
    assert(facts.len() > HEADER_LEN, 'invalid proof facts');
    assert(*facts[PROGRAM_VARIANT] == VIRTUAL_SNOS, 'invalid proof facts');
    assert(*facts[OUTPUT_VERSION] == VIRTUAL_SNOS0, 'invalid proof facts');
}

/// The block the virtual block ran on. The sequencer checks its hash, so it is genuine
pub fn base_block_number(facts: Span<felt252>) -> u64 {
    check_header(facts);
    (*facts[BASE_BLOCK_NUMBER]).try_into().expect('invalid proof facts')
}

pub fn message_hashes(facts: Span<felt252>) -> Span<felt252> {
    check_header(facts);
    let count: u32 = (*facts[HEADER_LEN]).try_into().expect('invalid proof facts');
    let hashes = facts.slice(HEADER_LEN + 1, facts.len() - HEADER_LEN - 1);
    assert(hashes.len() == count, 'invalid proof facts');
    hashes
}

/// As the Starknet OS hashes an L2 to L1 message
pub fn message_hash(from: ContractAddress, to: felt252, payload: Span<felt252>) -> felt252 {
    let mut data = array![from.into(), to, payload.len().into()];
    data.append_span(payload);
    poseidon_hash_span(data.span())
}
