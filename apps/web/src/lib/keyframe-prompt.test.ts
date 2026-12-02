import { describe, expect, it } from 'vitest';
import { buildKeyframePrompt } from './keyframe-prompt';
import type { ShotCard } from '@/types';

/** 造一张字段齐全的镜头卡（只填被测字段，其余给空实现）。 */
function card(overrides: Partial<ShotCard> = {}): ShotCard {
  return {
    id: 'c1',
    index: 1,
    sceneId: 's1',
    sceneLabel: '旧城区·高架桥下',
    base: { storyTime: '凌晨', location: '旧城区·高架桥下', weather: '雨', ratio: '16:9', estSeconds: 4 },
    refs: { characters: ['林小满', '焦叔'], scene: '旧城区·高架桥下', props: ['歪脖灯'], style: '', other: [] },
    world: {
      characters: [
        { id: 'a', name: '林小满', position: '画左前景', facing: '右侧', headFacing: '右', gaze: '焦叔', emotion: '警惕', bodyState: '半蹲', costumeState: '湿透的荧光冲锋衣' },
      ],
      props: [],
      sceneState: '桥墩下积水',
      timeState: '',
      weatherState: '',
      lightingState: '',
      priorCause: '',
    },
    event: { main: '拧下最后一颗螺丝', trigger: '', steps: [], complete: '', endPose: '手停在车把上' },
    acting: { characterId: 'a', emotion: '警惕', intensity: '轻微', expression: '眉头收紧', breathing: '', gaze: '看向车灯', dialog: [] },
    camera: { shotSize: 'medium close-up', composition: '三分法', lens: '50mm', movement: '固定', movePurpose: '', cameraZone: '车前侧' },
    visual: { keyLight: '车灯侧逆光', quality: '柔光', colorTemp: '冷蓝', overallTone: '青绿残影', weatherFx: '雨丝', groundState: '湿地面' },
    audio: { ambient: '', sfx: '', sync: '' },
    causal: { priorNeeded: '', outcome: '', nextAffect: '', irreversible: [], endState: '画面停在半蹲姿态' },
    ...overrides,
  } as ShotCard;
}

describe('buildKeyframePrompt', () => {
  it('用摄影域拼图，不出现视频时间轴/声音字段', () => {
    const prompt = buildKeyframePrompt([card()], 'medium close-up');
    expect(prompt).toContain('近景');
    expect(prompt).toContain('50mm');
    expect(prompt).toContain('林小满');
    expect(prompt).toContain('车灯侧逆光');
    // 定格取「收尾姿态」而不是动作过程：endPose 优先于笼统的 endState
    expect(prompt).toContain('手停在车把上');
    // 视频契约里的东西不该出现在静帧提示词里
    expect(prompt).not.toMatch(/\d{2}:\d{2}/);
    expect(prompt).not.toContain('soundscape');
    expect(prompt).not.toContain('retention_analysis');
  });

  it('没有人物时写无人空镜，不编角色', () => {
    const prompt = buildKeyframePrompt(
      [card({ world: { ...card().world, characters: [] }, refs: { ...card().refs, characters: [] } })],
      'wide shot',
    );
    expect(prompt).toContain('无人空镜');
  });

  it('没有镜头卡时返回空串，让调用方去报错而不是提交空提示词', () => {
    expect(buildKeyframePrompt([], '近景')).toBe('');
  });

  it('参考图按顺序点名绑定：网关不传 role，只能靠提示词说清第几张是谁', () => {
    const prompt = buildKeyframePrompt([card()], '近景', [
      { index: 1, kind: 'character', name: '林小满' },
      { index: 2, kind: 'scene', name: '旧城区·高架桥下' },
    ]);
    expect(prompt).toContain('参考图1=人物·林小满');
    expect(prompt).toContain('参考图2=场景·旧城区·高架桥下');
    expect(prompt).toContain('不新增人物');
  });
});
