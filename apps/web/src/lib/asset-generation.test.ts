import { describe, expect, it } from 'vitest';
import { videoAsset, videoEpisode } from './__fixtures__/video';
import { assetBatchBlock, assetGenerationOf, assetGenerationPending, assetPreparationNote, assetPreparationRole } from './asset-generation';
import { projectLookPrompt, projectLookReference } from './project-look';
import { applyPropRegistry } from './prop-registry';

describe('资产批量提交边界', () => {
  it('未出图与归入场景/服装的空卡说明不同，未分类旧表不冒充分类结果', () => {
    const episode = videoEpisode();
    const registry = applyPropRegistry('木桌、夹克、包', 'h', JSON.stringify({ props: [
      { name: '木桌', aliases: ['桌'], assetRole: 'scene', appearanceFacts: [], evidenceLineIds: ['L1'] },
      { name: '夹克', aliases: [], assetRole: 'wardrobe', appearanceFacts: [], evidenceLineIds: ['L1'] },
      { name: '包', aliases: [], assetRole: 'prop', appearanceFacts: [], evidenceLineIds: ['L1'] },
    ] }));
    episode.directing![0].storyboardReview = { revisions: [], designDraft: { registry } };
    expect(assetPreparationRole(videoAsset('桌', 'prop'), episode)).toBe('scene');
    expect(assetPreparationNote(videoAsset('桌', 'prop'), episode)).toContain('随场景基准');
    expect(assetPreparationNote(videoAsset('夹克', 'prop'), episode)).toContain('随人物基准');
    expect(assetPreparationNote(videoAsset('包', 'prop'), episode)).toBe('尚未生成图片');
    expect(assetPreparationRole(videoAsset('桌', 'scene'), episode)).toBeUndefined();
    delete registry.schemaVersion;
    expect(assetPreparationNote(videoAsset('桌', 'prop'), episode)).toBe('尚未生成图片');
  });
  it('旧独立道具归入场景/人物后批量跳过，重制开关也不增加无关生成', () => {
    const a = videoAsset('工作台', 'prop'); a.prompt = '浅木工作台';
    expect(assetBatchBlock(a, undefined, true, 'scene')).toContain('场景基准');
    expect(assetBatchBlock(a, undefined, true, 'wardrobe')).toContain('人物服装');
    expect(assetBatchBlock(a, undefined, true, 'prop')).toBeUndefined();
    expect(assetBatchBlock(a, undefined, true)).toBeUndefined();
  });
  it('已有基准默认跳过，显式重制允许保留旧图', () => {
    const a = videoAsset('钥匙', 'prop'); a.prompt = '一把小号黄铜钥匙';
    expect(assetBatchBlock(a, undefined, false)).toContain('已有基准');
    expect(assetBatchBlock(a, undefined, true)).toBeUndefined();
  });
  it('未知意图即使编辑出新版仍阻止重复提交', () => {
    const a = videoAsset('钥匙', 'prop');
    a.versions[0].generation = { request_id: 'r', status: 'unknown', model_code: 'cloud', prompt: 'prompt', negative_prompt: '', input_version: 1, look_revision: 1, created_at: 1 };
    a.versions.push({ ...a.versions[0], version: 2, generation: undefined }); a.currentVersion = 2;
    expect(assetGenerationPending(a)).toBe(true);
    expect(assetGenerationOf(a)?.request_id).toBe('r');
    expect(assetBatchBlock(a, undefined, true)).toContain('仅查询');
  });
  it('无图无描述不能提交', () => {
    const a = videoAsset('钥匙', 'prop'); a.prompt = ''; a.imageUrl = undefined; a.versions = [];
    expect(assetBatchBlock(a, undefined, false)).toContain('缺少');
  });
});
describe('项目画风快照', () => {
  it('优先项目快照；模板后续改动不改变本项目描述', () => {
    const project = { projectLook: { revision: 1, template_id: 'cel', template_version: 'v1', name: '漫画', prompt: '清晰轮廓', requirements: '保留材质本色', reference_asset_id: 'ast_ref' } };
    expect(projectLookPrompt(project, { prompt: '被更改的库' })).toContain('保留材质本色');
    expect(projectLookPrompt(project, { prompt: '被更改的库' })).not.toContain('被更改');
    expect(projectLookReference(project)).toBe('/api/v1/assets/ast_ref/content');
    expect(projectLookPrompt(undefined)).toBe('');
    expect(projectLookPrompt(undefined, { description: '旧项目描述' })).toBe('旧项目描述');
  });
});
