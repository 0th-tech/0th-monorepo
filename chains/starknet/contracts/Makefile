.PHONY: build test deploy typecheck fmt fmt-check clean

build:
	scarb --release build

# Runs each package's test script (rsa generates its test cases first)
test:
	scarb test

# Run it from the root (make deploy), which sets the network and the deployment file
deploy: build
	node deploy.ts $(DEPLOYMENT)

typecheck:
	pnpm run typecheck

fmt:
	scarb fmt
	pnpm run fmt

fmt-check:
	scarb fmt --check
	pnpm run fmt-check

clean:
	rm -rf target .snfoundry_cache
