import { ProviderClient } from '@leyden/pay';

/** Addresses come from the build, never from the provider, so a bad answer cannot redirect money. */
export const config = {
  api: import.meta.env.VITE_API_URL ?? 'https://leyden-provider.onrender.com',
  rpc: import.meta.env.VITE_RPC_URL ?? 'https://soroban-testnet.stellar.org',
  horizon: 'https://horizon-testnet.stellar.org',
  passphrase: 'Test SDF Network ; September 2015',
  jar: import.meta.env.VITE_JAR ?? 'CAZ6RQF3TOIYS25I2ZYZZOGWVFCAWOJMDY44KCFLMQK2774IBF6MGK6O',
  /** Keeps the limits of allowances. */
  allowance: import.meta.env.VITE_ALLOWANCE ?? 'CBHFAQG6NUVJVRQC72A6QIK4L4QLLP7QD3MBGTTWGGDKPRMGYPSMCD7Z',
  usdc: import.meta.env.VITE_USDC ?? 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
  usdcIssuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  repo: 'https://github.com/mohamedwael201193/leyden',
  /** The main network, where we pay small invoices for visitors. Without a contract there, no page offers it. */
  real: {
    network: (import.meta.env.VITE_REAL_NETWORK ?? 'mainnet') as 'mainnet' | 'testnet',
    api: import.meta.env.VITE_REAL_API ?? 'https://leyden-provider.onrender.com/real',
    jar: import.meta.env.VITE_REAL_JAR ?? '',
  },
} as const;

/** Whether we can pay for visitors at all: without a contract on that network, no page offers it. */
export const hasReal = config.real.jar !== '';

export const provider = new ProviderClient(config.api);

export const txLink = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const contractLink = `https://stellar.expert/explorer/testnet/contract/${config.jar}`;
