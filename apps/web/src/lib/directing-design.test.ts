import { describe, expect, it } from 'vitest';
import { videoCard, videoEpisode } from './__fixtures__/video';
import { applyDirectingDesign, buildDirectingCorrectionPrompt, linkDirectingStates } from './directing-design';
import { buildDirecting, buildExecutableUnits } from '@/mocks/directing';
import { readFileSync } from 'node:fs';
import { useProjectStore } from '@/stores/useProjectStore';

function response(card = videoCard()) {
  return { shots: [{ shotId: card.id, characters: card.world.characters,
    props: [], cameraZone: '人物左后方', shotSize: '中景', lightingState: '冷白顶光', colorTemp: '偏冷中性照明', overallTone: '自然材质本色', sceneState: '木门紧闭', endPose: '手电光落在门下，人物停在门外' }] };
}

describe('真实模型分镜调度与事实隔离', () => {
  it('已返回调度的纠错区分同场继承与换场开场证据', () => {
    const prompt = buildDirectingCorrectionPrompt('既定规划', '{"shots":[]}', '相片起态不一致');
    expect(prompt).toContain('换场则按本镜开场原文重建');
    expect(prompt).toContain('openingEvidence');
    expect(prompt).toContain('不强行复制前场状态');
    expect(prompt).toContain('shotId逐字复制');
  });
  it('镜头ID拼写错误仍拒绝并提供准确映射依据，不自动改写响应', () => {
    const card = videoCard({ id: 'project-ep1-plan-project-ep1-shot-2' });
    const design = response(card);
    design.shots[0].shotId = 'project-ep1-plan-projet-ep1-shot-2';
    const content = JSON.stringify(design);
    expect(() => applyDirectingDesign([card], content)).toThrow(
      `预期shotId=["${card.id}"]；实际shotId=["${design.shots[0].shotId}"]`,
    );
    expect(design.shots[0].shotId).toBe('project-ep1-plan-projet-ep1-shot-2');
    expect(card.id).toBe('project-ep1-plan-project-ep1-shot-2');
  });
  it('调度保留独立起止构图且不修改原镜头卡', () => {
    const card = videoCard();
    const frameViews = {
      start: { cameraZone: '东侧', composition: '相片背面朝镜头' },
      end: { cameraZone: '东侧', composition: '相片正面朝镜头' },
    };
    const design = response(card);
    const designed = applyDirectingDesign([card], JSON.stringify({
      shots: design.shots.map(shot => ({ ...shot, frameViews })),
    }))[0];
    expect(designed.camera.frameViews).toEqual(frameViews);
    expect(card.camera.frameViews).toBeUndefined();
  });
  it('跨空间不能沿用缺省运镜，显式设计后保留到镜头卡', () => {
    const card = videoCard({ refs: { ...videoCard().refs, endScene: '街口' } });
    const design = response(card);
    expect(() => applyDirectingDesign([card], JSON.stringify(design))).toThrow('跨空间运镜');
    const moving = { shots: design.shots.map(shot => ({ ...shot, movement: '沿人物身后跟拍至街口' })) };
    expect(applyDirectingDesign([card], JSON.stringify(moving))[0].camera.movement).toBe('沿人物身后跟拍至街口');
  });
  it('兼容模型返回的中近景为近景，未知景别仍拒绝', () => {
    const card = videoCard();
    const design = response(card);
    design.shots[0].shotSize = '中近景';
    expect(applyDirectingDesign([card], JSON.stringify(design))[0].camera.shotSize).toBe('近景');
    design.shots[0].shotSize = '随意景别';
    expect(() => applyDirectingDesign([card], JSON.stringify(design))).toThrow();
  });
  it('镜头画幅跟随项目，不把横屏项目提示为竖屏', () => {
    const original = useProjectStore.getState().projects;
    const episode = videoEpisode();
    episode.scriptDraft = readFileSync('../../.github/tasks/TASK-FLOW-001/新剧本-末班灯.txt', 'utf8');
    try {
      useProjectStore.setState({ projects: [{ ...original[0], id: episode.projectId, aspectRatio: '16:9' }] });
      expect(buildDirecting(episode).every((card) => card.base.ratio === '16:9')).toBe(true);
    } finally { useProjectStore.setState({ projects: original }); }
  });
  it('只允许调度覆盖，模型伪造台词不能替换剧本台词，原对象不被修改', () => {
    const card = videoCard();
    const design = response(card);
    const applied = applyDirectingDesign([card], JSON.stringify({ shots: design.shots.map((shot) => ({ ...shot, acting: { dialog: [{ speaker: '路人', line: '伪造' }] } })) }));
    expect(applied[0].acting.dialog).toEqual(card.acting.dialog);
    expect(applied[0].event.steps).toEqual(card.event.steps);
    expect(applied[0].camera.cameraZone).toBe('人物左后方');
    expect(card.camera.cameraZone).not.toBe('人物左后方');
  });
  it('拒绝镜头缺失、重复、电话人物入镜或空调度', () => {
    const card = videoCard();
    const design = response(card);
    expect(() => applyDirectingDesign([card], '{"shots":[]}')).toThrow();
    expect(() => applyDirectingDesign([card], JSON.stringify({ shots: [...design.shots, ...design.shots] }))).toThrow('数量或ID');
    design.shots[0].characters = [...card.world.characters, { ...card.world.characters[0], name: '电话中的周岚' }];
    expect(() => applyDirectingDesign([card], JSON.stringify(design))).toThrow('在场人物不匹配');
    design.shots[0].characters = card.world.characters.map((character) => ({ ...character, gaze: '' }));
    expect(() => applyDirectingDesign([card], JSON.stringify(design))).toThrow();
  });
  it('真实剧本拆6镜，4句原文对白、2场；声音说明不成为动作或假对白，换场单独装箱', () => {
    const episode = videoEpisode();
    episode.scriptDraft = readFileSync('../../.github/tasks/TASK-FLOW-001/新剧本-末班灯.txt', 'utf8');
    const cards = buildDirecting(episode);
    expect(cards).toHaveLength(6);
    expect(new Set(cards.flatMap((card) => card.world.characters.filter((character) => character.name === '许宁').map((character) => character.id))).size).toBe(1);
    expect(cards.flatMap((card) => card.acting.dialog)).toHaveLength(4);
    expect(cards.filter((card) => card.sceneLabel === '场次 2').every((card) => card.world.characters.every((character) => character.name === '许宁'))).toBe(true);
    expect(cards.flatMap((card) => card.event.steps).join('')).not.toContain('声音：');
    const linked = linkDirectingStates(cards);
    expect(linked[3].world.priorCause).toContain('换场至车站走廊');
    const units = buildExecutableUnits({ ...episode, directing: linked });
    for (const unit of units) {
      expect(new Set(cards.filter((card) => unit.shotIds.includes(card.id)).map((card) => card.sceneId)).size).toBe(1);
    }
  });
});
