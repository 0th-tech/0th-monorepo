pragma circom 2.2.3;

include "circomlib/circuits/poseidon.circom";

template Login() {
    signal input key_hash;
    signal input iat;
    signal input session_key;
    signal input expiry;

    signal input aud[3];
    signal input aud_len;
    signal input sub[2];
    signal input sub_len;
    signal input salt;
    signal input nonce;
    signal input secret;

    signal output identity;

    // https://accounts.google.com, packed into one 31-byte field
    var ISS = 184555836509371486643724308189912821107977510013873942515868753217256947712;
    identity <== Poseidon(9)([ISS, aud[0], aud[1], aud[2], aud_len, sub[0], sub[1], sub_len, salt]);

    // The letter's nonce must name this session key and expiry
    signal named <== Poseidon(3)([session_key, expiry, secret]);
    nonce === named;
}

component main { public [key_hash, iat, session_key, expiry] } = Login();
