.PHONY: build test fmt fmt-check clean

build:
	scarb --release build

# Runs each package's test script (rsa generates its test cases first)
test:
	scarb test

fmt:
	scarb fmt

fmt-check:
	scarb fmt --check

clean:
	rm -rf target .snfoundry_cache
