export const manager = '0xe2e105d3f7209a9da11f83ccf3e7398a753823f1';
const initTopic = '0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438';
const swapTopic = '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f';

export function topFive(tokens) {
  const selected = tokens.slice(0, 5);
  if (selected.length !== 5 || new Set(selected.map(t => t.address.toLowerCase())).size !== 5)
    throw Error('Incomplete or duplicated market ranking');
  for (const [i,t] of selected.entries()) {
    if (!/^0x[0-9a-f]{40}$/i.test(t.address) || !/^0x[0-9a-f]{64}$/i.test(t.poolId) ||
        !(Number(t.marketCapUsd)>0) || (i && Number(t.marketCapUsd)>Number(selected[i-1].marketCapUsd)))
      throw Error('Invalid market-cap ranking');
  }
  return selected;
}
function matches(log, pool, topic) {
  return !log.removed && log.address.toLowerCase() === manager && log.topics[0] === topic && log.topics[1] === pool;
}
export function tokenIsFirst(logs, market) {
  const init = logs.find(log => matches(log, market.poolId, initTopic));
  if (!init || init.topics.length !== 4) throw Error('Missing pool initialization');
  const currencies = init.topics.slice(2).map(t=>'0x'+t.slice(-40));
  const token = market.address.toLowerCase(), quote = market.quote.address.toLowerCase();
  if(token === quote || !currencies.includes(token) || !currencies.includes(quote)) throw Error('Pool currencies mismatch');
  return currencies[0] === token;
}
export function quotePrice(log, pool, first, tokenDecimals, quoteDecimals) {
  if (!log || !matches(log,pool,swapTopic) || !/^0x[0-9a-f]{384}$/i.test(log.data)) throw Error('Invalid swap');
  const sqrt=BigInt('0x'+log.data.slice(130,194));
  return priceFromSqrt(sqrt,first,tokenDecimals,quoteDecimals);
}
export function priceFromSqrt(sqrt,first,tokenDecimals,quoteDecimals) {
  if (!sqrt || sqrt >= 2n**160n) throw Error('Invalid sqrt price');
  const squared=sqrt*sqrt, scale=1n<<192n;
  const units=(first?squared:scale)*10n**BigInt(36+tokenDecimals)/((first?scale:squared)*10n**BigInt(quoteDecimals));
  const digits=units.toString().padStart(37,'0');
  return digits.slice(0,-36)+'.'+digits.slice(-36);
}
