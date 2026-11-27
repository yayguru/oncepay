import { createPublicClient, createWalletClient, custom, http, parseEventLogs, BaseError, decodeErrorResult } from 'viem';
import { aevum, TUSD8, EXPLORER, LOG_RANGE, ERC20_ABI } from './chain.mjs';
import { CODES, STATUS, parseInstruction, toUnits, fromUnits } from './rules.mjs';
import { payoutId, memo32 } from './ids.mjs';

const qs = new URLSearchParams(location.search);
const RPC = qs.get('rpc') || aevum.rpcUrls.default.http[0];
const chain = { ...aevum, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 3 }) });
const load = (f) => fetch(f, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const [VAULT_ABI, FACTORY_ABI, REG_ABI] = await Promise.all(['abi/OncePayVault.json', 'abi/OncePayFactory.json', 'abi/AgentIdentityRegistry.json'].map(load));
const DEP = (await load(qs.get('dep') || 'deployment.json')) || {};

const $ = (id) => document.getElementById(id);
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
const addr = (a) => `<a class="mono" href="${EXPLORER}/address/${a}" target="_blank" rel="noopener">${short(a)}</a>`;
const txl = (h) => `<a class="mono" href="${EXPLORER}/tx/${h}" target="_blank" rel="noopener">${short(h)}</a>`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function toast(msg, err = false) {
  const t = $('toast');
  t.innerHTML = msg;
  t.className = err ? 'err' : '';
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), err ? 9000 : 6000);
}
function plain(e) {
  if (e instanceof BaseError) {
    if (/User rejected|denied/i.test(e.message)) return 'You cancelled the request in your wallet.';
    const data = e.walk?.((x) => x?.data)?.data;
    if (typeof data === 'string' && data.startsWith('0x')) {
      for (const abi of [VAULT_ABI, REG_ABI]) {
        try {
          const d = decodeErrorResult({ abi, data });
          if (d.errorName === 'Refused') return `The vault refused: ${CODES[Number(d.args[0])].text}.`;
          return { NotOwner: 'Only the vault owner can do that.', NotPending: 'That payout is not waiting for approval.', NotAgentOwner: 'Only the agent wallet can change its identity.', UnknownAgent: 'No agent with that ERC-8004 id.' }[d.errorName] || d.errorName;
        } catch {}
      }
    }
    if (/insufficient funds/i.test(e.message)) return 'Not enough tQDAY for gas. Get some at faucet.qday.info.';
    return e.shortMessage || e.message;
  }
  return String(e?.message || e);
}

let VAULT = qs.get('vault') || DEP.vault;
let account, wallet, state = {};

// ------------------------------------------------------------------ network
async function netStatus() {
  try {
    const [id, bn] = await Promise.all([pub.getChainId(), pub.getBlockNumber()]);
    const fork = /127\.0\.0\.1|localhost/.test(RPC);
    $('net').innerHTML = id === 44005 ? `<b>●</b> ${fork ? 'Local fork of Aevum testnet' : 'Aevum testnet'} · chain 44005 · block ${bn.toLocaleString('en')}` : `<span class="bad">Wrong chain ${id}</span>`;
  } catch {
    $('net').innerHTML = '<span class="bad">RPC unreachable, retrying…</span>';
  }
}
netStatus();
setInterval(netStatus, 6000);

const addChainParams = { chainId: '0xabe5', chainName: 'QDay Aevum', nativeCurrency: { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 }, rpcUrls: ['https://rpc-test.qday.info'], blockExplorerUrls: [EXPLORER] };
$('addNet').onclick = async () => {
  if (!window.ethereum) return toast('No browser wallet found. Install MetaMask or Rabby.', true);
  try { await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [addChainParams] }); toast('Aevum testnet added.'); } catch (e) { toast(plain(e), true); }
};
$('addToken').onclick = async () => {
  if (!window.ethereum) return toast('No browser wallet found.', true);
  try { await window.ethereum.request({ method: 'wallet_watchAsset', params: { type: 'ERC20', options: { address: TUSD8, symbol: 'tUSD8', decimals: 6 } } }); } catch (e) { toast(plain(e), true); }
};

async function connect() {
  if (!window.ethereum) return toast('No browser wallet found. You can still read everything here without one.', true);
  try {
    [account] = await window.ethereum.request({ method: 'eth_requestAccounts' });
    const cid = await window.ethereum.request({ method: 'eth_chainId' });
    if (cid !== '0xabe5') {
      try { await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0xabe5' }] }); }
      catch { await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [addChainParams] }); }
    }
    wallet = createWalletClient({ chain, transport: custom(window.ethereum), account });
    $('connect').textContent = short(account);
    window.ethereum.on?.('accountsChanged', () => location.reload());
    await refresh();
    await myVaults();
  } catch (e) { toast(plain(e), true); }
}
$('connect').onclick = connect;

async function send(label, req) {
  if (!wallet) { await connect(); if (!wallet) return; }
  try {
    toast(`${label}: confirm in your wallet…`);
    const hash = await wallet.writeContract({ account, chain, ...req });
    toast(`${label}: sent ${txl(hash)}, waiting for the block…`);
    const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120000 });
    if (rc.status !== 'success') throw new Error(`Transaction failed on-chain: ${hash}`);
    toast(`${label}: confirmed ${txl(hash)}`);
    await refresh();
    return rc;
  } catch (e) { toast(`${label}: ${plain(e)}`, true); }
}

// ------------------------------------------------------------------ vault view
const read = (functionName, args = [], address = VAULT, abi = VAULT_ABI) => pub.readContract({ address, abi, functionName, args });

async function refresh() {
  if (!VAULT) {
    $('vaultKv').innerHTML = DEP.factory
      ? '<div>Status</div><div>No vault yet. Open one below, or paste an address.</div>'
      : '<div>Status</div><div>The Aevum testnet deployment is not published here yet. You can still read any vault by pasting its address.</div>';
    $('sessionKv').innerHTML = '';
    return;
  }
  $('vaultInput').value = VAULT;
  try {
    const [owner, paused, bal, payeeCount] = await Promise.all([read('owner'), read('paused'), read('balance'), read('payeeCount')]);
    const agent = DEP.vault?.toLowerCase() === VAULT.toLowerCase() ? DEP.agent : qs.get('agent') || DEP.agent;
    state = { owner, paused, bal, agent };
    document.body.classList.toggle('is-owner', !!account && account.toLowerCase() === owner.toLowerCase());
    $('vaultKv').innerHTML = `
      <div>Address</div><div>${addr(VAULT)}</div>
      <div>Balance</div><div><b>${fromUnits(bal)} tUSD8</b></div>
      <div>Owner</div><div>${addr(owner)}</div>
      <div>State</div><div>${paused ? '<span class="pill no">Paused</span>' : '<span class="pill ok">Live</span>'}</div>
      <div>Token</div><div>${addr(TUSD8)} tUSD8 · 6 decimals</div>`;
    $('pause').textContent = paused ? 'Unpause vault' : 'Pause vault';

    const payees = [];
    for (let i = 0n; i < payeeCount; i++) {
      const a = await read('payeeList', [i]);
      const [allowed, cap, label] = await read('payees', [a]);
      payees.push({ address: a, allowed, cap, label });
    }
    state.payees = payees;
    $('payeeTbl').querySelector('tbody').innerHTML = payees.map((p) => `<tr><td>${esc(p.label)} ${p.allowed ? '' : '<span class="pill no">removed</span>'}</td><td>${addr(p.address)}</td><td>${p.cap ? fromUnits(p.cap) : '—'}</td></tr>`).join('') || '<tr><td colspan=3 class="muted">No payees yet</td></tr>';

    if (agent) {
      const [agentId, perTx, daily, apprAbove, exp, active] = await read('sessions', [agent]);
      const left = await read('remainingToday', [agent]);
      let ident = '—', uri = '';
      try {
        const reg = await read('identity');
        const [o, u] = await Promise.all([read('ownerOf', [agentId], reg, REG_ABI), read('tokenURI', [agentId], reg, REG_ABI)]);
        ident = `#${agentId} ${o.toLowerCase() === agent.toLowerCase() ? '<span class="pill ok">owned by agent</span>' : '<span class="pill no">not owned by agent</span>'}`;
        uri = u;
      } catch {}
      const expired = Number(exp) * 1000 < Date.now();
      state.session = { agentId, perTx, daily, apprAbove, exp, active };
      $('sessionKv').innerHTML = `
        <div>Agent key</div><div>${addr(agent)}</div>
        <div>ERC-8004 id</div><div>${ident}${uri ? ` · <a href="${esc(uri)}" target="_blank" rel="noopener">agent card</a>` : ''}</div>
        <div>Status</div><div>${!active ? '<span class="pill no">Revoked</span>' : expired ? '<span class="pill no">Expired</span>' : '<span class="pill ok">Active</span>'}</div>
        <div>Per payout</div><div>${fromUnits(perTx)} tUSD8</div>
        <div>Per day</div><div>${fromUnits(daily)} tUSD8</div>
        <div>Needs approval above</div><div>${fromUnits(apprAbove)} tUSD8</div>
        <div>Expires</div><div>${Number(exp) ? new Date(Number(exp) * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '—'}</div>`;
      const used = daily > 0n ? Number(((daily - left) * 1000n) / daily) / 10 : 0;
      $('meterFill').style.width = `${used}%`;
      $('meterText').textContent = `Today: ${fromUnits(daily - left)} of ${fromUnits(daily)} tUSD8 used, ${fromUnits(left)} left`;
      const isAgent = account && account.toLowerCase() === agent.toLowerCase();
      $('payAsAgent').disabled = !isAgent;
      $('agentHint').textContent = isAgent ? 'Connected as the agent.' : 'Preview works for anyone. Paying needs the agent wallet (or run agent/cli.mjs).';
    }
    await audit();
  } catch (e) {
    $('vaultKv').innerHTML = `<div>Error</div><div>${esc(plain(e))}</div>`;
  }
}

async function audit() {
  const latest = await pub.getBlockNumber({ cacheTime: 0 });
  const start = BigInt(DEP.vault?.toLowerCase() === VAULT.toLowerCase() && DEP.startBlock ? DEP.startBlock : latest - 20n * LOG_RANGE);
  const ranges = [];
  for (let b = start; b <= latest && ranges.length < 40; b += LOG_RANGE) ranges.push([b, b + LOG_RANGE - 1n > latest ? latest : b + LOG_RANGE - 1n]);
  if (ranges.length === 40 && ranges[39][1] < latest) {
    for (let b = latest - 5n * LOG_RANGE; b <= latest; b += LOG_RANGE) ranges.push([b, b + LOG_RANGE - 1n > latest ? latest : b + LOG_RANGE - 1n]);
  }
  const logs = [];
  for (let i = 0; i < ranges.length; i += 6) {
    const part = await Promise.all(ranges.slice(i, i + 6).map(([f, t]) => pub.getLogs({ address: VAULT, fromBlock: f, toBlock: t }).catch(() => [])));
    part.forEach((p) => logs.push(...p));
  }
  const ev = parseEventLogs({ abi: VAULT_ABI, logs }).sort((a, b) => Number(b.blockNumber - a.blockNumber) || b.logIndex - a.logIndex);
  const name = (a) => state.payees?.find((p) => p.address.toLowerCase() === a?.toLowerCase())?.label || short(a);
  const pend = new Map();
  const rows = ev.map((e) => {
    const a = e.args;
    let d = '';
    switch (e.eventName) {
      case 'PayoutPaid': d = `<span class="pill ok">paid</span> ${fromUnits(a.amount)} tUSD8 → ${esc(name(a.to))}`; break;
      case 'PayoutQueued': d = `<span class="pill wait">waiting</span> ${fromUnits(a.amount)} tUSD8 → ${esc(name(a.to))}`; pend.set(a.payoutId, a); break;
      case 'PayoutApproved': d = 'owner approved'; break;
      case 'PayoutRejected': d = 'owner rejected'; break;
      case 'DuplicateIgnored': d = '<span class="pill dup">retry ignored</span> nothing moved'; break;
      case 'SessionGranted': d = `agent #${a.agentId}: ${fromUnits(a.perTxCap)}/payout, ${fromUnits(a.dailyCap)}/day, approval above ${fromUnits(a.approvalAbove)}`; break;
      case 'SessionRevoked': d = '<span class="pill no">agent revoked</span>'; break;
      case 'PayeeSet': d = `${esc(a.label)} ${a.allowed ? 'allowed' : 'removed'}${a.cap ? `, cap ${fromUnits(a.cap)}` : ''}`; break;
      case 'Paused': d = a.paused ? 'vault paused' : 'vault unpaused'; break;
      case 'Withdrawn': d = `${fromUnits(a.amount)} tUSD8 withdrawn`; break;
      default: d = '';
    }
    const id = a.payoutId ? ` <span class="muted mono small">${short(a.payoutId)}</span>` : '';
    return `<tr><td>${e.blockNumber}</td><td>${e.eventName}</td><td>${d}${id}</td><td>${txl(e.transactionHash)}</td></tr>`;
  });
  $('auditTbl').querySelector('tbody').innerHTML = rows.join('') || '<tr><td colspan=4 class="muted">No events in the scanned range</td></tr>';
  $('auditNote').textContent = `${ev.length} events read straight from the chain (eth_getLogs, 1,000-block pages).`;
  // pending list
  const items = [];
  for (const [id, a] of pend) {
    const p = await read('payouts', [id]);
    if (STATUS[Number(p[0])] === 'Pending') items.push({ id, a });
  }
  $('pending').innerHTML = items.length
    ? items.map(({ id, a }) => `<div class="row"><span class="pill wait">waiting</span> ${fromUnits(a.amount)} tUSD8 → <b>${esc(name(a.to))}</b> <span class="mono small muted">${short(id)}</span>
        <span class="owner-only"><button data-approve="${id}">Approve</button><button class="ghost" data-reject="${id}">Reject</button></span></div>`).join('')
    : '<span class="muted">None.</span>';
  document.querySelectorAll('[data-approve]').forEach((b) => (b.onclick = () => send('Approve', { address: VAULT, abi: VAULT_ABI, functionName: 'approve', args: [b.dataset.approve] })));
  document.querySelectorAll('[data-reject]').forEach((b) => (b.onclick = () => send('Reject', { address: VAULT, abi: VAULT_ABI, functionName: 'reject', args: [b.dataset.reject] })));
}

// ------------------------------------------------------------------ agent
let lastPlan;
$('preview').onclick = async () => {
  if (!VAULT) return toast('Open a vault first.', true);
  try {
    const { period, lines } = parseInstruction($('instr').value, state.payees || []);
    if (!lines.length) return toast('I could not find "Name amount" in that sentence. Try: Pay Maria 0.10 for translation.', true);
    const agent = account && account.toLowerCase() === state.agent?.toLowerCase() ? account : state.agent;
    for (const l of lines) {
      if (l.error) continue;
      l.id = payoutId(VAULT, period, l.payee, l.memo);
      l.code = Number(await read('check', [agent, l.id, l.payee, l.amount]));
    }
    lastPlan = { period, lines };
    $('planTbl').hidden = false;
    $('planTbl').querySelector('tbody').innerHTML = lines.map((l) => {
      const v = l.error ? { text: l.error } : CODES[l.code];
      const cls = l.error ? 'no' : l.code === 0 ? 'ok' : l.code === 1 ? 'wait' : l.code === 2 ? 'dup' : 'no';
      return `<tr><td>${esc(l.name)}</td><td>${fromUnits(l.amount)}</td><td>${esc(l.memo || '—')}</td><td class="mono small">${l.id ? short(l.id) : '—'}</td><td><span class="pill ${cls}">${esc(v.text)}</span></td></tr>`;
    }).join('');
    $('planTbl').insertAdjacentHTML('beforeend', '');
    toast(`Period ${period}: ${lines.length} line(s) checked against the vault.`);
  } catch (e) { toast(plain(e), true); }
};
$('payAsAgent').onclick = async () => {
  if (!lastPlan) await $('preview').onclick();
  for (const l of lastPlan.lines) {
    if (l.error || !(l.code === 0 || l.code === 1)) continue;
    const cur = Number((await read('payouts', [l.id]))[0]);
    if (cur !== 0) continue; // already on-chain: never send twice
    await send(`Pay ${l.name} ${fromUnits(l.amount)}`, { address: VAULT, abi: VAULT_ABI, functionName: 'pay', args: [l.id, l.payee, l.amount, memo32(l.memo)] });
  }
  await $('preview').onclick();
};
$('revoke').onclick = () => send('Revoke agent', { address: VAULT, abi: VAULT_ABI, functionName: 'revokeSession', args: [state.agent] });
$('pause').onclick = () => send(state.paused ? 'Unpause' : 'Pause', { address: VAULT, abi: VAULT_ABI, functionName: 'setPaused', args: [!state.paused] });
$('loadVault').onclick = () => { const v = $('vaultInput').value.trim(); if (/^0x[0-9a-fA-F]{40}$/.test(v)) { VAULT = v; refresh(); } else toast('That is not a 0x address.', true); };

async function myVaults() {
  if (!account || !DEP.factory) return;
  const n = await read('vaultCount', [account], DEP.factory, FACTORY_ABI);
  const vs = [];
  for (let i = 0n; i < n; i++) vs.push(await read('vaultsOf', [account, i], DEP.factory, FACTORY_ABI));
  $('myVaults').innerHTML = vs.length ? 'Your vaults: ' + vs.map((v) => `<button class="ghost" data-v="${v}">${short(v)}</button>`).join('') : '';
  document.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => { VAULT = b.dataset.v; refresh(); }));
}

// ------------------------------------------------------------------ wizard
document.querySelectorAll('[data-step]').forEach((b) => (b.onclick = async () => {
  try {
    const s = b.dataset.step;
    if (!DEP.factory && s !== 'fund') return toast('Factory not deployed yet on this network.', true);
    if (s === 'create') {
      const rc = await send('Create vault', { address: DEP.factory, abi: FACTORY_ABI, functionName: 'createVault' });
      if (rc) { VAULT = parseEventLogs({ abi: FACTORY_ABI, logs: rc.logs, eventName: 'VaultCreated' })[0].args.vault; await refresh(); await myVaults(); }
    } else if (s === 'register') {
      const rc = await send('Register agent', { address: DEP.registry, abi: REG_ABI, functionName: 'register', args: [$('wUri').value] });
      if (rc) { const id = parseEventLogs({ abi: REG_ABI, logs: rc.logs, eventName: 'Registered' })[0].args.agentId; $('wAgentId').textContent = `agent id #${id} (owned by ${short(account)})`; $('wId').value = id; $('wAgent').value = account; }
    } else if (s === 'payee') {
      await send('Add payee', { address: VAULT, abi: VAULT_ABI, functionName: 'setPayee', args: [$('wPayee').value.trim(), true, $('wCap').value ? toUnits($('wCap').value) : 0n, $('wLabel').value.trim()] });
    } else if (s === 'grant') {
      const exp = BigInt(Math.floor(Date.now() / 1000) + Number($('wDays').value) * 86400);
      await send('Grant session', { address: VAULT, abi: VAULT_ABI, functionName: 'grantSession', args: [$('wAgent').value.trim(), BigInt($('wId').value), toUnits($('wTx').value), toUnits($('wDay').value), toUnits($('wAppr').value), exp] });
    } else if (s === 'fund') {
      await send('Deposit tUSD8', { address: TUSD8, abi: ERC20_ABI, functionName: 'transfer', args: [VAULT, toUnits($('wFund').value)] });
    }
  } catch (e) { toast(plain(e), true); }
}));

refresh();
