import { type Signature, Signer, stark } from "starknet";

// The account has several keys, so each signature says which public key to check it with
export class StarkSigner extends Signer {
  protected override async signRaw(msgHash: string): Promise<Signature> {
    const [r, s] = stark.formatSignature(await super.signRaw(msgHash));
    return [await this.getPubKey(), r, s];
  }
}
