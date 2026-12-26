// The login checker holds a 2048-bit number as 22 limbs of 96 bits, lowest first
export function toLimbs(value: bigint): bigint[] {
  return Array.from({ length: 22 }, (_, i) =>
    BigInt.asUintN(96, value >> BigInt(96 * i)),
  );
}

// Division is too costly in Cairo, so the hint carries each result and the contract checks it
export function rsaHint(signature: bigint, modulus: bigint): bigint[] {
  const hint = toLimbs(signature);
  let power = signature;
  // The exponent 65537 is 16 squarings, then one multiplication by the signature
  for (let i = 0; i < 17; i++) {
    const product = power * (i < 16 ? power : signature);
    power = product % modulus;
    hint.push(...toLimbs(product / modulus), ...toLimbs(power));
  }
  return hint;
}
