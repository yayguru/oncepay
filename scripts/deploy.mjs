// Deploys OncePay to QDay Aevum testnet (chain 44005) and sets up the demo vault.
// Usage: node scripts/deploy.mjs            (public RPC)
//        RPC_URL=http://127.0.0.1:8545 NETWORK=aevum-fork node scripts/deploy.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { parseEther, keccak256, toHex, getAddress, parseEventLogs, formatEther } from 'viem';
import { clients, VAULT_ABI } from '../agent/core.mjs';
import { TUSD8, ERC20_ABI } from '../docs/js/chain.mjs';
import { toUnits, fromUnits } from '../docs/js/rules.mjs';
import { deployerKey, agentKey } from './env.mjs';

const NETWORK = process.env.NETWORK || 'aevum-testnet';
const AGENT_URI = process.env.AGENT_URI || 'https://yayguru.github.io/oncepay/agent.json';
const abi = (n) => JSON.parse(readFileSync(`docs/abi/${n}.json`, 'utf8'));
const code = (n) => readFileSync(`deployments/bytecode/${n}.hex`, 'utf8').trim();

const owner = clients(deployerKey());
const agent = clients(agentKey());
const { pub } = owner;
const out = { network: NETWORK, chainId: 44005, token: TUSD8, txs: {} };
const rec = async (label, hash) => {
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rc.status !== 'success') throw new Error(`${label} reverted: ${hash}`);
  out.txs[label] = hash;
  console.log(`${label.padEnd(18)} ${hash}`);
  return rc;
};

const chainId = await pub.getChainId();
if (chainId !== 44005) throw new Error(`Refusing: chain id ${chainId}, expected 44005 (Aevum testnet)`);
const gas = await pub.getBalance({ address: owner.account.address });
const usd = await pub.readContract({ address: TUSD8, abi: ERC20_ABI, functionName: 'balanceOf', args: [owner.account.address] });
console.log(`deployer ${owner.account.address}  tQDAY ${formatEther(gas)}  tUSD8 ${fromUnits(usd)}`);
const FUND = toUnits(process.env.FUND || '0.80');
if (gas < parseEther('0.02')) throw new Error('Need at least 0.02 tQDAY on the deployer (faucet.qday.info)');
if (usd < FUND) throw new Error(`Need ${fromUnits(FUND)} tUSD8 on the deployer (faucet.qday.info, tUSD8 tab)`);

out.deployer = owner.account.address;
out.agent = agent.account.address;
out.startBlock = Number(await pub.getBlockNumber());

let rc = await rec('deployRegistry', await owner.wallet.deployContract({ abi: abi('AgentIdentityRegistry'), bytecode: code('AgentIdentityRegistry') }));
out.registry = rc.contractAddress;
rc = await rec('deployFactory', await owner.wallet.deployContract({ abi: abi('OncePayFactory'), bytecode: code('OncePayFactory'), args: [TUSD8, out.registry] }));
out.factory = rc.contractAddress;

await rec('gasForAgent', await owner.wallet.sendTransaction({ to: agent.account.address, value: parseEther('0.01') }));

rc = await rec('agentRegister', await agent.wallet.writeContract({ address: out.registry, abi: abi('AgentIdentityRegistry'), functionName: 'register', args: [AGENT_URI] }));
out.agentId = Number(parseEventLogs({ abi: abi('AgentIdentityRegistry'), logs: rc.logs, eventName: 'Registered' })[0].args.agentId);
out.agentURI = AGENT_URI;

rc = await rec('createVault', await owner.wallet.writeContract({ address: out.factory, abi: abi('OncePayFactory'), functionName: 'createVault' }));
out.vault = parseEventLogs({ abi: abi('OncePayFactory'), logs: rc.logs, eventName: 'VaultCreated' })[0].args.vault;

// Demo payees: fixed addresses derived from a label, no private keys exist for them.
const demoAddr = (s) => getAddress('0x' + keccak256(toHex(`oncepay-demo-payee:${s}`)).slice(-40));
out.payees = { Maria: demoAddr('maria'), Juan: demoAddr('juan') };
await rec('payeeMaria', await owner.wallet.writeContract({ address: out.vault, abi: VAULT_ABI, functionName: 'setPayee', args: [out.payees.Maria, true, 0n, 'Maria'] }));
await rec('payeeJuan', await owner.wallet.writeContract({ address: out.vault, abi: VAULT_ABI, functionName: 'setPayee', args: [out.payees.Juan, true, toUnits('0.30'), 'Juan'] }));

const now = Number((await pub.getBlock()).timestamp);
out.session = { perTxCap: '0.50', dailyCap: '0.70', approvalAbove: '0.25', expiresAt: now + 30 * 86400 };
await rec('grantSession', await owner.wallet.writeContract({
  address: out.vault, abi: VAULT_ABI, functionName: 'grantSession',
  args: [agent.account.address, BigInt(out.agentId), toUnits('0.50'), toUnits('0.70'), toUnits('0.25'), BigInt(out.session.expiresAt)],
}));
await rec('fundVault', await owner.wallet.writeContract({ address: TUSD8, abi: ERC20_ABI, functionName: 'transfer', args: [out.vault, FUND] }));
out.funded = fromUnits(FUND);

writeFileSync(`deployments/${NETWORK}.json`, JSON.stringify(out, null, 2));
if (NETWORK === 'aevum-testnet') writeFileSync('docs/deployment.json', JSON.stringify(out, null, 2));
console.log(`\nvault ${out.vault}\nwritten deployments/${NETWORK}.json`);
