import { describe, expect, it } from 'vitest';
import { deriveStoryboardAssets } from './storyboard-assets';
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

  it('分镜没全部确认时什么都不派生', () => {
    const cards = [makeShot({ id: 's1a', sceneId: 'ep1-s1', location: '旧城区·高架桥下', status: 'AWAITING_USER' })];
    const r = deriveStoryboardAssets(episode, cards, []);
    expect(r.scenes).toHaveLength(0);
    expect(r.characters).toHaveLength(0);
  });
});
