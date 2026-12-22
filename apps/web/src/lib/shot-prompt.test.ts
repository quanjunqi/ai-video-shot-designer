import { describe, expect, it } from 'vitest';
import { buildShotPrompt } from '@/lib/shot-prompt';
import { buildContractPrompt, resolvePromptContract } from '@/lib/prompt-contract';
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
    audio: { ambient: '远处车流', sfx: '箱扣弹开' },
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

describe('提示词契约：按模型选官方格式', () => {
  it('认模型：minimax/h3 → H3，seedance → Seedance，其它 → 通用', () => {
    expect(resolvePromptContract('H3 多图参考生视频').id).toBe('minimax-h3');
    expect(resolvePromptContract('h3-video-ref').id).toBe('minimax-h3');
    expect(resolvePromptContract('seedance-2.5-pro').id).toBe('seedance-2.5');
    expect(resolvePromptContract('wan-video').id).toBe('generic');
    expect(resolvePromptContract(undefined).id).toBe('generic');
  });

  it('MiniMax H3 带参考图时是六段式，字段顺序与官方一致', () => {
    const text = buildShotPrompt(card(), { model: 'h3-video-ref', hasReferenceImages: true });
    const order = ['subject_definitions:', 'summary:', 'retention_analysis:', 'detailed_description:', 'overall_soundscape:', 'non_diegetic_music:'];
    const positions = order.map((k) => text.indexOf(k));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(text).toContain('<Subject 1>');
    // 预览尚未绑定真实素材，不预设 Picture 编号，拍摄时才绑定。
    expect(text).not.toMatch(/<Picture \d+>/);
    expect(text).toContain('[Shot 1]');
  });

  it('MiniMax H3 无参考图时退回官方基础模式三段式', () => {
    const text = buildShotPrompt(card({ world: { characters: [], priorCause: '' } } as Partial<ShotCard>), { model: 'h3-video-ref' });
    expect(text).toContain('integrated_multimodal_description:');
    expect(text).not.toContain('subject_definitions:');
  });

  it('台词按官方 <d>[语言]原文</d> 写法逐字保留，不改写', () => {
    const text = buildShotPrompt(
      card({ acting: { emotion: '紧张', intensity: '强', dialog: [{ speaker: '焦叔', line: '谁？' }] } } as Partial<ShotCard>),
      { model: 'h3-video-ref', hasReferenceImages: true },
    );
    expect(text).toContain('<d>[Chinese]谁？</d>');
    expect(text).toContain('焦叔');
  });

  it('Seedance 2.5 用中文分镜结构，按秒给时间轴', () => {
    const text = buildShotPrompt(card(), { model: 'seedance-2.5' });
    expect(text).toContain('【全局声音与字幕约束】');
    expect(text).toContain('【详细情节】');
    expect(text).toContain('0-6秒｜镜头1');
    expect(text).not.toContain('subject_definitions:');
  });

  it('通用格式是一段自然语言，不再有「场景：/人物：」字段标签', () => {
    const text = buildShotPrompt(card(), { model: 'some-other-model' });
    expect(text).toContain('高架桥下');
    expect(text).toContain('林小满');
    expect(text).not.toContain('场景：');
    expect(text).not.toContain('人物：');
    expect(text).toContain('画面最后停在箱盖开着');
  });

  it('多镜头单元：时间码按镜头估时连续排，不重叠不留空', () => {
    const a = card();
    const b = card({ id: 'c2', index: 2, base: { estSeconds: 8, location: '高架桥下' }, event: { main: '她把箱子扣上' } } as Partial<ShotCard>);
    const text = buildContractPrompt(resolvePromptContract('h3-video-ref'), [a, b], {
      durationSeconds: 14,
      hasReferenceImages: true,
    });
    expect(text).toContain('[Shot 1] A');
    expect(text).toContain('[Shot 2] At 00:06.000, the camera cuts to');
    expect(text).not.toMatch(/\[Shot 1\] \d/);
  });
});
