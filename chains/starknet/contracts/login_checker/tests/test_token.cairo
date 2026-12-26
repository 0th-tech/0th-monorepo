// Project
use login_checker::token::{Claims, decode_payload, read_claims};

fn bytes(text: ByteArray) -> Span<u8> {
    text.into_iter().collect::<Array<u8>>().span()
}

fn read(json: ByteArray) -> Claims {
    read_claims(bytes(json))
}

// Reads valid claims followed by more JSON
fn read_with(more: ByteArray) -> Claims {
    read(
        format!(
            "{{\"iss\":\"provider.test\",\"aud\":\"a\",\"sub\":\"s\",\"nonce\":\"n\",\"exp\":1{more}}}",
        ),
    )
}

#[test]
fn test_decode_payload_reads_every_base64url_character() {
    // The payload is between the first dot and the end, and holds the 64 characters in order
    let payload = decode_payload(
        @"header.ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_",
    );

    // Verify the 48 decoded bytes
    let mut expected = "";
    expected.append_word(0x00108310518720928b30d38f41149351559761969b71d79f8218a39259a7a2, 31);
    expected.append_word(0x9aabb2dbafc31cb3d35db7e39ebbf3dfbf, 17);
    assert!(payload == bytes(expected));
}

#[test]
fn test_decode_payload_reads_every_length() {
    assert!(decode_payload(@".YQ") == bytes("a"));
    assert!(decode_payload(@".YWI") == bytes("ab"));
    assert!(decode_payload(@".YWJj") == bytes("abc"));
}

#[test]
#[should_panic(expected: 'invalid token')]
fn test_decode_payload_rejects_a_character_outside_base64url() {
    // Standard base64 uses this character, but a token does not (should panic)
    decode_payload(@".YWJ+");
}

#[test]
fn test_read_claims_steps_over_other_claims() {
    // The name tries to pass for a user id, and other claims are not text
    let claims = read(
        "{\"iss\":\"https://provider.test\",\"name\":\"\\\\\\\",\\\"sub\\\":\\\"evil\",\"sub\":\"user\",\"ok\":true,\"team\":null,\"iat\":1,\"exp\":25,\"aud\":\"dapp\",\"nonce\":\"0x1\"}",
    );

    assert!(claims.user_id == "user");
    assert!(claims.client_id == "dapp");
    assert!(claims.nonce == "0x1");
    assert_eq!(claims.expiry, 25);
}

#[test]
fn test_read_claims_drops_https_from_the_issuer() {
    let claims = read(
        "{\"iss\":\"https://provider.test\",\"aud\":\"a\",\"sub\":\"s\",\"nonce\":\"n\",\"exp\":1}",
    );

    // Verify it reads the same issuer as in a token without https
    assert!(claims.issuer == "provider.test");
    assert!(read_with("").issuer == "provider.test");
}

#[test]
#[should_panic(expected: 'invalid token')]
fn test_read_claims_rejects_a_repeated_claim() {
    read_with(",\"sub\":\"other\"");
}

#[test]
#[should_panic(expected: 'invalid token')]
fn test_read_claims_rejects_an_escaped_name() {
    // This name is another way to write sub
    read_with(",\"\\u0073ub\":\"other\"");
}

#[test]
#[should_panic(expected: 'invalid token')]
fn test_read_claims_rejects_a_nested_value() {
    read_with(",\"team\":{\"sub\":\"other\"}");
}

#[test]
#[should_panic(expected: 'invalid token')]
fn test_read_claims_rejects_an_escaped_claim() {
    read("{\"iss\":\"i\",\"aud\":\"a\",\"sub\":\"\\u0073\",\"nonce\":\"n\",\"exp\":1}");
}

#[test]
#[should_panic(expected: 'invalid token')]
fn test_read_claims_rejects_a_list_of_client_ids() {
    read("{\"iss\":\"i\",\"aud\":[\"a\",\"b\"],\"sub\":\"s\",\"nonce\":\"n\",\"exp\":1}");
}

#[test]
#[should_panic(expected: 'invalid token')]
fn test_read_claims_rejects_a_missing_claim() {
    read("{\"iss\":\"i\",\"aud\":\"a\",\"sub\":\"s\",\"exp\":1}");
}
