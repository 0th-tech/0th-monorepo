.PHONY: test typecheck fmt fmt-check

# Run it with make integration from the root, which deploys and starts the prover first.
# StarkWare's prover cannot read devnet, so there a fake one runs beside the test
test:
ifeq ($(NETWORK),devnet)
	node src/fake-prover.ts & trap 'kill $$!' EXIT; pnpm test
else
	pnpm test
endif

typecheck:
	pnpm run typecheck

fmt:
	pnpm run fmt

fmt-check:
	pnpm run fmt-check
