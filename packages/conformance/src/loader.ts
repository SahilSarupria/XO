/**
 * XO_PROTOCOL §10.2–10.3 — the Loader role: a package is opened only when it verifies; what it gives a model is negotiated with the
 * host (its family and capabilities); its safety rules always apply and fail closed.
 */
import { createCapabilityLayer } from '@xo/capability-layer';
import { fixtureBundle } from './fixture.js';
import { Checks, must, type RoleReport } from './report.js';

export async function checkLoader(): Promise<RoleReport> {
  const checks = new Checks();
  const bundle = fixtureBundle();
  const host = { family: 'generic' as const, capabilities: ['chat', 'tool_use'] as const };
  await checks.run('loader.open-verified', '§10.2 a verified package opens, and its load receipt names its Merkle root', () => {
    const layer = createCapabilityLayer(bundle, { host: { family: host.family, capabilities: [...host.capabilities] } });
    const receipt = layer.emitLoadReceipt();
    must(receipt.merkleRoot === String(bundle.manifest.merkleRoot), `receipt names ${receipt.merkleRoot}`);
    must(receipt.consumed.includes('decision_trees'), 'its decision trees were not consumed');
    return `opened at ${receipt.level}; consumed ${receipt.consumed.join(', ')}`;
  });
  await checks.run(
    'loader.refuse-tampered',
    '§9.2/§10.2 a package whose content does not match its manifest is refused before it is read',
    () => {
      const tampered = {
        ...bundle,
        components: bundle.components.map((c) =>
          c.kind === 'knowledge_graph' ? { ...c, data: new TextEncoder().encode('{"nodes":[],"edges":[]}') } : c,
        ),
      };
      let refused: string | undefined;
      try {
        createCapabilityLayer(tampered, { host: { family: host.family, capabilities: [...host.capabilities] } });
      } catch (e) {
        refused = (e as Error).message;
      }
      must(refused !== undefined, 'a tampered package was opened');
      return `refused: ${refused.slice(0, 160)}`;
    },
  );
  await checks.run('loader.negotiate', '§10.3 a host without a capability is not given what needs it', () => {
    const layer = createCapabilityLayer(bundle, { host: { family: 'generic', capabilities: ['chat'] } });
    must(layer.toolDefinitions().length === 0, 'a host without tool use was handed tools');
    const withTools = createCapabilityLayer(bundle, { host: { family: 'generic', capabilities: ['chat', 'tool_use'] } });
    must(withTools.toolDefinitions().length > 0, 'a host with tool use was given no decision tools');
    return `without tool use: no tools; with it: ${withTools.toolDefinitions().length}`;
  });
  await checks.run('loader.safety-fails-closed', '§10.2 safety rules always apply: a blocking rule holds its input back', () => {
    const layer = createCapabilityLayer(bundle, { host: { family: host.family, capabilities: [...host.capabilities] } });
    const blocked = layer.safetyGate({ input: 'this is a forbidden request' });
    must(!blocked.allowed, 'a blocking rule let its input through');
    must(layer.safetyGate({ input: 'an ordinary request' }).allowed, 'an ordinary input was held back');
    return `held back: ${blocked.violations.map((v) => v.ruleId).join(', ')}`;
  });
  return checks.report('loader', '@xo/capability-layer');
}
