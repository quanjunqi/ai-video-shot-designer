import { expect, it } from 'vitest';
import { splitFixture } from './__fixtures__/execution-split';
import { planningSources } from './shot-planning';
import { applyPropRegistry } from './prop-registry';
import { applyPropContinuity, materializePropStates } from './prop-continuity';
import { compileExecutionParts, parseExecutionSplit } from './execution-split';

it('中态从原账本按动作归属推进，不提前执行下一段放下手机', () => {
  const source = '第一集\n1-1 实验室 日 内\n人物：林小满、焦叔\n△林小满右手拿着黑色手机。\n焦叔：先核对颜色。\n△林小满把黑色手机放在桌上。\n林小满：标签呢？';
  const { card, parts } = splitFixture(), facts = planningSources(source);
  card.planning!.sourceIds = facts.map(f => f.id);
  card.event.steps = facts.filter(f => f.kind === 'action').map(f => f.text);
  const registry = applyPropRegistry(source, 'hash', JSON.stringify({ props: [{ name: '黑色手机', aliases: ['手机'], appearanceFacts: ['黑色'], evidence: [card.event.steps[0]], assetRole: 'prop', usageRoles: ['prop'] }] }));
  const state = { propId: registry.props[0].id, holder: '林小满', hand: 'right' as const, placement: 'hand' as const, position: '右手', activity: 'off' as const, enclosure: 'na' as const, integrity: 'intact' as const, detail: '' };
  const change = { propId: state.propId, sourceQuote: card.event.steps[1], after: { ...state, holder: '无人', hand: 'none' as const, placement: 'surface' as const, position: '桌上' } };
  card.propContinuity = applyPropContinuity(card, { before: [state], changes: [change] }, registry);
  card.world.props = materializePropStates(card.propContinuity.before, registry); card.refs.props = ['黑色手机'];
  parts[0].sourceIds = facts.slice(0, 2).map(f => f.id); parts[1].sourceIds = facts.slice(2).map(f => f.id);
  const plan = parseExecutionSplit(JSON.stringify({ parts }), card, source, 15, 'p');
  const compiled = compileExecutionParts(card, plan);
  expect(compiled[0].propContinuity!.after[0].placement).toBe('hand');
  expect(compiled[1].propContinuity!.before[0].placement).toBe('hand');
  expect(compiled[1].propContinuity!.after[0].placement).toBe('surface');
  expect(compiled[0].propContinuity!.changes).toHaveLength(0);
  expect(compiled[1].propContinuity!.changes).toHaveLength(1);
});
