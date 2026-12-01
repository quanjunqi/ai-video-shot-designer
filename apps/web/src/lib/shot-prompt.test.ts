import { describe, expect, it } from 'vitest';
import { buildShotPrompt } from '@/lib/shot-prompt';
import type { ShotCard } from '@/types';

function card(overrides: Partial<ShotCard> = {}): ShotCard {
  return {
    id: 'c1',
    index: 1,
    status: 'AWAITING_USER',
    base: { estSeconds: 6, location: '高架桥下' },
    event: { main: '林小满掀开保温箱' },
    world: {
      characters: [{ name: '林小满' }],
      priorCause: '上一镜收尾',
    },
    acting: { emotion: '克制', intensity: '中', dialog: [] },
    visual: { keyLight: '霓虹冷光', colorTemp: '冷' },
    causal: { endState: '箱盖开着' },
    camera: {
      shotSize: '中景',
      composition: '中心构图',
      lens: '标准',
      movement: '固定机位',
      movePurpose: '稳定呈现动作',
      cameraZone: '前方',
    },
    ...overrides,
  } as ShotCard;
}

describe('镜头卡→视频提示词', () => {
  it('把场景/人物/动作/镜头语言都拼进去', () => {
    const text = buildShotPrompt(card());
    expect(text).toContain('高架桥下');
    expect(text).toContain('林小满');
    expect(text).toContain('中景');
    expect(text).toContain('固定机位');
    expect(text).toContain('medium shot');
    expect(text).toContain('箱盖开着');
  });

  it('对白按 角色「台词」 拼接', () => {
    const text = buildShotPrompt(
      card({ acting: { emotion: '紧张', intensity: '强', dialog: [{ speaker: '焦叔', line: '谁？' }] } } as Partial<ShotCard>),
    );
    expect(text).toContain('焦叔「谁？」');
  });

  it('没有人物时写明空镜，不产出空字段', () => {
    const text = buildShotPrompt(card({ world: { characters: [], priorCause: '' } } as Partial<ShotCard>));
    expect(text).toContain('空镜');
    expect(text).not.toContain('光线：；');
  });
});
