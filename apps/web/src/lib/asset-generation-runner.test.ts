import { beforeEach, describe, expect, it, vi } from 'vitest';
import { videoAsset } from './__fixtures__/video';
import type { Asset } from '@/types';
import type { ServerTask } from '@/lib/api/client';
import { api } from '@/lib/api/client';
import { reconcileAssetGeneration, submitAssetGeneration } from './asset-generation-runner';

const context = vi.hoisted(() => ({ assets: [] as Asset[], generate: vi.fn(), save: vi.fn(), list: vi.fn(), getTask: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { generate: context.generate, listEpisodeAssets: context.list, getTask: context.getTask }, ApiError: class extends Error {} }));
vi.mock('@/stores/useAssetStore', () => ({ useAssetStore: { getState: () => ({
  assets: context.assets,
  updateAsset: (id: string, patch: Partial<Asset>) => { context.assets = context.assets.map(a => a.id === id ? { ...a, ...patch } : a); },
  saveAssetToServer: context.save,
  addAssetVersion: (id: string, patch: { prompt: string; negativePrompt: string; imageUrl: string }) => { context.assets = context.assets.map(a => a.id === id ? { ...a, currentVersion: a.currentVersion + 1, status: 'AWAITING_USER', versions: [...a.versions, { ...patch, version: a.currentVersion + 1, status: 'AWAITING_USER', sha256: 'hash', createdAt: 1 }] } : a); },
}) } }));
vi.mock('@/stores/useProjectStore', () => ({ useProjectStore: { getState: () => ({ getProject: () => ({ styleId: 'cel', aspectRatio: '16:9', projectLook: { revision: 3, prompt: '项目漫画画风', requirements: '保留本色', reference_asset_id: 'ast_ref' } }) }) } }));
vi.mock('@/stores/useStyleStore', () => ({ useStyleStore: { getState: () => ({ styles: [{ id: 'cel', prompt: '共享旧模板' }] }) } }));
vi.mock('@/hooks/task-results', () => ({ taskImageUrl: () => '/api/v1/assets/ast_result/content' }));

beforeEach(() => {
  vi.clearAllMocks(); context.assets = [videoAsset('钥匙', 'prop')];
  context.save.mockResolvedValue(undefined);
  context.list.mockImplementation(async () => ({ items: context.assets.map(a => ({ id: a.id, name: a.name, kind: a.kind, stale: a.stale, current_version: a.currentVersion, versions: a.versions.map(v => ({ ...v, image_url: v.imageUrl })) })) }));
  context.generate.mockResolvedValue({ task_id: 'task-real' });
});

describe('真实资产请求防重复与候选落库', () => {
  it('关联空间与自身外观按实际编号分工，版本改动后仅保留过期候选', async () => {
    const target = videoAsset('门外', 'scene'), linked = videoAsset('店内', 'scene');
    context.assets = [target, linked];
    await submitAssetGeneration(target.id, { modelId: 'cloud', referenceImageUrl: target.imageUrl, relatedSceneAssetId: linked.id }, []);
    const sent = vi.mocked(api.generate).mock.calls[0][0];
    expect(sent.input.reference_images).toHaveLength(3);
    expect(sent.input.prompt).toContain('图2为当前资产外形');
    expect(sent.input.prompt).toContain('图3为关联场景「店内」v1');
    const request = context.assets[0].versions[0].generation!;
    expect(JSON.parse(request.profile_snapshot!.related_scene_reference)).toMatchObject({ assetId: linked.id, version: 1, url: linked.imageUrl });
    context.assets[1] = { ...linked, currentVersion: 2 };
    await reconcileAssetGeneration(context.assets[0], [{ id: 'task-real', status: 'succeeded' } as ServerTask]);
    expect(context.assets[0].stale).toBe(true);
    expect(context.assets[0].status).toBe('AWAITING_USER');
    expect(context.assets[0].versions).toHaveLength(2);
  });
  it('引用在预检回读时改版或来自其他集，均不发收费请求', async () => {
    const target = videoAsset('门外', 'scene'), linked = videoAsset('店内', 'scene');
    context.assets = [target, { ...linked, episodeId: 'another' }];
    await expect(submitAssetGeneration(target.id, { modelId: 'cloud', relatedSceneAssetId: linked.id }, [])).rejects.toThrow('关联场景');
    context.assets = [target, linked];
    context.list.mockImplementation(async () => ({ items: context.assets.map(a => ({ id: a.id, name: a.name, kind: a.kind, current_version: a.id === linked.id ? 2 : a.currentVersion, versions: a.versions })) }));
    await expect(submitAssetGeneration(target.id, { modelId: 'cloud', relatedSceneAssetId: linked.id }, [])).rejects.toThrow('版本已变化');
    expect(context.generate).not.toHaveBeenCalled();
  });
  it('先保存并回读意图，再发送项目画风与图片参考；不改共享库', async () => {
    const id = context.assets[0].id;
    await submitAssetGeneration(id, { modelId: 'cloud-image' }, []);
    expect(context.save.mock.invocationCallOrder[0]).toBeLessThan(context.generate.mock.invocationCallOrder[0]);
    expect(context.list.mock.invocationCallOrder[0]).toBeLessThan(context.generate.mock.invocationCallOrder[0]);
    const request = vi.mocked(api.generate).mock.calls[0][0];
    expect(request.input.prompt).toContain('项目漫画画风');
    expect(request.input.prompt).not.toContain('共享旧模板');
    expect(request.input.reference_images).toEqual([{ url: '/api/v1/assets/ast_ref/content', role: 'style' }]);
    expect(context.assets[0].status).toBe('USER_APPROVED');
    expect(context.assets[0].versions[0].generation?.status).toBe('running');
  });
  it('保存失败不请求模型', async () => {
    context.save.mockRejectedValue(new Error('保存失败'));
    await expect(submitAssetGeneration(context.assets[0].id, { modelId: 'cloud' }, [])).rejects.toThrow('保存失败');
    expect(context.generate).not.toHaveBeenCalled();
  });
  it('响应断线保留未知，第二次点击不重发；唯一原任务恢复后结果仅待审', async () => {
    const id = context.assets[0].id;
    context.generate.mockRejectedValue(new TypeError('响应断线'));
    await expect(submitAssetGeneration(id, { modelId: 'cloud' }, [])).rejects.toThrow('响应断线');
    const saved = context.assets[0].versions[0].generation!;
    expect(saved.status).toBe('unknown');
    await expect(submitAssetGeneration(id, { modelId: 'cloud' }, [])).rejects.toThrow('原任务');
    expect(context.generate).toHaveBeenCalledTimes(1);
    const task = { id: 'original-task', status: 'succeeded', asset_id: id, project_id: context.assets[0].projectId, episode_id: context.assets[0].episodeId, intent_payload: { metadata: { asset_request_id: saved.request_id } } } as unknown as ServerTask;
    await reconcileAssetGeneration(context.assets[0], [task]);
    expect(context.assets[0].status).toBe('AWAITING_USER');
    expect(context.assets[0].versions).toHaveLength(2);
    expect(context.assets[0].versions[1].generation?.task_id).toBe('original-task');
    await reconcileAssetGeneration(context.assets[0], [task]);
    expect(context.assets[0].versions).toHaveLength(2);
    expect(context.generate).toHaveBeenCalledTimes(1);
  });
});
