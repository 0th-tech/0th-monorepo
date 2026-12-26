COMPOSE = docker compose -p 0th-devnet
export NETWORK ?= devnet

unexport STARKNET_RPC_URL

devnet-up:
	$(COMPOSE) up -d --wait devnet

devnet-down:
	$(COMPOSE) down

devnet-restart: devnet-down devnet-up

devnet-logs:
	$(COMPOSE) logs -f

# The real prover does not work on devnet
prover:
	docker compose -p 0th-sepolia --env-file chains/starknet/.env.sepolia up prover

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

key-sync-up:
	docker compose -p 0th-$(NETWORK) up -d --build --force-recreate --wait key-sync || \
		(docker compose -p 0th-$(NETWORK) logs key-sync; exit 1)

key-sync-down:
	docker compose -p 0th-$(NETWORK) rm --stop --force key-sync

integration:
	pnpm --filter @0th/integration run integration

.PHONY: devnet-up devnet-down devnet-restart devnet-logs prover test deploy-contracts key-sync-up key-sync-down integration
