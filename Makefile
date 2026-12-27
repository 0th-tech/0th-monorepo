export NETWORK ?= devnet
COMPOSE = docker compose -p 0th-$(NETWORK) --env-file chains/starknet/.env.$(NETWORK) --profile '*'
# The real prover does not work on devnet
PROVER = $(if $(filter devnet,$(NETWORK)),fake-prover,prover)

# Compose would use the shell's value first, which may point to another network
unexport STARKNET_RPC_URL

devnet-up:
	$(COMPOSE) up -d --wait devnet

services-up:
	$(COMPOSE) build server key-sync
	$(COMPOSE) up -d --force-recreate --wait $(PROVER) server key-sync

down:
	$(COMPOSE) down

logs:
	$(COMPOSE) logs -f

demo:
	pnpm --filter @0th/demo run build
	pnpm --filter @0th/demo run preview

test:
	pnpm --filter @0th/starknet-tooling run test-data
	scarb --manifest-path chains/starknet/contracts/Scarb.toml fmt --check
	scarb --manifest-path chains/starknet/contracts/Scarb.toml test
	scarb --manifest-path chains/starknet/contracts/Scarb.toml build
	pnpm --filter @0th/starknet-tooling run check-builtins
	pnpm -r run typecheck
	pnpm -r run test

deploy-contracts:
	scarb --manifest-path chains/starknet/contracts/Scarb.toml build
	pnpm --filter @0th/starknet-tooling run deploy-contracts

integration:
	pnpm --filter @0th/integration run integration

.PHONY: devnet-up services-up down logs demo test deploy-contracts integration
