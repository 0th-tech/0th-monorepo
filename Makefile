.PHONY: test typecheck fmt fmt-check sepolia

test:
	$(MAKE) -C chains/starknet/contracts test

typecheck:
	$(MAKE) -C chains/starknet/integration typecheck

fmt:
	$(MAKE) -C chains/starknet/contracts fmt
	$(MAKE) -C chains/starknet/integration fmt

fmt-check:
	$(MAKE) -C chains/starknet/contracts fmt-check
	$(MAKE) -C chains/starknet/integration fmt-check

# The login flow on Sepolia, against a running prover
sepolia:
	$(MAKE) -C chains/starknet/integration sepolia
