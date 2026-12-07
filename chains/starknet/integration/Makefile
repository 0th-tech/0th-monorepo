.PHONY: sepolia prover prover-stop prover-image-avx2 typecheck fmt fmt-check

# StarkWare's SNIP-36 prover, at the version Sepolia runs
# The published image needs AVX-512 on an AVX2 machine, run `make prover-image-avx2` once and set PROVER_IMAGE to its tag
PROVER_VERSION ?= APOLLO-0.14.4-RC.14
PROVER_IMAGE ?= ghcr.io/starkware-libs/starknet-privacy/transaction-prover:$(PROVER_VERSION)
PROVER = 0th-prover

# Declares, deploys and funds a test account, proves a login, then sends from the device key
sepolia: prover
	$(MAKE) -C ../contracts build
	pnpm run sepolia

prover:
	@docker ps -q --filter name=^$(PROVER)$$ | grep -q . || \
		docker run -d --rm --name $(PROVER) -p 127.0.0.1:3000:3000 \
			-v "$(CURDIR)/prover.json":/etc/config/config.json:ro \
			$(PROVER_IMAGE) --config-file=/etc/config/config.json

prover-stop:
	docker stop $(PROVER)

# The same source as the published image, compiled for AVX2 CPUs (~15 min, ~20 GB of memory)
prover-image-avx2:
	rm -rf /tmp/0th-sequencer
	git clone --depth 1 --branch $(PROVER_VERSION) https://github.com/starkware-libs/sequencer /tmp/0th-sequencer
	cd /tmp/0th-sequencer && docker build -f crates/starknet_transaction_prover/Dockerfile \
		--build-arg TARGET_CPU=x86-64-v3 --build-arg GIT_SHA=$$(git rev-parse HEAD) \
		-t 0th/transaction-prover:$(PROVER_VERSION)-avx2 .
	rm -rf /tmp/0th-sequencer

typecheck:
	pnpm run typecheck

fmt:
	pnpm run fmt

fmt-check:
	pnpm run fmt-check
