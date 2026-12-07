export const market = {
  token: '0x547a2a9c5af6e4372ead794e80eaf3f42dbbaaac',
  manager: '0xe2e105d3f7209a9da11f83ccf3e7398a753823f1',
  pool: '0xc638eead649de5e701e1534549206483207aac6fc849e8c2203122ee349070de',
  swap: '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f'
};

// BLOB is currency0 and KNTQ is currency1. Both currencies use 18 decimals.
export function kntqPerBlob(log) {
  if (log.removed || log.address?.toLowerCase() !== market.manager ||
      log.topics?.[0] !== market.swap || log.topics?.[1] !== market.pool ||
      !/^0x[0-9a-f]{384}$/i.test(log.data)) throw Error('Invalid BLOB swap');
  const sqrt = BigInt('0x' + log.data.slice(130, 194));
  if (!sqrt || sqrt >= 2n ** 160n) throw Error('Invalid sqrt price');
  const scaled = (sqrt * sqrt * 10n ** 36n / (1n << 192n)).toString().padStart(37,'0');
  return scaled.slice(0,-36) + '.' + scaled.slice(-36);
}
