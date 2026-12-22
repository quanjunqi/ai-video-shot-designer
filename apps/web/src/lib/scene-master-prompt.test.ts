import { describe, expect, it } from 'vitest';
import { buildSceneMasterPrompt } from './scene-master-prompt';
import { applyDirectingDesign } from './directing-design';
import { buildDirecting } from '@/mocks/directing';
import { videoCard, videoEpisode } from './__fixtures__/video';

describe('场景光色事实与继承', () => {
  it('全剧混合冷暖描述不能变成所有镜头冷色或编造月光', () => {
    const episode = videoEpisode();
    episode.scriptDraft = '第1集\n场次1：候车室 夜 内\n人物：许宁\n△许宁站着。\n许宁：“有人吗？”';
    const cards = buildDirecting(episode);
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.every(card => card.visual.colorTemp === '' && card.world.timeState === '' && card.world.lightingState === '')).toBe(true);
  });
  it('调度替换本场灯光和色彩；缺字段时拒绝，保护原有手工设定', () => {
    const card = videoCard();
    card.visual.colorTemp = '冷色调';
    card.visual.overallTone = '候车室暖色壁灯；走廊冷色';
    const shot = { shotId: card.id, characters: card.world.characters, props: [], cameraZone: '左后方',
      shotSize: '中景', lightingState: '局部暖壁灯', sceneState: '木桌靠墙', endPose: '停在桌旁' };
    expect(() => applyDirectingDesign([card], JSON.stringify({ shots: [shot] }))).toThrow();
    const updated = applyDirectingDesign([card], JSON.stringify({ shots: [{ ...shot, colorTemp: '中性白平衡，局部暖光', overallTone: '低饱和，木材保持褐色' }] }))[0];
    expect(updated.visual.keyLight).toBe(updated.world.lightingState);
    expect(updated.visual.colorTemp).toBe('中性白平衡，局部暖光');
    expect(updated.visual.overallTone).toBe('低饱和，木材保持褐色');
    expect(updated.acting.dialog).toEqual(card.acting.dialog);
    expect(card.visual.colorTemp).toBe('冷色调');
  });
  it('母版保留显式材质/灯光/色彩和空间锚点，不编默认风格或色温', () => {
    const prompt = buildSceneMasterPrompt({ name: '候车室', anchors: '木桌；壁灯', lighting: '一盏暖灯',
      materials: '灰米色墙面，褐色木桌', colorTreatment: '中性曝光，暗部有层次', style: '水彩' });
    expect(prompt).toContain('【固定锚点】木桌；壁灯');
    expect(prompt).toContain('【材质本色】灰米色墙面，褐色木桌');
    expect(prompt).toContain('【美术风格】水彩');
    expect(prompt).not.toMatch(/电影|冷色调|5500|4200|8k/);
    expect(buildSceneMasterPrompt({ name: '仓库' })).not.toContain('【本场照明】');
    expect(() => buildSceneMasterPrompt({ name: ' ' })).toThrow('缺少名称');
  });
});
