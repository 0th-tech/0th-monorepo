COMPOSE = docker compose -p 0th-$(NETWORK)
NETWORK ?= devnet

devnet-up:
	$(COMPOSE) up -d --wait devnet

devnet-down:
	$(COMPOSE) down

devnet-restart: devnet-down devnet-up

devnet-logs:
	$(COMPOSE) logs -f

.PHONY: devnet-up devnet-down devnet-restart devnet-logs
