import { Jar, ProviderClient } from '@leyden/pay';

/** Addresses come from the build, never from the provider, so a bad answer cannot redirect money. */
export const config = {
  api: import.meta.env.VITE_API_URL ?? 'https://leyden-provider.onrender.com',
  rpc: import.meta.env.VITE_RPC_URL ?? 'https://soroban-testnet.stellar.org',
  horizon: 'https://horizon-testnet.stellar.org',
  passphrase: 'Test SDF Network ; September 2015',
  jar: import.meta.env.VITE_JAR ?? 'CDXVI4WJ2ZOZGRMPJEUR6ZNEDY3NHJUSUZTYULUS4CZ2I2BQQE7SZBCD',
  usdc: import.meta.env.VITE_USDC ?? 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
  usdcIssuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  repo: 'https://github.com/mohamedwael201193/leyden',
} as const;

export const provider = new ProviderClient(config.api);
export const jar = new Jar({ rpcUrl: config.rpc, networkPassphrase: config.passphrase, contract: config.jar, token: config.usdc });

export const txLink = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const contractLink = `https://stellar.expert/explorer/testnet/contract/${config.jar}`;
