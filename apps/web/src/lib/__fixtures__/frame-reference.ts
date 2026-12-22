import { bindFrameIntents } from '../frame-intent-reference';
import { strategyCameraWireFixture } from './strategy-camera';
import { parseShootingStrategy } from '../shooting-strategy';
import { parseBlockingProposal, frameProposalSchema } from '../shot-spatial-proposal';
import type { ShootingStrategy } from '@/types/shot-planning';

/** Formal model response fixture. Stored legacy proposals stay unchanged. */
export async function frameReferenceFixture(source: string, strategy: ShootingStrategy, blocking: unknown, framingInput: unknown) {
  const framing = frameProposalSchema.parse(framingInput);
  const compiled = parseShootingStrategy(JSON.stringify(strategyCameraWireFixture(strategy, framing.groups)), source, true, true, strategy.spatialLayout?.siteSelection ?? 'semantic-v3', true);
  const marks = parseBlockingProposal(JSON.stringify(blocking), source, compiled);
  const binding = await bindFrameIntents(compiled, marks);
  return JSON.stringify({ version: 'camera-intent-ref-v1', groups: framing.groups.map(({ cameraSiteIds: _sites, openingView: _opening, endingView: _ending, ...g }, i) =>
    ({ ...g, intentKey: binding.groups[i].intentKey })) });
}
