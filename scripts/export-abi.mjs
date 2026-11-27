// Copies ABIs (and bytecode for deploy) from forge artifacts into docs/abi so the
// web app and the agent share one source of truth.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
mkdirSync('docs/abi', { recursive: true });
mkdirSync('deployments/bytecode', { recursive: true });
for (const [file, name] of [
  ['OncePayVault.sol', 'OncePayVault'],
  ['OncePayFactory.sol', 'OncePayFactory'],
  ['AgentIdentityRegistry.sol', 'AgentIdentityRegistry'],
]) {
  const art = JSON.parse(readFileSync(`out/${file}/${name}.json`, 'utf8'));
  writeFileSync(`docs/abi/${name}.json`, JSON.stringify(art.abi, null, 1));
  writeFileSync(`deployments/bytecode/${name}.hex`, art.bytecode.object);
}
console.log('abi exported');
