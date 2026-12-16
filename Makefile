COMPOSE = docker compose -p 0th-$(NETWORK)
NETWORK ?= devnet

devnet-up:
	$(COMPOSE) up -d --wait devnet

devnet-down:
	$(COMPOSE) down

devnet-restart: devnet-down devnet-up

devnet-logs:
	$(COMPOSE) logs -f

deploy-contracts:
	scarb --manifest-path chains/starknet/contracts/Scarb.toml build
	NETWORK=$(NETWORK) pnpm --filter @0th/starknet-scripts run deploy-contracts

.PHONY: devnet-up devnet-down devnet-restart devnet-logs deploy-contracts
