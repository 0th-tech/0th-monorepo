import {
  LoginExpired,
  type Session,
  endSession,
  loginProof,
  updateSession,
} from "@0th/sdk";
import {
  Account,
  type AllowArray,
  type Call,
  type RpcProvider,
  type Signature,
  Signer,
  type UniversalDetails,
  ec,
  num,
} from "starknet";

// The account refuses a login proof whose base block is older than this (account.cairo)
const MAX_PROOF_AGE = 2000n;
// Blocks the login transaction may take to land
const SEND_BLOCKS = 20n;
// Where the proof facts keep their base block number (account/src/proof_facts.cairo)
const BASE_BLOCK_NUMBER = 4;

/** Signs as the account expects: [device key, r, s], then extra (the login's expiry) */
export class DeviceSigner extends Signer {
  readonly #extra: readonly string[];

  constructor(privateKey: string, extra: readonly string[] = []) {
    super(privateKey);
    this.#extra = extra;
  }

  protected override async signRaw(msgHash: string): Promise<Signature> {
    const { r, s } = ec.starkCurve.sign(msgHash, this.pk);
    return [
      ec.starkCurve.getStarkKey(this.pk),
      num.toHex(r),
      num.toHex(s),
      ...this.#extra,
    ];
  }
}

/**
 * The user's account, signed by the session's device key.
 * Until the account has registered the key, a transaction carries the login proof, which registers it.
 */
export class DeviceAccount extends Account {
  #session: Session;
  readonly #serverUrl: string;

  constructor(provider: RpcProvider, session: Session, serverUrl: string) {
    super({
      provider,
      address: session.address,
      signer: new DeviceSigner(session.deviceKey.privateKey),
    });
    this.#session = session;
    this.#serverUrl = serverUrl;
  }

  /**
   * The login transaction estimates its own fee, so it ignores the fee limits it is given.
   * It returns once it is in a block, with the key registered.
   * If the proof is too old to register the key, the session ends with LoginExpired.
   */
  override async execute(
    calls: AllowArray<Call>,
    details: UniversalDetails = {},
  ) {
    if (!this.#session.login || (await this.#loginDone()))
      return super.execute(calls, details);
    const { proof, proofFacts } = await loginProof(
      this.#session,
      this.#serverUrl,
    );
    if (!(await this.#proofLive(proofFacts))) {
      endSession(this.#session);
      throw new LoginExpired();
    }
    const { deviceKey, expiry } = this.#session;
    const login = new Account({
      provider: this.provider,
      address: this.address,
      signer: new DeviceSigner(deviceKey.privateKey, [num.toHex(expiry)]),
    });
    // Validation writes the key, so a fee estimated without it is too low
    const { resourceBounds: _, ...rest } = details;
    const sent = await login.execute(calls, {
      ...rest,
      proof,
      proofFacts,
      skipValidate: false,
    });
    // Until the key is registered, the next transaction would carry the proof again
    await this.provider.waitForTransaction(sent.transaction_hash);
    await this.#loginDone();
    return sent;
  }

  // Whether the account still accepts the proof once the transaction lands
  async #proofLive(proofFacts: string[]): Promise<boolean> {
    const base = BigInt(proofFacts[BASE_BLOCK_NUMBER] ?? 0);
    const block = BigInt(await this.provider.getBlockNumber());
    return block + SEND_BLOCKS <= base + MAX_PROOF_AGE;
  }

  /** Whether the account holds the device key. If it does, the session drops its login */
  async #loginDone(): Promise<boolean> {
    const [expiry] = await this.provider.callContract({
      contractAddress: this.address,
      entrypoint: "get_device_key_expiry",
      calldata: [num.toHex(this.#session.deviceKey.publicKey)],
    });
    if (!BigInt(expiry ?? 0)) return false;
    const { login: _, ...registered } = this.#session;
    this.#session = registered;
    updateSession(registered);
    return true;
  }
}
