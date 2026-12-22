import { describe, expect, it } from 'vitest';
import { videoCard } from './__fixtures__/video';
import { concealedPocketPropNames, describePropReferenceIdentity } from './prop-reference-identity';
import type { PropState } from '@/types/prop-continuity';
describe('道具参考实体合并', () => {
  it('只识别明确袋内不示，按端点读取且不猜容器或歧义', () => {
    const card = videoCard();
    const state: PropState = { propId: 'key', holder: '林小满', hand: 'none', placement: 'worn', position: '右裤袋内', activity: 'na', enclosure: 'na', integrity: 'intact', detail: '黄铜，袋内不示' };
    card.propContinuity = { registry: { sourceHash: 'x', props: [{ id: 'key', name: '钥匙', aliases: [], appearance: '黄铜', appearanceFacts: [], evidence: [] }] }, carried: [], before: [state], changes: [], after: [{ ...state, hand: 'right', placement: 'hand', position: '右手' }] };
    const original = structuredClone(card);
    expect([...concealedPocketPropNames(card, 'start')]).toEqual(['钥匙']);
    expect([...concealedPocketPropNames(card, 'end')]).toEqual([]);
    expect(card).toEqual(original);
    for (const patch of [
      { detail: '放在口袋里' }, { detail: '并非袋内不示' }, { detail: '袋内不示，但匙柄露出' },
      { detail: '透明袋内可见，袋内不示' }, { hand: 'right' as const }, { placement: 'container' as const },
      { position: '右裤袋外' }, { propId: 'unknown' },
    ]) {
      card.propContinuity.before = [{ ...state, ...patch }];
      expect([...concealedPocketPropNames(card, 'start')]).toEqual([]);
    }
  });
  it('同一道具多参考不新增实例，worn按时点账本而非外形图摆桌', () => {
    const card=videoCard();card.world.props=[{name:'旧帆布包',propId:'bag',holder:'林小满',position:'左髋',state:'合拢',intact:'完整'}];
    const state:PropState={propId:'bag',holder:'林小满',hand:'none',placement:'worn',position:'左髋',activity:'na',enclosure:'closed',integrity:'intact',detail:'合拢'};
    card.propContinuity={registry:{sourceHash:'x',props:[{id:'bag',name:'旧帆布包',aliases:[],appearance:'帆布',appearanceFacts:[],evidence:[]}]},carried:[],before:[state],changes:[],after:[{...state,placement:'surface',position:'桌上',holder:'无人'}]};
    expect(describePropReferenceIdentity(card,'start')).toContain('旧帆布包仅在林小满的左髋');
    expect(describePropReferenceIdentity(card,'end')).not.toContain('仅在林小满');
    expect(describePropReferenceIdentity(card,'end')).toContain('是同一个实体');
    card.world.props=[];expect(describePropReferenceIdentity(card,'start')).toBe('');
  });
});
