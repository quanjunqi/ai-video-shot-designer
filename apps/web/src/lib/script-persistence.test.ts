import { webcrypto } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/lib/api/client';
import { pendingScriptContent, persistEpisodeScript, scriptDigest, type ScriptEditRequest, type ScriptEditResult } from './script-persistence';

vi.mock('@/lib/api/client', () => ({ api: { editEpisodeScript: vi.fn(), getScriptEditResult: vi.fn() }, ApiError: class extends Error { constructor(public status: number) { super('请求失败'); } } }));
const input: ScriptEditRequest = { action: 'draft', content: '新稿', expected_source_version: 1, expected_draft_hash: 'a'.repeat(64) };
const result: ScriptEditResult = { source_version: 1, source_text: '原稿', source_hash: 'b'.repeat(64), script_draft: '新稿', episode_id: 'ep', spans: [{ id: 'ep', start: 0, end: 2 }] };
beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); vi.stubGlobal('crypto', webcrypto); });

describe('剧本保存请求生命周期', () => {
  it('内容摘要为标准SHA256，成功后清除待定键', async () => {
    expect(await scriptDigest('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    vi.mocked(api.editEpisodeScript).mockResolvedValue(result);
    expect(await persistEpisodeScript('p', 'ep', input)).toEqual(result);
    expect(localStorage.getItem('mdp:script-submit:p:ep')).toBeNull();
  });
  it('断线后查询已提交结果，不再提交新键', async () => {
    vi.mocked(api.editEpisodeScript).mockRejectedValue(new Error('断线'));
    vi.mocked(api.getScriptEditResult).mockResolvedValue(result);
    expect(await persistEpisodeScript('p', 'ep', input)).toEqual(result);
    expect(api.editEpisodeScript).toHaveBeenCalledTimes(1);
    expect(api.getScriptEditResult).toHaveBeenCalledWith('p', vi.mocked(api.editEpisodeScript).mock.calls[0][3]);
  });
  it('未知结果跨重新调用保留同一键，不覆盖不同输入', async () => {
    vi.mocked(api.editEpisodeScript).mockRejectedValue(new Error('断线'));
    vi.mocked(api.getScriptEditResult).mockRejectedValue(new ApiError(404, { code: 'NOT_FOUND', message: '未找到' }));
    await expect(persistEpisodeScript('p', 'ep', input)).rejects.toThrow('尚未确认');
    expect(pendingScriptContent('p', 'ep')).toBe('新稿');
    const key = vi.mocked(api.editEpisodeScript).mock.calls[0][3];
    await expect(persistEpisodeScript('p', 'ep', { ...input, content: '其他输入' })).rejects.toThrow('上次保存');
    expect(api.editEpisodeScript).toHaveBeenCalledTimes(1);
    vi.mocked(api.editEpisodeScript).mockResolvedValue(result);
    await persistEpisodeScript('p', 'ep', input);
    expect(pendingScriptContent('p', 'ep')).toBeUndefined();
    expect(vi.mocked(api.editEpisodeScript).mock.calls[1][3]).toBe(key);
  });
  it('明确冲突不伪装成功，不查询或重试', async () => {
    vi.mocked(api.editEpisodeScript).mockRejectedValue(new ApiError(409, { code: 'CONFLICT', message: '冲突' }));
    await expect(persistEpisodeScript('p', 'ep', input)).rejects.toThrow();
    expect(api.getScriptEditResult).not.toHaveBeenCalled();
    expect(localStorage.getItem('mdp:script-submit:p:ep')).toBeNull();
  });
});
