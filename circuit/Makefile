.PHONY: image build input release prover test typecheck fmt fmt-check clean fclean

IMAGE = 0th-circuit

# The proving key and witness generator are over GitHub's file size limit, so they are the assets of
# a GitHub release named after the proving key's hash
PROVER_TAG = circuit-$$(awk '$$2 == "login.zkey" { print substr($$1, 1, 12) }' release/prover.b2sum)
PROVER_URL = https://github.com/0th-tech/0th-monorepo/releases/download/$(PROVER_TAG)

image:
	docker build --platform linux/amd64 -q -t $(IMAGE) - < Dockerfile > /dev/null

# The repo's root is mounted, since circomlib is a pnpm link into its node_modules
RUN = docker run --rm --platform linux/amd64 --user "$$(id -u):$$(id -g)" -v "$(abspath ..)":/work \
	-w /work/circuit $(IMAGE)

SNARKJS = pnpm exec snarkjs

# The r1cs and both witness generators need the same -O level, or the signal order won't match
target/login.r1cs target/login_js/login.wasm target/login_cpp/login.cpp &: src/login.circom | image
	mkdir -p target
	$(RUN) circom src/login.circom --r1cs --wasm --c --O2 -l node_modules -o target

build: target/login.r1cs

input:
	node scripts/input.ts

# The 10 below allows a circuit of up to 2^10 = 1024 constraints
target/pot.ptau:
	mkdir -p target
	$(SNARKJS) powersoftau new bn128 10 target/pot_0.ptau
	$(SNARKJS) powersoftau contribute target/pot_0.ptau target/pot_1.ptau -e="$$(openssl rand -hex 32)"
	$(SNARKJS) powersoftau prepare phase2 target/pot_1.ptau $@

# Whoever runs this setup could forge proofs, so its keys are for testnets only
release: target/login.r1cs target/login_cpp/login.cpp target/pot.ptau
	rm -rf release && mkdir release
	$(SNARKJS) groth16 setup target/login.r1cs target/pot.ptau target/login_0.zkey
	$(SNARKJS) zkey contribute target/login_0.zkey release/login.zkey -e="$$(openssl rand -hex 32)"
	$(SNARKJS) zkey export verificationkey release/login.zkey release/vk.json
	cd target && b2sum login.r1cs > ../release/login.r1cs.b2sum
# The binary loads <its path>.dat, so both files keep the same name
	$(RUN) make -s -C target/login_cpp
	cp target/login_cpp/login release/login-witness
	cp target/login_cpp/login.dat release/login-witness.dat
# Uses the server's witness generator, so the release tests it
	$(RUN) release/login-witness fixtures/input.json target/fixture.wtns
	$(SNARKJS) groth16 prove release/login.zkey target/fixture.wtns release/proof.json release/public.json
	$(SNARKJS) groth16 verify release/vk.json release/public.json release/proof.json
	cd release && b2sum login.zkey login-witness login-witness.dat > prover.b2sum
	@echo "Attach release/login.zkey, release/login-witness and release/login-witness.dat to a GitHub release tagged $(PROVER_TAG)"

# Downloads each file of prover.b2sum that is missing or does not match its hash
prover:
	while read -r hash file; do \
		echo "$$hash  release/$$file" | b2sum --quiet -c >/dev/null 2>&1 && continue; \
		curl -fsSL -o release/$$file.part "$(PROVER_URL)/$$file" \
			&& echo "$$hash  release/$$file.part" | b2sum --quiet -c \
			&& mv release/$$file.part release/$$file \
			|| { rm -f release/$$file.part; exit 1; }; \
	done < release/prover.b2sum
	chmod +x release/login-witness

test: build
	cd target && b2sum --quiet -c ../release/login.r1cs.b2sum
	pnpm test

typecheck:
	pnpm run typecheck

fmt:
	pnpm run fmt

fmt-check:
	pnpm run fmt-check

clean:
	rm -rf target

fclean: clean
	docker rmi $(IMAGE) 2>/dev/null || true
