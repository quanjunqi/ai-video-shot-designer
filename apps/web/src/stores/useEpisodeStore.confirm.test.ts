import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/lib/api/client';
import { buildEpisodesFromCandidates } from '@/mocks/episodes';
import { useEpisodeStore } from './useEpisodeStore';
import { useProjectStore } from './useProjectStore';
import type { Project } from '@/types';

vi.mock('@/lib/api/client', () => ({
  api: { listEpisodes: vi.fn(), getEpisode: vi.fn(), createEpisode: vi.fn(), updateEpisode: vi.fn() },
  ApiError: class ApiError extends Error { constructor(public status: number, body: { code: string; message: string }) { super(body.message); } },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listEpisodes).mockResolvedValue({ items: [] });
  useProjectStore.setState({ projects: [{ id: 'flow-p1', currentSourceVersion: 1, sourceVersions: [{ version: 1, text: '文'.repeat(100), hash: 'test', uploadedAt: 0 }] } as Project] });
  vi.mocked(api.getEpisode).mockRejectedValue(new ApiError(404, { code: 'NOT_FOUND', message: '不存在' }));
  vi.mocked(api.createEpisode).mockResolvedValue({} as Awaited<ReturnType<typeof api.createEpisode>>);
  vi.mocked(api.updateEpisode).mockResolvedValue({} as Awaited<ReturnType<typeof api.updateEpisode>>);
  useEpisodeStore.setState({ episodes: buildEpisodesFromCandidates('flow-p1', [{ index: 1, title: '末班灯', summary: '', span: { start: 0, end: 100 } }]) });
});

describe('分集确认必须等待服务端持久化', () => {
  it('已有集范围变化须携带源版本保存，不能只更新普通字段', async () => {
    vi.mocked(api.getEpisode).mockResolvedValue({ source_span_start: 0, source_span_end: 90 } as Awaited<ReturnType<typeof api.getEpisode>>);
    await useEpisodeStore.getState().confirmSplit('flow-p1');
    expect(api.updateEpisode).toHaveBeenCalledWith('flow-p1', 'flow-p1-ep-1', { source_span_start: 0, source_span_end: 100, expected_source_version: 1 });
  });
  it('手动插集的两字符分隔符只允许真实空白', async () => {
    const project = useProjectStore.getState().getProject('flow-p1')!;
    useProjectStore.getState().updateProject('flow-p1', { sourceVersions: [{ ...project.sourceVersions[0], text: '甲\n\n乙' }] });
    useEpisodeStore.setState({ episodes: buildEpisodesFromCandidates('flow-p1', [
      { index: 1, title: '一', summary: '', span: { start: 0, end: 1 } },
      { index: 2, title: '二', summary: '', span: { start: 3, end: 4 } },
    ]) });
    await expect(useEpisodeStore.getState().confirmSplit('flow-p1')).resolves.toHaveLength(2);
    vi.clearAllMocks();
    useProjectStore.getState().updateProject('flow-p1', { sourceVersions: [{ ...project.sourceVersions[0], text: '甲正文乙' }] });
    await expect(useEpisodeStore.getState().confirmSplit('flow-p1')).rejects.toThrow('原文');
    expect(api.listEpisodes).not.toHaveBeenCalled();
  });
  it('服务端有当前候选以外的旧剧集时不覆盖或假报确认成功', async () => {
    vi.mocked(api.listEpisodes).mockResolvedValue({ items: [{ id: 'old-episode' } as Awaited<ReturnType<typeof api.getEpisode>>] });
    await expect(useEpisodeStore.getState().confirmSplit('flow-p1')).rejects.toThrow('旧分集');
    expect(api.createEpisode).not.toHaveBeenCalled();
    expect(api.updateEpisode).not.toHaveBeenCalled();
  });
  it.each([
    [{ start: 0, end: 60 }, { start: 50, end: 100 }],
    [{ start: 0, end: 50 }, { start: 60, end: 100 }],
    [{ start: 0, end: 101 }],
    [{ start: 0, end: 99 }],
  ])('原文范围损坏时在任何服务端操作之前拒绝确认：%j', async (...spans) => {
    useEpisodeStore.setState({ episodes: buildEpisodesFromCandidates('flow-p1', spans.map((span, i) => ({ index: i + 1, title: `第${i + 1}集`, summary: '', span }))) });
    await expect(useEpisodeStore.getState().confirmSplit('flow-p1')).rejects.toThrow(/原文/);
    expect(api.getEpisode).not.toHaveBeenCalled();
    expect(api.createEpisode).not.toHaveBeenCalled();
    expect(api.updateEpisode).not.toHaveBeenCalled();
  });
  it('已有剧集直接更新，不重复创建或覆盖稳定ID', async () => {
    vi.mocked(api.getEpisode).mockResolvedValue({} as Awaited<ReturnType<typeof api.getEpisode>>);
    await expect(useEpisodeStore.getState().confirmSplit('flow-p1')).resolves.toEqual(['flow-p1-ep-1']);
    expect(api.createEpisode).not.toHaveBeenCalled();
    expect(api.updateEpisode).toHaveBeenCalledTimes(1);
  });

  it('读取权限错误时不尝试创建', async () => {
    vi.mocked(api.getEpisode).mockRejectedValue(new ApiError(403, { code: 'FORBIDDEN', message: '无权限' }));
    await expect(useEpisodeStore.getState().confirmSplit('flow-p1')).rejects.toThrow('无权限');
    expect(api.createEpisode).not.toHaveBeenCalled();
    expect(api.updateEpisode).not.toHaveBeenCalled();
  });
  it('完整字段保存完成前不报告确认成功', async () => {
    let finish: (value: Awaited<ReturnType<typeof api.updateEpisode>>) => void = () => {};
    vi.mocked(api.updateEpisode).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    let confirmed = false;
    const pending = useEpisodeStore.getState().confirmSplit('flow-p1').then((ids) => { confirmed = true; return ids; });
    await vi.waitFor(() => expect(api.updateEpisode).toHaveBeenCalledTimes(1));
    expect(confirmed).toBe(false);
    finish({} as Awaited<ReturnType<typeof api.updateEpisode>>);
    await expect(pending).resolves.toEqual(['flow-p1-ep-1']);
  });

  it('创建失败向上传递且保留候选，不能假报锁定', async () => {
    vi.mocked(api.createEpisode).mockRejectedValue(new Error('连接失败'));
    await expect(useEpisodeStore.getState().confirmSplit('flow-p1')).rejects.toThrow('连接失败');
    expect(api.updateEpisode).not.toHaveBeenCalled();
    expect(useEpisodeStore.getState().getEpisodesByProject('flow-p1')).toHaveLength(1);
  });

  it('创建成功但完整保存失败仍报告失败，候选可重试', async () => {
    vi.mocked(api.updateEpisode).mockRejectedValue(new Error('保存失败'));
    await expect(useEpisodeStore.getState().confirmSplit('flow-p1')).rejects.toThrow('保存失败');
    expect(useEpisodeStore.getState().getEpisode('flow-p1-ep-1')?.title).toBe('末班灯');
  });

  it('部分保存后重试遇稳定ID冲突时补存，不产生新ID', async () => {
    vi.mocked(api.createEpisode).mockRejectedValue(new ApiError(409, { code: 'CONFLICT', message: '已存在' }));
    await expect(useEpisodeStore.getState().confirmSplit('flow-p1')).resolves.toEqual(['flow-p1-ep-1']);
    expect(api.createEpisode).toHaveBeenCalledWith('flow-p1', expect.objectContaining({ id: 'flow-p1-ep-1' }));
    expect(api.updateEpisode).toHaveBeenCalledWith('flow-p1', 'flow-p1-ep-1', expect.objectContaining({ title: '末班灯' }));
  });

  it('鉴权失败不按重复ID处理，不发后续更新', async () => {
    vi.mocked(api.createEpisode).mockRejectedValue(new ApiError(403, { code: 'FORBIDDEN', message: '无权限' }));
    await expect(useEpisodeStore.getState().confirmSplit('flow-p1')).rejects.toThrow();
    expect(api.updateEpisode).not.toHaveBeenCalled();
  });
});
