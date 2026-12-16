COMPOSE = docker compose -p 0th-$(NETWORK)
export NETWORK ?= devnet

devnet-up:
	$(COMPOSE) up -d --wait devnet

devnet-down:
	$(COMPOSE) down

devnet-restart: devnet-down devnet-up

devnet-logs:
	$(COMPOSE) logs -f

test:
	scarb --manifest-path chains/starknet/contracts/Scarb.toml fmt --check
	scarb --manifest-path chains/starknet/contracts/Scarb.toml test
	pnpm -r run typecheck
	pnpm -r run test

deploy-contracts:
	scarb --manifest-path chains/starknet/contracts/Scarb.toml build
	pnpm --filter @0th/starknet-tooling run deploy-contracts

integration:
	pnpm --filter @0th/integration run integration

.PHONY: devnet-up devnet-down devnet-restart devnet-logs test deploy-contracts integration
