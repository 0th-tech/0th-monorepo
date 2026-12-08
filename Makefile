.PHONY: test typecheck fmt fmt-check sepolia

test:
	$(MAKE) -C packages/protocol test
	$(MAKE) -C services/server test
	$(MAKE) -C chains/starknet/contracts test

typecheck:
	$(MAKE) -C packages/protocol typecheck
	$(MAKE) -C services/server typecheck
	$(MAKE) -C chains/starknet/integration typecheck

fmt:
	$(MAKE) -C packages/protocol fmt
	$(MAKE) -C services/server fmt
	$(MAKE) -C chains/starknet/contracts fmt
	$(MAKE) -C chains/starknet/integration fmt

fmt-check:
	$(MAKE) -C packages/protocol fmt-check
	$(MAKE) -C services/server fmt-check
	$(MAKE) -C chains/starknet/contracts fmt-check
	$(MAKE) -C chains/starknet/integration fmt-check

# The login flow on Sepolia, against a running prover
sepolia:
	$(MAKE) -C chains/starknet/integration sepolia
