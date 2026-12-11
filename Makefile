.PHONY: tools test typecheck fmt fmt-check clean devnet prover up down logs deploy sync-keys demo integration integration-test prover-image-avx2

tools:
	asdf plugin add nodejs
	asdf plugin add pnpm
	asdf plugin add scarb
	asdf plugin add starknet-foundry
	asdf install
	pnpm install --frozen-lockfile

NETWORK ?= devnet
DEPLOYMENT := $(CURDIR)/chains/starknet/deployments/$(NETWORK).env
include chains/starknet/networks/$(NETWORK).env
-include $(DEPLOYMENT)
-include .env.$(NETWORK)
export

COMPOSE = docker compose -p 0th-$(NETWORK)

# StarkWare's SNIP-36 prover, at the version Sepolia runs
PROVER_VERSION ?= APOLLO-0.14.4-RC.14
PROVER_IMAGE ?= ghcr.io/starkware-libs/starknet-privacy/transaction-prover:$(PROVER_VERSION)

devnet:
	$(COMPOSE) up -d --wait devnet

prover:
	$(COMPOSE) up -d $(PROVER_SERVICE)

up:
	$(COMPOSE) up -d --build --wait server key-sync $(PROVER_SERVICE)

down:
	$(COMPOSE) down

logs:
	$(COMPOSE) logs -f

# A new make reads the registry address that deploy.ts writes
deploy:
	$(MAKE) -C chains/starknet/contracts deploy
	$(MAKE) sync-keys

# Renews Google's keys in the registry once, as key sync does every hour
sync-keys:
	$(MAKE) -C services/key-sync once

# The demo page on http://localhost:5173, for the server make up runs
demo:
	$(MAKE) -C examples/demo dev

# Recreated each run, as StarkWare's prover keeps its memory between proofs
integration:
ifeq ($(NETWORK),devnet)
	$(COMPOSE) up -d --wait devnet
endif
	$(COMPOSE) up -d --force-recreate $(PROVER_SERVICE)
	$(MAKE) deploy
	$(MAKE) integration-test

integration-test:
	$(MAKE) -C chains/starknet/integration test

test:
	$(MAKE) -C packages/protocol test
	$(MAKE) -C packages/sdk test
	$(MAKE) -C chains/starknet/sdk test
	$(MAKE) -C services/server test
	$(MAKE) -C services/key-sync test
	$(MAKE) -C chains/starknet/contracts test

typecheck:
	$(MAKE) -C packages/protocol typecheck
	$(MAKE) -C packages/sdk typecheck
	$(MAKE) -C services/server typecheck
	$(MAKE) -C services/key-sync typecheck
	$(MAKE) -C chains/starknet/contracts typecheck
	$(MAKE) -C chains/starknet/sdk typecheck
	$(MAKE) -C chains/starknet/integration typecheck
	$(MAKE) -C examples/demo typecheck

fmt:
	$(MAKE) -C packages/protocol fmt
	$(MAKE) -C packages/sdk fmt
	$(MAKE) -C services/server fmt
	$(MAKE) -C services/key-sync fmt
	$(MAKE) -C chains/starknet/contracts fmt
	$(MAKE) -C chains/starknet/sdk fmt
	$(MAKE) -C chains/starknet/integration fmt
	$(MAKE) -C examples/demo fmt

fmt-check:
	$(MAKE) -C packages/protocol fmt-check
	$(MAKE) -C packages/sdk fmt-check
	$(MAKE) -C services/server fmt-check
	$(MAKE) -C services/key-sync fmt-check
	$(MAKE) -C chains/starknet/contracts fmt-check
	$(MAKE) -C chains/starknet/sdk fmt-check
	$(MAKE) -C chains/starknet/integration fmt-check
	$(MAKE) -C examples/demo fmt-check

clean:
	$(MAKE) -C chains/starknet/contracts clean
	rm -f chains/starknet/deployments/devnet.env

# The published prover image needs AVX-512: this builds it for AVX2 CPUs (~15 min, ~20 GB of memory).
# Then set PROVER_IMAGE to its tag in .env.<network>
prover-image-avx2:
	rm -rf /tmp/0th-sequencer
	git clone --depth 1 --branch $(PROVER_VERSION) https://github.com/starkware-libs/sequencer /tmp/0th-sequencer
	cd /tmp/0th-sequencer && docker build -f crates/starknet_transaction_prover/Dockerfile \
		--build-arg TARGET_CPU=x86-64-v3 --build-arg GIT_SHA=$$(git rev-parse HEAD) \
		-t 0th/transaction-prover:$(PROVER_VERSION)-avx2 .
	rm -rf /tmp/0th-sequencer
