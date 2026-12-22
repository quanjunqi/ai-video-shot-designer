import { z } from 'zod';
import type { ShotPlan, ShootingStrategy } from '@/types/shot-planning';
import { samePhysicalSet } from './shot-spatial-continuity';

interface ActionPlan {
  shots: { sourceIds: string[]; observationRefs?: string[]; openingSceneId: string; endSceneId: string; screenAction?: string;
    sourceLocations?: { sourceId: string; sceneId: string }[];
    timingReason?: string; camera?: { movement: string; composition: string; cameraZone: string; movePurpose?: string };
    timingPlan?: { beats: { sourceIds: string[]; reason: string }[] };
    spatialRoute?: { note?: string; actors?: { name: string; note: string }[] } }[];
  spatialProposal?: { framing: { groups: { note: string }[] } };
  strategy?: ShootingStrategy;
}
export interface ActionClaim { id: string; shotIndex: number; field: string; text: string; actor?: string; allowedSourceIds: string[] }
const text = z.string().trim().min(1).max(1800);
export const actionCheckSchema = z.object({ claimId: text, verdict: z.enum(['supported', 'inherited', 'staging', 'unsupported']), sourceIds: z.array(text), reason: text });
export type ActionCheck = z.infer<typeof actionCheckSchema>;
interface Source { id: string; text: string; raw: string; kind: string; sceneId: string; characters: string[] }

/** Enumerate candidate statements, rather than letting the reviewer choose what
 * to inspect. Sentences retain their whole clause context; IDs bind field/order. */
export function shotActionClaims(plan: ActionPlan): ActionClaim[] {
  const result: ActionClaim[] = [];
  const add = (shotIndex: number, field: string, value: string | undefined, allowedSourceIds: string[], actor?: string) => {
    const sentences: string[] = value ? Array.from(value.matchAll(/[^。！？!?；;\n]+[。！？!?；;]?/g), match => match[0]) : [];
    sentences.forEach((sentence, i) => {
      if (sentence.trim()) result.push({ id: `${field}:${i + 1}`, shotIndex, field, text: sentence.trim(), actor, allowedSourceIds });
    });
  };
  plan.shots.forEach((shot, i) => {
    const allowed = [...new Set([...shot.sourceIds, ...(shot.observationRefs ?? [])])];
    add(i + 1, `shots.${i}.screenAction`, shot.screenAction, allowed);
    add(i + 1, `shots.${i}.timingReason`, shot.timingReason, allowed);
    shot.timingPlan?.beats.forEach((beat, j) => add(i + 1, `shots.${i}.timingPlan.beats.${j}.reason`, beat.reason, beat.sourceIds.length ? beat.sourceIds : shot.observationRefs ?? []));
    if (shot.camera) for (const field of ['movement', 'composition', 'cameraZone', 'movePurpose'] as const) add(i + 1, `shots.${i}.camera.${field}`, shot.camera[field], allowed);
    add(i + 1, `shots.${i}.spatialRoute.note`, shot.spatialRoute?.note, allowed);
    const frameNote = plan.spatialProposal?.framing.groups[i]?.note;
    // The compiled route normally holds the exact frame note. Review it once;
    // a different source note remains an independent statement to inspect.
    if (frameNote !== shot.spatialRoute?.note) add(i + 1, `spatialProposal.framing.groups.${i}.note`, frameNote, allowed);
    shot.spatialRoute?.actors?.forEach((actor, j) => add(i + 1, `shots.${i}.actors.${j}.note`, actor.note, allowed, actor.name));
    const group = plan.strategy?.coveragePlan?.[i];
    if (group) {
      const refs = [...new Set([...group.sourceIds, ...(group.observationRefs ?? [])])];
      for (const field of ['cameraStart', 'cameraEnd', 'route', 'occlusion'] as const) add(i + 1, `coveragePlan.${i}.${field}`, group[field], refs);
    }
  });
  plan.strategy?.scenes.forEach((scene, i) => {
    // A physical endpoint can reach the next set before any of that scene's
    // source events are performed. Bind rhythm duties to source ownership,
    // never to that endpoint. Legacy simplified plans use opening space only.
    const owners = plan.shots.map((shot, index) => ({ shot, index, ids: shot.sourceLocations === undefined
      ? shot.openingSceneId === scene.sceneId ? shot.sourceIds : []
      : shot.sourceLocations.filter(location => location.sceneId === scene.sceneId && shot.sourceIds.includes(location.sourceId)).map(location => location.sourceId) }))
      .filter(owner => owner.ids.length > 0);
    if (owners.length) add(owners[0].index + 1, `scenes.${i}.performanceRhythm`, scene.performanceRhythm,
      [...new Set(owners.flatMap(owner => [...owner.ids, ...(owner.shot.observationRefs ?? [])]))]);
  });
  return result;
}

// Only explicit changes, not static orientation. This does not parse arbitrary
// Chinese actions. A look never provides evidence for turning the whole body.
const changePattern = /回看|回望|转身|转过身|身体[^，。；]{0,10}(?:转向|转动|转)|转头|回头|点头|摇头|走向|走到|走回|停下|停顿|等待/;
function activeChanges(value: string) {
  return value.split(/[，。；！？!?]/).filter(clause => !/(?:不|未|没有|无需|禁止|避免|不能|不可)[^，。；]{0,12}(?:回看|回望|转|点头|摇头|走|停|等待)/.test(clause)).filter(clause => changePattern.test(clause));
}

function explicitActorChanges(claim: ActionClaim, names: string[]) {
  return activeChanges(claim.text).filter(clause => claim.actor || names.some(name => clause.trim().startsWith(name)) || /^(?:身体|他|她|两人|二人|双方)/.test(clause.trim()));
}

function changeFamily(clause: string): RegExp {
  if (/身体|转身|转过身/.test(clause)) return /身体[^，。；]{0,10}(?:转向|转动|转)|转身|转过身/;
  if (/回看|回望/.test(clause)) return /回看|回望|看向|望向|注视/;
  if (/转头|回头/.test(clause)) return /转头|回头/;
  if (/点头/.test(clause)) return /点头/;
  if (/摇头/.test(clause)) return /摇头/;
  if (/走/.test(clause)) return /走|迈步|行走/;
  return /停下|停顿|等待/;
}

function claimEvidenceScope(plan: ShotPlan, sources: Source[], claim: ActionClaim) {
  const shot = plan.shots[claim.shotIndex - 1], prior: string[] = [];
  const sameSpace = (sceneId: string | undefined) => sceneId === shot.openingSceneId || Boolean(plan.strategy?.spatialLayout && samePhysicalSet(plan.strategy.spatialLayout, sceneId, shot.openingSceneId));
  for (let i = claim.shotIndex - 2; i >= 0; i--) {
    if (!sameSpace(plan.shots[i].endSceneId)) break;
    prior.push(...plan.shots[i].sourceIds.filter(id => sameSpace(plan.shots[i].sourceLocations?.find(location => location.sourceId === id)?.sceneId
      ?? sources.find(s => s.id === id)?.sceneId)));
    if (!sameSpace(plan.shots[i].openingSceneId)) break;
  }
  return { localSourceIds: claim.allowedSourceIds, priorSourceIds: [...new Set(prior)] };
}

/** Share the validator's exact evidence scope without repeating the same ID
 * list for every sentence. Groups carry no verdict or semantic endorsement. */
export function shotActionReviewEvidence(plan: ShotPlan, sources: Source[]) {
  const groups: { id: string; localSourceIds: string[]; priorSourceIds: string[] }[] = [];
  const keys = new Map<string, string>();
  const names = [...new Set(sources.flatMap(s => s.characters))].sort((a, b) => b.length - a.length);
  const claims = shotActionClaims(plan).map(claim => {
    const scope = claimEvidenceScope(plan, sources, claim), key = JSON.stringify(scope);
    let evidenceGroupId = keys.get(key);
    if (!evidenceGroupId) { evidenceGroupId = `E${groups.length + 1}`; keys.set(key, evidenceGroupId); groups.push({ id: evidenceGroupId, ...scope }); }
    return { id: claim.id, shotIndex: claim.shotIndex, text: claim.text, ...(claim.actor ? { actor: claim.actor } : {}), evidenceGroupId,
      explicitActorChanges: explicitActorChanges(claim, names) };
  });
  return { claims, groups };
}

/** Shared reference checks also apply to a single returned review batch. */
export function assertActionCheckReferences(plan: ShotPlan, sources: Source[], checks: ActionCheck[]) {
  const claims = shotActionClaims(plan);
  if (new Set(checks.map(c => c.claimId)).size !== checks.length) throw new Error('动作逐项复核包含重复声明');
  for (const check of checks) {
    const claim = claims.find(c => c.id === check.claimId);
    if (!claim) throw new Error('动作逐项复核包含未知声明');
    const evidence = check.sourceIds.map(id => sources.find(s => s.id === id));
    const inherited = check.verdict === 'inherited';
    const scope = claimEvidenceScope(plan, sources, claim), prior = scope.priorSourceIds;
    // A camera design may cite an earlier established position for context; it
    // does not thereby become evidence for a newly performed actor movement.
    const allowed = inherited ? prior : [...claim.allowedSourceIds, ...prior];
    if (new Set(check.sourceIds).size !== check.sourceIds.length || evidence.some(s => !s)
      || check.sourceIds.some(id => !allowed.includes(id))) throw new Error(`动作复核证据ID不属于声明可用原文：${claim.id}；实际${JSON.stringify(check.sourceIds)}；${inherited ? 'inherited仅可选前镜' : '本镜与同空间前镜可选'}${JSON.stringify(allowed)}。只改本条错误引用，不增加动作或把别组ID搬入本组`);
    if (['supported', 'inherited'].includes(check.verdict) && !evidence.length) throw new Error(`动作复核缺少原文依据：${claim.id}`);
  }
}

/** Structural evidence guarantees plus a narrow, explicit actor-change guard.
 * Valid source IDs alone are never advertised as semantic proof. */
export function validateActionChecks(plan: ShotPlan, sources: Source[], checks: ActionCheck[]) {
  const claims = shotActionClaims(plan);
  if (checks.length !== claims.length || new Set(checks.map(c => c.claimId)).size !== claims.length
    || claims.some(c => !checks.some(check => check.claimId === c.id))) throw new Error('动作逐项复核缺失、重复或包含未知声明；须覆盖程序清单全部ID');
  assertActionCheckReferences(plan, sources, checks);
  const issues: { shotIndex: number; category: 'facts'; description: string; sourceQuote: string }[] = [];
  for (const claim of claims) {
    const check = checks.find(c => c.claimId === claim.id)!;
    const evidence = check.sourceIds.map(id => sources.find(s => s.id === id));
    const shot = plan.shots[claim.shotIndex - 1];
    const names = [...new Set(sources.flatMap(s => s.characters))].sort((a, b) => b.length - a.length);
    const changes = explicitActorChanges(claim, names);
    let problem = check.verdict === 'unsupported' ? check.reason : '';
    if (changes.length && ['staging', 'inherited'].includes(check.verdict)) problem = '明确人物动作变化不能作为纯摄影设计或持续状态免除原文依据';
    // Named actor is fixed by actor note, or by an unambiguous clause opening.
    // Only require same actor for an explicit change; no cross-line pronoun guess.
    if (changes.length && check.verdict === 'supported') {
      for (const clause of changes) {
        const prefix = claim.text.slice(0, claim.text.indexOf(clause) + clause.length);
        const actor = claim.actor ?? names.find(name => clause.trim().startsWith(name))
          ?? prefix.split(/[，。；]/).flatMap(part => names.filter(name => part.trim().startsWith(name)).slice(0, 1)).at(-1);
        if (!actor) continue;
        const sameActor = evidence.some(s => {
          const eventIds = claim.field.startsWith('scenes.') ? claim.allowedSourceIds : shot.sourceIds;
          if (!s || s.kind !== 'action' || !eventIds.includes(s.id)) return false;
          const offset = s.raw.indexOf(s.text);
          if (offset < 0) return false;
          const prefix = s.raw.slice(0, offset + s.text.length).replace(/^\s*△\s*/, '');
          // The first name in the current fragment is the explicit subject;
          // otherwise use the last explicit clause subject in the same raw line.
          const subject = names.find(name => s.text.trim().startsWith(name))
            ?? prefix.split(/[，。；]/).flatMap(part => names.filter(name => part.trim().startsWith(name)).slice(0, 1)).at(-1);
          // A named subject directly turning towards a place is an explicit
          // body-turn family, unlike that subject's gaze or head turning.
          // This supports no inferred angle, speed or additional destination.
          const directTurn = /身体|转身|转过身/.test(clause) && s.text.trim().startsWith(`${actor}转向`);
          return subject === actor && (changeFamily(clause).test(s.text) || directTurn) && !/(?:不|未|没有)[^，。；]{0,12}(?:看|望|转|点头|摇头|走|停|等待)/.test(s.text);
        });
        if (!sameActor) problem = `声明中的${actor}动作变化没有同主体动作证据；他人看向该人物不能证明其回看或转身`;
      }
    }
    if (problem) issues.push({ shotIndex: claim.shotIndex, category: 'facts', description: `${claim.field}「${claim.text}」：${problem}`, sourceQuote: evidence[0]?.text ?? sources.find(s => shot.sourceIds.includes(s.id) || shot.observationRefs?.includes(s.id))?.text ?? sources[0].text });
  }
  return issues;
}
