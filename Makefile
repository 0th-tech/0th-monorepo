.PHONY: tools test typecheck fmt fmt-check clean devnet prover down logs deploy integration integration-test prover-image-avx2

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
	$(COMPOSE) up -d prover

down:
	$(COMPOSE) down

logs:
	$(COMPOSE) logs -f

deploy:
	$(MAKE) -C chains/starknet/contracts deploy

# The prover starts first, so it boots during the deploy. It is recreated each run, as it keeps
# its memory between proofs
integration:
	@test "$(NETWORK)" != devnet || { echo "make integration needs a devnet prover, not built yet: use NETWORK=sepolia"; exit 1; }
	$(COMPOSE) up -d --force-recreate prover
	$(MAKE) deploy
	$(MAKE) integration-test

integration-test:
	$(MAKE) -C chains/starknet/integration test

test:
	$(MAKE) -C packages/protocol test
	$(MAKE) -C services/server test
	$(MAKE) -C chains/starknet/contracts test

typecheck:
	$(MAKE) -C packages/protocol typecheck
	$(MAKE) -C services/server typecheck
	$(MAKE) -C chains/starknet/contracts typecheck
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
