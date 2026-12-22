import { describe, expect, it } from 'vitest';
import { deriveStoryboardAssets } from './storyboard-assets';
import { hasRequiredPropAssets } from './storyboard-props';
import type { Asset, Episode, ShotCard } from '@/types';

function makeShot(over: {
  id: string; sceneId: string; location: string; label?: string;
  status?: string; characters?: string[];
}): ShotCard {
  return {
    id: over.id,
    index: 1,
    sceneId: over.sceneId,
    sceneLabel: over.label ?? over.sceneId,
    base: { storyTime: '夜', location: over.location, weather: '小雨', ratio: '9:16', estSeconds: 5 },
    refs: { characters: [], props: [], scene: over.location, style: '项目全局风格', other: [] },
    world: {
      characters: (over.characters ?? []).map((name) => ({
        id: name, name, position: '左侧', facing: '前方', headFacing: '前方', gaze: '前方',
        emotion: '正常', bodyState: '正常', costumeState: '正常',
      })),
      props: [], sceneState: '正常', timeState: '正常', weatherState: '正常', lightingState: '正常', priorCause: '',
    },
    event: { main: '', trigger: '', steps: [], complete: '', endPose: '' },
    acting: { characterId: '', emotion: '', intensity: '', expression: '', breathing: '', dialog: [] },
    camera: {},
    light: {},
    audio: {},
    causality: {},
    status: over.status ?? 'USER_APPROVED',
  } as unknown as ShotCard;
}

const episode = { id: 'ep-1', projectId: 'proj-1' } as Episode;

function sceneOf(name: string): Asset {
  return { id: `scene-${name}`, projectId: 'proj-1', episodeId: 'ep-1', kind: 'scene', name } as unknown as Asset;
}

describe('deriveStoryboardAssets', () => {
  it('一个场次派生一个场景资产，名字用地名而不是 s1/s2', () => {
    const cards = [
      makeShot({ id: 's1a', sceneId: 'ep1-s1', location: '旧城区·高架桥下', characters: ['焦叔'] }),
      makeShot({ id: 's1b', sceneId: 'ep1-s1', location: '旧城区·高架桥下', characters: ['焦叔', '林小满'] }),
      makeShot({ id: 's2a', sceneId: 'ep1-s2', location: '东环路·废弃商场外', characters: ['林小满'] }),
    ];
    const { scenes, characters } = deriveStoryboardAssets(episode, cards, []);
    expect(scenes.map((s) => s.name)).toEqual(['旧城区·高架桥下', '东环路·废弃商场外']);
    expect(characters.map((c) => c.name)).toEqual(['焦叔', '林小满']);
    expect(scenes[0].prompt).toContain('无人场景母版');
    expect(scenes[0].prompt).toContain('旧城区·高架桥下');
    expect(scenes[0].description).toContain('地点：旧城区·高架桥下');
  });

  it('已有同名场景/角色不重建（重复进页不会长出第二张）', () => {
    const cards = [makeShot({ id: 's1a', sceneId: 'ep1-s1', location: '旧城区·高架桥下', characters: ['焦叔'] })];
    const existing = [
      sceneOf('旧城区·高架桥下'),
      { id: 'c-1', episodeId: 'ep-1', kind: 'character', name: '焦叔' } as unknown as Asset,
    ];
    const r = deriveStoryboardAssets(episode, cards, existing);
    expect(r.scenes).toHaveLength(0);
    expect(r.characters).toHaveLength(0);
  });

  it('母版只用开场光线，后镜手电属于状态变体，人物动作不进入母版prompt', () => {
    const first = makeShot({ id: 'a', sceneId: 's', location: '走廊' });
    const later = makeShot({ id: 'b', sceneId: 's', location: '走廊' });
    first.world.lightingState = '中性顶灯';
    later.world.lightingState = '手电照门下地面';
    first.world.sceneState = '许宁把钥匙放进左袋';
    const { scenes } = deriveStoryboardAssets(episode, [first, later], []);
    expect(scenes[0].prompt).toContain('中性顶灯');
    expect(scenes[0].prompt).not.toContain('手电照门下地面');
    expect(scenes[0].prompt).not.toContain('许宁把钥匙放进左袋');
  });

  it('镜头草案即可派生资产，不等待画面审核', () => {
    const cards = [makeShot({ id: 's1a', sceneId: 'ep1-s1', location: '旧城区·高架桥下', status: 'AWAITING_USER' })];
    const r = deriveStoryboardAssets(episode, cards, []);
    expect(r.scenes).toHaveLength(1);
    expect(r.characters).toHaveLength(0);
    expect(r.props).toHaveLength(0);
  });

  it('合并引用与世界状态中的道具；逐镜状态不污染外形prompt', () => {
    const a = makeShot({ id: 'a', sceneId: 's', location: '候车室' });
    const b = makeShot({ id: 'b', sceneId: 's', location: '走廊' });
    a.refs.props = [' 铜钥匙 ', '铜钥匙', ''];
    a.world.props = [{ name: '铜钥匙', holder: '无人', position: '桌面', state: '尚未拿起', intact: '完好' }];
    b.world.props = [
      { name: '铜钥匙', holder: '许宁', position: '左袋内', state: '隐藏', intact: '完好' },
      { name: '手机', holder: '许宁', position: '右耳旁', state: '手电关闭', intact: '完好' },
    ];
    const { props } = deriveStoryboardAssets(episode, [a, b], []);
    expect(props.map((p) => p.name)).toEqual(['铜钥匙', '手机']);
    expect(props[0].description).toContain('桌面');
    expect(props[0].description).toContain('左袋内');
    expect(props[0].description).toContain('（b）');
    expect(props[0].prompt).not.toContain('尚未拿起');
    expect(props[1].prompt).not.toContain('右耳旁');
    expect(props.every((p) => p.status === 'DRAFT')).toBe(true);
  });

  it('重入不覆盖已有道具，其他集同名不阻止派生', () => {
    const card = makeShot({ id: 'a', sceneId: 's', location: '走廊' });
    card.refs.props = ['手机', '铜钥匙'];
    const old = { id: 'manual', episodeId: 'ep-1', kind: 'prop', name: '手机', prompt: '人工设定', status: 'USER_APPROVED' } as Asset;
    const other = { ...old, id: 'other', episodeId: 'ep-2', name: '铜钥匙' };
    const { props } = deriveStoryboardAssets(episode, [card], [old, other]);
    expect(props.map((p) => p.name)).toEqual(['铜钥匙']);
    expect(old.prompt).toBe('人工设定');
    expect(deriveStoryboardAssets(episode, [card], [old, other, ...props]).props).toHaveLength(0);
  });

  it('引用道具缺档时不放行，无道具剧集可以通过', () => {
    const card = makeShot({ id: 'a', sceneId: 's', location: '走廊' });
    expect(hasRequiredPropAssets([card], [], episode.id)).toBe(true);
    card.refs.props = ['手机'];
    expect(hasRequiredPropAssets([card], [], episode.id)).toBe(false);
    expect(hasRequiredPropAssets([card], [{ ...sceneOf('手机'), kind: 'prop', episodeId: 'ep-2' }], episode.id)).toBe(false);
    expect(hasRequiredPropAssets([card], [{ ...sceneOf('手机'), kind: 'prop' }], episode.id)).toBe(true);
  });
});

it('同一地点的多个场次只派生一个场景身份',()=>{const cards=[makeShot({id:'a',sceneId:'1-1',location:'展厅'}),makeShot({id:'b',sceneId:'1-2',location:'展厅'})];expect(deriveStoryboardAssets(episode,cards,[]).scenes.map(a=>a.name)).toEqual(['展厅']);});

it('角色资产保留原文人物设定，分镜统计不代替身份', () => {
 const card=makeShot({id:'identity',sceneId:'1-1',location:'修表铺',characters:['许宁']});
 const name=card.world.characters[0].name;
 const profile=`${name}：女，28岁，短黑发，灰色夹克。`;
 const result=deriveStoryboardAssets(episode,[card],[],`人物：\n${profile}\n1-1 内 修表铺 夜`);
 const actor=result.characters.find(a=>a.name===name)!;
 expect(actor.description).toBe(profile);
 expect(actor.prompt).toContain(profile);
});

it('本场原文空间进入母版；未设计草案不能复制全剧混合光色', () => {
 const cards=[makeShot({id:'a',sceneId:'1-1',location:'修表铺',characters:['许宁']}),makeShot({id:'b',sceneId:'1-2',location:'门口',characters:['许宁']})];
 cards[0].world.lightingState='室内冷白；室外暖黄';
 const source='1-1 内 修表铺 夜\n人物：许宁\n△白色顶灯照亮浅木色工作台。后墙有一排小抽屉，门口挂着绿色布帘。许宁把钥匙放在台上。\n1-2 外 门口 夜\n人物：许宁\n△许宁走出门。暖黄路灯照亮灰色石阶。';
 const {scenes}=deriveStoryboardAssets(episode,cards,[],source);
 expect(scenes[0].prompt).toContain('后墙有一排小抽屉');
 expect(scenes[0].prompt).toContain('白色顶灯');
 expect(scenes[0].prompt).not.toContain('暖黄');
 expect(scenes[0].prompt).not.toContain('许宁把钥匙');
 expect(scenes[1].prompt).toContain('暖黄路灯照亮灰色石阶');
 expect(scenes[1].prompt).not.toContain('白色顶灯');
});
