.PHONY: build test fmt fmt-check clean

build:
	scarb --release build

test:
	snforge test

fmt:
	scarb fmt

fmt-check:
	scarb fmt --check

clean:
	rm -rf target .snfoundry_cache
