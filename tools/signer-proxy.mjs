// Demo-recording helper: a JSON-RPC endpoint that behaves like a browser wallet
// for the headless recorder. It signs eth_sendTransaction locally with the key of the
// currently selected role (owner or agent) and forwards everything else to the RPC.
// Keys are read from .env.deployer / .env.agent and never leave this process.
import http from 'node:http';
import { createWalletClient, http as vhttp } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { aevum } from '../docs/js/chain.mjs';
import { deployerKey, agentKey } from '../scripts/env.mjs';

const RPC = process.env.RPC_URL || aevum.rpcUrls.default.http[0];
const PORT = Number(process.env.PORT || 8546);
const chain = { ...aevum, rpcUrls: { default: { http: [RPC] } } };
const roles = { owner: privateKeyToAccount(deployerKey()), agent: privateKeyToAccount(agentKey()) };
let role = 'owner';
const wallets = Object.fromEntries(Object.entries(roles).map(([k, a]) => [k, createWalletClient({ chain, account: a, transport: vhttp(RPC) })]));

async function forward(body) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return r.json();
}

http.createServer(async (req, res) => {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'content-type');
  if (req.method === 'OPTIONS') return res.end();
  if (req.url.startsWith('/role/')) { role = req.url.slice(6); res.end(JSON.stringify({ role, address: roles[role].address })); return; }
  let raw = '';
  for await (const c of req) raw += c;
  const body = JSON.parse(raw);
  let out;
  try {
    if (body.method === 'eth_requestAccounts' || body.method === 'eth_accounts') out = { result: [roles[role].address] };
    else if (body.method === 'eth_chainId') out = { result: '0xabe5' };
    else if (['wallet_switchEthereumChain', 'wallet_addEthereumChain', 'wallet_watchAsset'].includes(body.method)) out = { result: null };
    else if (body.method === 'eth_sendTransaction') {
      const t = body.params[0];
      const hash = await wallets[role].sendTransaction({ to: t.to, data: t.data, value: t.value ? BigInt(t.value) : 0n, gas: t.gas ? BigInt(t.gas) : undefined });
      out = { result: hash };
    } else out = await forward(body);
  } catch (e) {
    out = { error: { code: -32000, message: e.shortMessage || e.message } };
  }
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...out }));
}).listen(PORT, () => console.log(`signer proxy on :${PORT} (role ${role}) -> ${RPC}`));
