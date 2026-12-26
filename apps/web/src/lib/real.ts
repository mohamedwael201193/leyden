import { Jar, ProviderClient, type Status } from '@leyden/pay';
import { useQuery } from '@tanstack/react-query';

import { config } from './config';

const { network, api, jar } = config.real;
const NET = {
  mainnet: { rpc: 'https://mainnet.sorobanrpc.com', passphrase: 'Public Global Stellar Network ; September 2015', usdc: 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75', explorer: 'public', invoices: 'mainnet' },
  // The same page with test money, to rehearse it. It then says so.
  testnet: { rpc: config.rpc, passphrase: config.passphrase, usdc: config.usdc, explorer: 'testnet', invoices: 'signet' },
}[network];

/** Whether we can pay for visitors at all: without a contract on that network, no page offers it. */
export const hasReal = jar !== '';
export const real = {
  ...NET,
  money: network === 'mainnet' ? 'real' : 'test',
  client: new ProviderClient(api),
  tx: (hash: string) => `https://stellar.expert/explorer/${NET.explorer}/tx/${hash}`,
  contract: `https://stellar.expert/explorer/${NET.explorer}/contract/${jar}`,
};
/** Asked straight from this browser, so the answer does not come from us. */
export const realJar = () => new Jar({ rpcUrl: NET.rpc, networkPassphrase: NET.passphrase, contract: jar, token: NET.usdc });

export const useRealStatus = () => useQuery<Status>({ queryKey: ['real'], queryFn: () => real.client.status(), enabled: hasReal, refetchInterval: 20_000, retry: 1 });
