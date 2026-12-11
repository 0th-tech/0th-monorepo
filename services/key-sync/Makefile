.PHONY: once test typecheck fmt fmt-check

# Run from the root: make sync-keys
once:
	node src/main.ts --once

test:
	pnpm test

typecheck:
	pnpm run typecheck

fmt:
	pnpm run fmt

fmt-check:
	pnpm run fmt-check
