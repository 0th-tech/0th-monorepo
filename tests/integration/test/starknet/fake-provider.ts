import {
  type BigNumberish,
  type Call,
  CairoBytes31,
  CallData,
  ec,
  hash,
} from "starknet";

// It must match the action that the login checker's stub login approves
const ADD_SESSION_KEY = CairoBytes31.fromText("add session key").toHexString();

// FAKE provider user, played by a random Stark key as the login checker's stub login expects
export class FakeProviderUser {
  readonly #secret = ec.starkCurve.utils.randomPrivateKey();
  readonly identity = ec.starkCurve.getStarkKey(this.#secret);

  // The user approves the key, as the nonce of a real provider token will
  loginCall(
    loginChecker: string,
    keyHash: string,
    validUntil: BigNumberish,
  ): Call {
    const approval = hash.computePoseidonHashOnElements([
      ADD_SESSION_KEY,
      keyHash,
      validUntil,
    ]);
    const { r, s } = ec.starkCurve.sign(approval, this.#secret);
    return {
      contractAddress: loginChecker,
      entrypoint: "stub_login",
      calldata: CallData.compile({
        key_hash: keyHash,
        valid_until: validUntil,
        signature: [this.identity, r, s],
      }),
    };
  }
}
