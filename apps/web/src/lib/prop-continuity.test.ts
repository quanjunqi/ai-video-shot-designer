import { describe, expect, it } from 'vitest';
import { videoCard } from './__fixtures__/video';
import { applyPropRegistry, resolvePropIdentity } from './prop-registry';
import { applyPropContinuity, assertPropContinuity, materializePropStates } from './prop-continuity';
import { deriveStoryboardAssets } from '@/features/comic/storyboard-assets';
import { videoEpisode } from './__fixtures__/video';
import type { PropState } from '@/types/prop-continuity';

const source = '林乔右手拿着黑色手机。手机手电关闭。顾棠拿着牛皮纸信封，蓝色封条完整。赵衡提着黄色手电筒。';
const registry = applyPropRegistry(source, 'hash', JSON.stringify({ props: [
  { name: '黑色手机', aliases: ['手机'], appearanceFacts: ['黑色'], evidence: ['林乔右手拿着黑色手机。手机手电关闭。'] },
  { name: '牛皮纸信封', aliases: ['信封'], appearanceFacts: ['蓝色封条'], evidence: ['顾棠拿着牛皮纸信封，蓝色封条完整。'] },
  { name: '黄色手电筒', aliases: [], appearanceFacts: ['黄色'], evidence: ['赵衡提着黄色手电筒。'] },
] }));
const state: PropState = { propId: registry.props[0].id, holder: '林乔', hand: 'right', placement: 'hand', position: '右耳旁', activity: 'off', enclosure: 'na', integrity: 'intact', detail: '' };
function card() {
  const c = videoCard();
  c.world.characters = [{ ...c.world.characters[0], name: '林乔' }];
  c.event.steps = ['林乔把手机从右耳放下，开启手机手电。'];
  return c;
}

describe('道具固定身份与可追溯状态变化', () => {
  it('逐句拆分允许原文复句和原换行引文，仍拒绝改标点、跨范围及倒序', () => {
    const c = card();
    c.event.steps = ['林乔把手机从右耳放下，', '开启手机手电。', '林乔关闭手机手电。'];
    const change = (sourceQuote: string) => ({ propId: state.propId, sourceQuote, after: state });
    for (const quote of [c.event.steps.slice(0, 2).join(''), c.event.steps.slice(0, 2).join('\n')]) {
      expect(() => applyPropContinuity(c, { before: [state], changes: [change(quote)] }, registry)).not.toThrow();
    }
    for (const quote of ['林乔把手机从右耳放下开启手机手电。', '林乔把手机从右耳放下，\n\n开启手机手电。', '林乔把手机从右耳放下，开启手机手电。然后离开。']) {
      expect(() => applyPropContinuity(c, { before: [state], changes: [change(quote)] }, registry)).toThrow('本镜');
    }
    expect(() => applyPropContinuity(c, { before: [state], changes: [
      change(c.event.steps[2]), change(c.event.steps.slice(0, 2).join('')),
    ] }, registry)).toThrow('顺序');
  });
  it('换场具名原文可重新建立持有状态，证据保留并在下游重验', () => {
    const c = card();
    c.refs = { ...c.refs, props: ['黑色手机'] };
    const prior: PropState = { ...state, holder: '无人', hand: 'none', placement: 'surface', position: '桌面' };
    const previous = { ...c, propContinuity: applyPropContinuity(c, { before: [prior], changes: [] }, registry) };
    previous.world = { ...previous.world, props: materializePropStates([prior], registry) };
    const next = { ...c, sceneId: 'new-scene', event: { ...c.event, steps: ['林乔站在门外，', '右手拿着黑色手机。'] } };
    const evidence = { propId: state.propId, sourceQuote: next.event.steps.join('') };
    const input = { before: [state], changes: [], openingEvidence: [evidence] };
    expect(() => applyPropContinuity(next, { before: [state], changes: [] }, registry, previous)).toThrow('前镜');
    const continuity = applyPropContinuity(next, input, registry, previous);
    expect(continuity.openingEvidence).toEqual([evidence]);
    const designed = { ...next, propContinuity: continuity, world: { ...next.world, props: materializePropStates(continuity.before, registry) } };
    expect(() => assertPropContinuity([previous, designed])).not.toThrow();
    expect(() => assertPropContinuity([designed])).not.toThrow();
    designed.event.steps = ['林乔站在门外，双手空着。'];
    expect(() => assertPropContinuity([designed])).toThrow('换场开拍证据');
  });
  it('开拍证据不能用于同场、未来动作、无关人物道具、重复或破损复原', () => {
    const c = card();
    const prior: PropState = { ...state, holder: '无人', hand: 'none', placement: 'surface' };
    const previous = { ...c, propContinuity: applyPropContinuity(c, { before: [prior], changes: [] }, registry) };
    const quote = '林乔右手拿着黑色手机。';
    const next = { ...c, sceneId: 'new-scene', event: { ...c.event, steps: [quote] } };
    const evidence = { propId: state.propId, sourceQuote: quote };
    const input = { before: [state], changes: [], openingEvidence: [evidence] };
    expect(() => applyPropContinuity({ ...next, sceneId: c.sceneId }, input, registry, previous)).toThrow('换场开拍证据');
    expect(() => applyPropContinuity(next, { ...input, openingEvidence: [evidence, evidence] }, registry, previous)).toThrow('换场开拍证据');
    expect(() => applyPropContinuity(next, { ...input, openingEvidence: [{ ...evidence, sourceQuote: '顾棠右手拿着信封。' }] }, registry, previous)).toThrow('换场开拍证据');
    expect(() => applyPropContinuity(next, { ...input, changes: [{ propId: state.propId, sourceQuote: quote, after: state }] }, registry, previous)).toThrow('换场开拍证据');
    const damaged = { ...previous, propContinuity: applyPropContinuity(c, { before: [{ ...prior, integrity: 'torn' }], changes: [] }, registry) };
    expect(() => applyPropContinuity(next, input, registry, damaged)).toThrow('恢复完整');
  });
  it('跨空间镜头已到达明确终点时允许后镜继承，终点不匹配时拒绝', () => {
    const c = card();
    const previous = { ...c, refs: { ...c.refs, endScene: '街口' }, propContinuity: applyPropContinuity(c, { before: [state], changes: [] }, registry) };
    const next = { ...c, sceneId: 'street', base: { ...c.base, location: '街口' }, refs: { ...c.refs, scene: '街口' } };
    const input = { before: [{ propId: state.propId, inherit: true }], changes: [] };
    const continuity = applyPropContinuity(next, input, registry, previous);
    expect(continuity.before).toEqual([state]);
    expect(continuity.priorEndScene).toBe('街口');
    const designed = { ...next, propContinuity: continuity, world: { ...next.world, props: materializePropStates(continuity.before, registry) }, refs: { ...next.refs, props: ['黑色手机'] } };
    expect(() => assertPropContinuity([designed])).not.toThrow();
    expect(() => applyPropContinuity(c, input, registry, previous)).toThrow('同场');
  });
  it('显式继承只复制同场既有状态，不接受新物体、换场或夹带改写', () => {
    const c = card();
    const before = applyPropContinuity(c, { before: [state], changes: [] }, registry);
    const previous = { ...c, propContinuity: before };
    const input = { before: [{ propId: state.propId, inherit: true }], changes: [] };
    const result = applyPropContinuity(c, input, registry, previous);
    expect(result.before).toEqual([state]);
    expect(result.before[0]).not.toBe(previous.propContinuity.after[0]);
    expect(() => applyPropContinuity(c, input, registry)).toThrow('同场');
    expect(() => applyPropContinuity({ ...c, sceneId: 'another' }, input, registry, previous)).toThrow('同场');
    expect(() => applyPropContinuity(c, { ...input, before: [{ ...input.before[0], activity: 'on' }] }, registry, previous)).toThrow();
    expect(previous.propContinuity.after).toEqual([state]);
  });
  it.each(['领子还没缝回去', '洗好了', '对折的', '底角开裂的'])('可变化状态不成为永久外形：%s', fact => {
    const quote = `蓝雨衣${fact}。`;
    expect(() => applyPropRegistry(quote, 'h', JSON.stringify({ props: [{ name: '蓝雨衣', aliases: [], appearanceFacts: [fact], evidence: [quote] }] }))).toThrow('剧情状态');
  });
  it('两种纸件不能共用会匹配两者的通用别名', () => {
    const text = '蓝色回执放进袋里。许闻开具新回执。';
    const props = [{ name: '蓝色回执', aliases: ['回执'], appearanceFacts: [], evidence: ['蓝色回执放进袋里。'] },
      { name: '新回执', aliases: ['回执'], appearanceFacts: [], evidence: ['许闻开具新回执。'] }];
    const scoped = applyPropRegistry(text, 'h', JSON.stringify({ props }));
    expect(resolvePropIdentity(scoped, '蓝色回执').name).toBe('蓝色回执');
    expect(() => resolvePropIdentity(scoped, '回执')).toThrow('歧义');
    expect(resolvePropIdentity(scoped, '回执', { sourceQuote: '许闻开具新回执。' }).name).toBe('新回执');
    props[0].aliases = []; props[1].aliases = [];
    const registry = applyPropRegistry(text, 'h', JSON.stringify({ props }));
    expect(() => resolvePropIdentity(registry, '回执')).toThrow('未登记');
    expect(resolvePropIdentity(registry, '新回执').id).not.toBe(resolvePropIdentity(registry, '蓝色回执').id);
  });
  it('精确别名归同一身份，不合并手机光与实体手电；无证据和歧义拒绝', () => {
    expect(resolvePropIdentity(registry, '手机').id).toBe(state.propId);
    expect(resolvePropIdentity(registry, 'prop:手机').id).toBe(state.propId);
    expect(resolvePropIdentity(registry, '黄色手电筒').id).not.toBe(state.propId);
    expect(() => resolvePropIdentity(registry, '蓝色手机')).toThrow('未登记');
    const prop = { name: '手机', aliases: [], appearanceFacts: [], evidence: ['凭空引文'] };
    expect(() => applyPropRegistry(source, 'h', JSON.stringify({ props: [prop] }))).toThrow('证据');
    prop.evidence = ['手机手电关闭。'];
    expect(() => applyPropRegistry(source, 'h', JSON.stringify({ props: [prop, prop] }))).toThrow('不唯一');
    expect(() => applyPropRegistry('手机修复后摆动', 'h', JSON.stringify({ props: [{ ...prop,
      appearanceFacts: ['修复后摆动'], evidence: ['手机修复后摆动'] }] }))).toThrow('剧情状态');
  });
  it('只从本镜动作推进状态，开拍保留关灯；未展示道具仍留在账本', () => {
    const c = card();
    const next = { ...state, position: '门槛前', activity: 'on' };
    const result = applyPropContinuity(c, { before: [state], changes: [{ propId: state.propId, sourceQuote: c.event.steps[0], after: next }] }, registry);
    expect(result.before[0].activity).toBe('off');
    expect(result.after[0].activity).toBe('on');
    const c2 = card();
    const retained = applyPropContinuity(c2, { before: [], changes: [] }, registry, { ...c, propContinuity: result });
    expect(retained.after).toEqual([next]);
    const inherited = applyPropContinuity(c2, { before: [], changes: [{propId:state.propId, sourceQuote:c2.event.steps[0], after:state}] },
      registry, {...c,propContinuity:result});
    expect(inherited.before).toEqual([next]);
    expect(inherited.inheritedStart).toEqual([state.propId]);
    expect(materializePropStates(result.before, registry)[0].name).toBe('黑色手机');
    const named = applyPropContinuity(c, {before:[{...state,propId:'prop:手机'}],changes:[]}, registry);
    expect(named.before[0].propId).toBe(state.propId);
  });
  it('未来镜头动作、重复同一物体、无登记身份拒绝', () => {
    const c = card();
    expect(() => applyPropContinuity(c, { before: [state], changes: [{ propId: state.propId, sourceQuote: '下一镜才关闭黄色手电', after: state }] }, registry)).toThrow('本镜');
    expect(() => applyPropContinuity(c, { before: [state, state], changes: [] }, registry)).toThrow('重复');
    expect(() => applyPropContinuity(c, { before: [{ ...state, propId: 'unknown' }], changes: [] }, registry)).toThrow('未登记');
  });
  it('同场开拍不能跳过前镜收尾，手持状态不能写无人', () => {
    const c = card();
    const continuity = applyPropContinuity(c, { before: [state], changes: [] }, registry);
    expect(() => applyPropContinuity(c, { before: [{ ...state, activity: 'on' }], changes: [] }, registry, { ...c, propContinuity: continuity })).toThrow('前镜');
    expect(() => applyPropContinuity(c, { before: [{ ...state, holder: '无人' }], changes: [] }, registry)).toThrow('持有');
    expect(() => applyPropContinuity(c, { before: [{ ...state, placement: 'surface', hand: 'none', position: '木凳上' }], changes: [] }, registry)).toThrow('持有');
    const nextScene = { ...c, sceneId: 'new-scene' };
    expect(() => applyPropContinuity(nextScene, { before: [{ ...state, position: '新场空间', detail: '同物在新场的描述' }], changes: [] }, registry,
      { ...c, propContinuity: continuity })).not.toThrow();
  });
  it('撕开状态不能无故复原，动作证据必须依原文顺序', () => {
    const c = card();
    const torn = { ...state, integrity: 'torn' };
    expect(() => applyPropContinuity(c, { before: [torn], changes: [{ propId: state.propId, sourceQuote: c.event.steps[0], after: state }] }, registry)).toThrow('复原');
    c.event.steps = ['林乔把手机放回右侧裤袋。', '林乔从右侧裤袋取出手机。'];
    expect(() => applyPropContinuity(c, { before: [state], changes: c.event.steps.toReversed().map(sourceQuote => ({ propId: state.propId, sourceQuote, after: state })) }, registry)).toThrow('顺序');
  });
  it('离镜与单镜生产保留承接；人工改动快照后禁止派生与提交', () => {
    const c = card();
    c.propContinuity = applyPropContinuity(c, { before: [state], changes: [] }, registry);
    c.world.props = materializePropStates(c.propContinuity.before, registry);
    c.refs.props = ['黑色手机'];
    c.status = 'USER_APPROVED';
    const c2 = { ...card(), id: 'two', index: 2 };
    c2.propContinuity = applyPropContinuity(c2, { before: [], changes: [] }, registry, c);
    c2.world.props = []; c2.refs.props = [];
    expect(() => assertPropContinuity([c, c2])).not.toThrow();
    expect(() => assertPropContinuity([c2])).not.toThrow();
    const episode = videoEpisode();
    const assets = deriveStoryboardAssets(episode, [c], []);
    expect(assets.props.map(p=>p.name)).toEqual(['黑色手机']);
    expect(assets.props[0].prompt).toContain('黑色');
    // PostgreSQL JSONB/API往返可能重排对象字段，不能把字段顺序当状态变化。
    c.world.props = c.world.props.map(p=>({ intact:p.intact, state:p.state, position:p.position, holder:p.holder, name:p.name, propId:p.propId }));
    c.propContinuity.after = c.propContinuity.after.map(p=>({ detail:p.detail, integrity:p.integrity, enclosure:p.enclosure,
      activity:p.activity, position:p.position, placement:p.placement, hand:p.hand, holder:p.holder, propId:p.propId }));
    expect(() => assertPropContinuity([c])).not.toThrow();
    c.world.props[0].holder = '顾棠';
    expect(() => assertPropContinuity([c])).toThrow('开拍道具已被修改');
    expect(() => deriveStoryboardAssets(episode, [c], [])).toThrow('开拍道具已被修改');
  });
});
