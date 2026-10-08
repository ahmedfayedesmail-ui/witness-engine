import { assertSafeNetworkTarget } from './authorization.js';

export async function assertSafePreflightUrl(url,{label='Network URL'}={}) {
  const parsed=new URL(String(url));
  if(parsed.protocol!=='https:') throw new Error(label+' must use HTTPS.');
  await assertSafeNetworkTarget(parsed.origin);
  return parsed;
}
