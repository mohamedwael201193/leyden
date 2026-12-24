import { Jar } from '@leyden/pay';

import { config } from './config';

/** Kept apart from the settings, so the landing page does not load the whole Stellar library. */
export const jar = new Jar({ rpcUrl: config.rpc, networkPassphrase: config.passphrase, contract: config.jar, token: config.usdc });
