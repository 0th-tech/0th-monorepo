import { Account, CallData, RpcProvider, cairo, logger } from "starknet";

logger.setLogLevel("ERROR");

type RegistryConfig = {
  rpcUrl: string;
  registry: string;
  adminAddress: string;
  adminPrivateKey: string;
};

// A key the provider stops serving is never removed: it stops being valid 30 days after its last renewal
export function keyRenewer(config: RegistryConfig) {
  const provider = new RpcProvider({ nodeUrl: config.rpcUrl });
  const admin = new Account({
    provider,
    address: config.adminAddress,
    signer: config.adminPrivateKey,
  });
  return async (keys: bigint[]) => {
    const { transaction_hash } = await admin.execute(
      keys.map((key) => ({
        contractAddress: config.registry,
        entrypoint: "renew_key",
        calldata: CallData.compile([cairo.uint256(key)]),
      })),
    );
    await provider.waitForTransaction(transaction_hash);
  };
}
