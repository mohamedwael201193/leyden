/** One real payment through this contract on the test network, shown when the provider cannot be reached. */
export const RECORDED = {
  secret: '13f5d9ed180546392596d8cd451ad69a83e6c0fffdad3e9d24e84ba5167d5222',
  hash: '5f0671a6f09998a247423684939c438bf1f0e8582d24325bcd9093239d8ee39c',
  tx: '959edb4ddd5752913ccc04fd523c9046e07cb325fe4703ff15208b63adc7dfe1',
  stroops: '8079433',
};
/** A real tab on the test network: this many Lightning payments to somebody else's wallet, and two transactions. */
export const RECORDED_TAB = {
  count: 100,
  sats: 10,
  middle: 0.5,
  spent: '5868000',
  openTx: '0ae6c6a45823a7b20b19ec3b5fa5cbabaeb2463f56a47471475b88a6b5b985c6',
  closeTx: '6b58289ce2e95f1773be0f92a3801d470d00d0ac973599765b93a995cf1016d0',
};
/** The bill of that payment. It belongs to the test network's own faucet and is paid. */
export const RECORDED_BILL =
  'lntbs16360n1p4j75w5pp5tur8rfhsnxv2y36zx6zf88zr30clp6zc95jryk7djzfj88vwuwwqhp50ehzrzt69ed4ezkgwjretuaa9ju5yyvvl0q8xshprp04jg4mnk2scqzzsxqyz5vqsp5zzxpecaa50pz23kmuhxjdrshg42a2yau7pkexh0u93nsrg2l9fss9qxpqysgq8mdag0zrkr4pgn29202cufayeyxm7q9qhy6nzd0ug46ydm5l92t9xqaqa9tmnua7e44s6pqel2vqjdeze44cap5c3la7e0upjrd954gpyjnxl2';
/**
 * The question to the contract whether it can read this bill with its 61st letter changed, ready to be asked. So the first
 * screen does not need Stellar's whole library for it.
 */
export const WRONG_LETTER =
  'AAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGQAAAAAAAAAAQAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAGAAAAAAAAAABLO4wTwqECfQb8RGVoMdQo7GYqDy7mp+rKEsLpfcHxqoAAAAEcmVhZAAAAAEAAAANAAABO2xudGJzMTYzNjBuMXA0ajc1dzVwcDV0dXI4cmZoc254djJ5MzZ6eDZ6Zjg4enIzMGNscDZ6Yzk1anJ5a3Fkanpmajg4dnd1d3dxaHA1MGVoenJ6dDY5ZWQ0ZXprZ3dqcmV0dWFhOWp1NXl5dnZsMHE4eHNocHJwMDRqZzRtbmsyc2NxenpzeHF5ejV2cXNwNXp6eHBlY2FhNTBwejIza211aHhqZHJzaGc0MmEyeWF1N3BrZXhoMHU5M25zcmcybDlmc3M5cXhwcXlzZ3E4bWRhZzB6cmtyNHBnbjI5MjAyY3VmYXlleXhtN3E5cWh5Nm56ZDB1ZzQ2eWRtNWw5MnQ5eHFhcWE5dG1udWE3ZTQ0czZwcWVsMnZxamRlemU0NGNhcDVjM2xhN2UwdXBqcmQ5NTRncHlqbnhsMgAAAAAAAAAAAAAAAAA=';
