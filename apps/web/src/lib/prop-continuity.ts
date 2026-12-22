import { shotEndsInScene } from './shot-space';
import { z } from 'zod';
import type { ShotCard } from '@/types';
import type { PropContinuity, PropRegistry, PropState } from '@/types/prop-continuity';
import { requiresPropAsset, resolvePropIdentity } from './prop-registry';

const stateSchema = z.object({
  propId: z.string().min(1), holder: z.string().trim().min(1),
  hand: z.enum(['left', 'right', 'both', 'none']), position: z.string().trim().min(1).max(600),
  placement: z.enum(['hand', 'worn', 'surface', 'container']),
  activity: z.enum(['on', 'off', 'blocked', 'na']), enclosure: z.enum(['open', 'closed', 'na']),
  integrity: z.enum(['intact', 'torn', 'broken']),
  detail: z.string().trim().max(600),
});
const schema = z.object({ openingEvidence: z.array(z.object({
  propId: z.string().min(1), sourceQuote: z.string().trim().min(6).max(1000),
})).max(100).optional(), before: z.array(z.union([stateSchema, z.object({ propId: z.string().min(1), inherit: z.literal(true) }).strict()])).max(100), changes: z.array(z.object({
  propId: z.string().min(1), sourceQuote: z.string().trim().min(6).max(1000), after: stateSchema,
})).max(100) });

function equalState(a: PropState, b: PropState, includePosition = true): boolean {
  return a.propId === b.propId && a.holder === b.holder && a.hand === b.hand && a.placement === b.placement
    && a.activity === b.activity && a.enclosure === b.enclosure && a.integrity === b.integrity
    && (!includePosition || (a.position === b.position && a.detail === b.detail));
}

function equalStates(a: PropState[], b: PropState[]): boolean {
  return a.length === b.length && a.every((state, index) => equalState(state, b[index]));
}

function registryKey(registry: PropRegistry): string {
  return JSON.stringify(registry.props.map((prop) => [prop.id, prop.name, prop.aliases, prop.appearance, prop.appearanceFacts, prop.evidence]));
}

function equalWorldProps(a: ShotCard['world']['props'], b: ShotCard['world']['props']): boolean {
  return a.length === b.length && a.every((prop, index) => {
    const other = b[index];
    return prop.propId === other.propId && prop.name === other.name && prop.holder === other.holder
      && prop.position === other.position && prop.state === other.state && prop.intact === other.intact;
  });
}

/** 状态变更需要本镜动作证据；这层检查数据一致性，不能证明引文的语义推断正确。 */
export function applyPropContinuity(card: ShotCard, value: unknown, registry: PropRegistry, previous?: ShotCard): PropContinuity {
  const input = schema.parse(value);
  const parsed = { ...input, before: input.before.map((state): PropState => {
    if (!('inherit' in state)) return state;
    const identity = resolvePropIdentity(registry, state.propId);
    const prior = previous?.propContinuity?.after.find(item => item.propId === identity.id);
    if (!prior || !shotEndsInScene(previous, card)) throw new Error(`道具「${identity.name}」没有同场前镜状态可继承`);
    return { ...prior };
  }) };
  for (const state of parsed.before) state.propId = resolvePropIdentity(registry, state.propId).id;
  for (const change of parsed.changes) {
    change.propId = resolvePropIdentity(registry, change.propId).id;
    change.after.propId = resolvePropIdentity(registry, change.after.propId).id;
  }
  if (previous?.propContinuity && (previous.propContinuity.registry.sourceHash !== registry.sourceHash
    || registryKey(previous.propContinuity.registry) !== registryKey(registry))) {
    throw new Error('道具身份表源版本不一致，前镜状态不能继承');
  }
  const actors = new Set(card.world.characters.map((c) => c.name));
  const checkState = (state: PropState) => {
    const identity = resolvePropIdentity(registry, state.propId);
    if (identity.id !== state.propId) throw new Error('状态必须使用固定道具ID');
    if ((state.holder === '无人' && state.hand !== 'none') || (state.holder !== '无人' && !actors.has(state.holder))
      || (state.placement === 'hand' && (state.hand === 'none' || state.holder === '无人'))
      || (state.placement !== 'hand' && state.hand !== 'none')
      || (['surface', 'container'].includes(state.placement) && state.holder !== '无人')) {
      throw new Error(`道具「${identity.name}」持有人/手部状态不一致`);
    }
  };
  const known = new Map(previous?.propContinuity?.after.map((state) => [state.propId, state]) ?? []);
  // Only remove separators introduced by clause splitting, preserving source punctuation.
  const actions = card.event.steps.join('');
  const lineSeparatedActions = card.event.steps.join('\n');
  const actionQuote = (quote: string) => lineSeparatedActions.includes(quote) ? quote.replaceAll('\n', '') : quote;
  const opening = new Set<string>();
  for (const evidence of parsed.openingEvidence ?? []) {
    evidence.propId = resolvePropIdentity(registry, evidence.propId).id;
    const state = parsed.before.find(item => item.propId === evidence.propId);
    const identity = resolvePropIdentity(registry, evidence.propId);
    const quote = actionQuote(evidence.sourceQuote);
    const offset = actions.indexOf(quote);
    const firstChange = parsed.changes.length ? actions.indexOf(actionQuote(parsed.changes[0].sourceQuote)) : actions.length;
    if (!previous || shotEndsInScene(previous, card) || !known.has(evidence.propId) || !state
      || opening.has(evidence.propId) || offset < 0 || offset + quote.length > firstChange
      || ![identity.name, ...identity.aliases].some(name => evidence.sourceQuote.includes(name))
      || (state.holder !== '无人' && !evidence.sourceQuote.includes(state.holder))) {
      throw new Error('换场开拍证据须唯一引用本镜变化前的具名道具及持有人原文，不可用于同场继承');
    }
    const prior = known.get(evidence.propId)!;
    if (prior.integrity !== 'intact' && state.integrity === 'intact') {
      throw new Error('换场开拍证据不能将破损道具恢复完整');
    }
    opening.add(evidence.propId);
  }
  const seen = new Set<string>();
  for (const state of parsed.before) {
    checkState(state);
    if (seen.has(state.propId)) throw new Error('同一镜头道具身份重复');
    seen.add(state.propId);
    const prior = known.get(state.propId);
    // 换场允许重建空间位置，持有/手部/开关/完整度不能凭空改变。
    if (prior && !opening.has(state.propId) && !equalState(prior, state, shotEndsInScene(previous, card))) {
      throw new Error(`道具「${resolvePropIdentity(registry, state.propId).name}」开拍状态与前镜收尾不一致`);
    }
    known.set(state.propId, state);
  }
  const inheritedStart: string[] = [];
  let lastOffset = -1;
  for (const change of parsed.changes) {
    checkState(change.after);
    const quote = actionQuote(change.sourceQuote);
    const offset = actions.indexOf(quote);
    if (offset < 0) throw new Error(`道具变化证据「${change.sourceQuote}」不属于本镜动作，不能执行未来镜头动作`);
    if (offset < lastOffset) throw new Error(`道具动作证据顺序与本镜原文不一致：${change.propId}的引文「${change.sourceQuote}」起始位置${offset}早于上一变化的${lastOffset}。请按引文在本镜动作中的位置从前到后排列changes；不要按道具身份表或重要性排序，同一引文允许多个变化`);
    lastOffset = offset;
    const prior = known.get(change.propId);
    if (change.after.propId !== change.propId) throw new Error(`变化道具 ${change.propId} 与收尾ID ${change.after.propId} 不匹配`);
    // 已知道具的缺省起点只能来自账本，绝不从本次变化后的状态倒推。
    if (!seen.has(change.propId) && prior) {
      checkState(prior);
      seen.add(change.propId);
      parsed.before.push(prior);
      inheritedStart.push(change.propId);
    }
    if (!prior) throw new Error(`变化道具 ${change.propId} 缺少本镜开拍状态，也无前镜账本可继承`);
    if (prior.integrity !== 'intact' && change.after.integrity === 'intact'
      && !/修复|修好|补好|粘好|缝好|修补/.test(change.sourceQuote)) {
      throw new Error('道具破损状态不能无修复动作复原');
    }
    known.set(change.propId, change.after);
  }
  return { registry, carried: previous?.propContinuity?.after ?? [], priorSceneId: previous?.sceneId, priorEndScene: previous?.refs.endScene, inheritedStart,
    openingEvidence: parsed.openingEvidence,
    before: parsed.before, changes: parsed.changes, after: [...known.values()] };
}

const handLabel = { left: '左手', right: '右手', both: '双手', none: '非手持' };
const activityLabel = { on: '开启/运行', off: '关闭/停用', blocked: '卡住/中断', na: '' };
const enclosureLabel = { open: '敞开', closed: '闭合', na: '' };
const integrityLabel = { intact: '本体完整', torn: '已撕开', broken: '已损坏' };

export function materializePropStates(states: PropState[], registry: PropRegistry): ShotCard['world']['props'] {
  return states.map((state) => ({
    propId: state.propId, name: resolvePropIdentity(registry, state.propId).name, holder: state.holder,
    position: `${state.position}（${handLabel[state.hand]}）`,
    state: [activityLabel[state.activity], enclosureLabel[state.enclosure], state.detail].filter(Boolean).join('；') || '按本镜动作执行',
    intact: integrityLabel[state.integrity],
  }));
}

export function describePropExit(continuity: PropContinuity): string {
  const current = new Set(continuity.before.map((state) => state.propId));
  return materializePropStates(continuity.after.filter((state) => current.has(state.propId)), continuity.registry)
    .map((prop) => `${prop.name}：${prop.holder}，${prop.position}，${prop.state}，${prop.intact}`).join('；');
}

/** 手工修改开拍快照/动作后，旧账本不可继续充当已复核状态。 */
export function assertPropContinuity(cards: ShotCard[]): void {
  let previous: ShotCard | undefined;
  for (const card of cards) {
    const data = card.propContinuity;
    if (data) {
      const prior = previous ?? (data.carried.length ? { ...card, sceneId: data.priorSceneId ?? card.sceneId,
        refs: { ...card.refs, endScene: data.priorEndScene },
        propContinuity: { ...data, after: data.carried } } : undefined);
      if (previous?.propContinuity && !equalStates(previous.propContinuity.after, data.carried)) {
        throw new Error(`镜头 ${card.index} 承接账本与前镜不一致`);
      }
      const checked = applyPropContinuity(card, data, data.registry, prior);
      if (!equalStates(checked.after, data.after)) throw new Error(`镜头 ${card.index} 道具收尾账本已失效，请重新设计`);
      if (!equalWorldProps(materializePropStates(data.before, data.registry), card.world.props)) {
        throw new Error(`镜头 ${card.index} 开拍道具已被修改，请重新核对状态账本`);
      }
      const names = materializePropStates(data.before, data.registry).filter(prop => requiresPropAsset(data.registry, prop.name)).map((prop) => prop.name);
      if (JSON.stringify(names) !== JSON.stringify(card.refs.props)) throw new Error(`镜头 ${card.index} 道具引用与身份表不一致`);
    }
    previous = card;
  }
}
