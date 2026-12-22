import { hash, type Signature, Signer, stark } from "starknet";

const SIGNATURE_VERSION = "0x1";
const STARK_KEY = "0x1";

// The account has several keys, so each signature names its format, key type and public key
export class StarkSigner extends Signer {
  async getKeyHash(): Promise<string> {
    return hash.computePoseidonHashOnElements([
      STARK_KEY,
      await this.getPubKey(),
    ]);
  }

  protected override async signRaw(msgHash: string): Promise<Signature> {
    const [r, s] = stark.formatSignature(await super.signRaw(msgHash));
    return [SIGNATURE_VERSION, STARK_KEY, await this.getPubKey(), r, s];
  }
}
