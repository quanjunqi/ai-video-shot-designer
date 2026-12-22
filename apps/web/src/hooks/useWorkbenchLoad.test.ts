import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useWorkbenchLoad } from './useWorkbenchLoad';

const mocks = vi.hoisted(() => ({ get: vi.fn(), upsert: vi.fn(), load: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { getProject: mocks.get } }));
vi.mock('@/stores/useProjectStore', () => ({ useProjectStore: { getState: () => ({ upsertServerProject: mocks.upsert }) } }));
vi.mock('@/stores/useEpisodeStore', () => ({ useEpisodeStore: { getState: () => ({ loadFromServer: mocks.load }) } }));
beforeEach(() => { vi.clearAllMocks(); mocks.get.mockResolvedValue({ id: 'p', source_text: '完整原文' }); mocks.load.mockResolvedValue(undefined); });

it('新会话深链先读取项目原文，再严格读取剧集', async () => {
  const { result } = renderHook(() => useWorkbenchLoad('p'));
  expect(result.current.state.status).toBe('loading');
  await waitFor(() => expect(result.current.state.status).toBe('ready'));
  expect(mocks.upsert).toHaveBeenCalledWith({ id: 'p', source_text: '完整原文' }, '完整原文');
  expect(mocks.load).toHaveBeenCalledWith('p', true);
});

it('网络失败显示原错误并可重试，不伪报资源不存在', async () => {
  mocks.get.mockRejectedValueOnce(new Error('连接失败'));
  const { result } = renderHook(() => useWorkbenchLoad('p'));
  await waitFor(() => expect(result.current.state).toEqual({ status: 'error', message: '连接失败' }));
  expect(mocks.load).not.toHaveBeenCalled();
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.state.status).toBe('ready'));
});

it('切换项目后忽略迟到的旧项目响应', async () => {
  let finish: (value: unknown) => void = () => {};
  mocks.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const { result, rerender } = renderHook(({ id }) => useWorkbenchLoad(id), { initialProps: { id: 'old' } });
  rerender({ id: 'new' });
  await waitFor(() => expect(result.current.state.status).toBe('ready'));
  await act(async () => finish({ id: 'old', source_text: '旧稿' }));
  expect(mocks.upsert).toHaveBeenCalledTimes(1);
  expect(mocks.load).toHaveBeenCalledWith('new', true);
});
