import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { videoEpisode } from '@/lib/__fixtures__/video';
import { splitFixture, splitSource } from '@/lib/__fixtures__/execution-split';
import type { Episode } from '@/types';
const m = vi.hoisted(() => ({ run: vi.fn(), get: vi.fn(), load: vi.fn(), save: vi.fn(), current: null as Episode | null }));
vi.mock('@/lib/api/client', () => ({ api: { runModelTest: m.run, getEpisode: m.get } }));
vi.mock('@/stores/useEpisodeStore', () => ({ useEpisodeStore: { getState: () => ({ getEpisode: () => m.current, loadFromServer: m.load, saveToServer: m.save,
  updateEpisode: (_: string, patch: Partial<Episode>) => Object.assign(m.current!, patch) }) } }));
vi.mock('@/stores/useProjectStore', () => ({ useProjectStore: { getState: () => ({ getProject: () => ({ sourceVersions: [{ version: 1, text: splitSource }], currentSourceVersion: 1 }) }) } }));
import { useExecutionSplit } from './useExecutionSplit';
beforeEach(() => {
  vi.clearAllMocks(); const { card, parts } = splitFixture(), ep = videoEpisode();
  ep.directing = [card]; ep.scriptDraft = splitSource; ep.sourceSpan = { start: 0, end: splitSource.length };
  ep.executableUnits![0].shotIds = [card.id]; ep.executableUnits![0].durationSeconds = 16;
  m.current = ep;
  m.get.mockImplementation(async () => ({ executable_units: structuredClone(m.current!.executableUnits), production: structuredClone(m.current!.production) }));
  m.run.mockImplementation(async (_: string, input: { messages: { content: string }[] }) => ({ ok: true, run: { extracted: { 'choices.0.message.content': JSON.stringify(input.messages[0].content.startsWith('你是连续拍摄') ? { parts } : { shots: parts.map((_, i) => ({ shotId: `${card.id}:part:${i + 1}`, issues: [] })) }) } } }));
});
it('阶段意图回读后才调用，保存分段并保留其他生产结果', async () => {
  const previous = structuredClone(m.current!.production![1]), selected = vi.fn();
  const { result } = renderHook(() => useExecutionSplit(m.current!, 'cloud', selected));
  await act(async () => { await result.current.begin('u1'); });
  expect(result.current.error).toBeUndefined(); expect(m.run).toHaveBeenCalledTimes(2);
  expect(m.get).toHaveBeenCalledTimes(5); expect(selected).toHaveBeenCalledTimes(1);
  expect(m.current!.production!.find(s => s.id === 'u2')).toEqual({ ...previous, index: previous.index + 1 });
});
it('阶段意图回读不符不收费，保留未确认请求防止下一次盲发', async () => {
  m.get.mockResolvedValueOnce({ executable_units: [] });
  const { result } = renderHook(() => useExecutionSplit(m.current!, 'cloud', vi.fn()));
  await act(async () => { await result.current.begin('u1'); });
  expect(result.current.error).toContain('回读未确认'); expect(m.run).not.toHaveBeenCalled();
  await act(async () => { await result.current.begin('u1'); });
  expect(m.run).not.toHaveBeenCalled(); expect(result.current.error).toContain('未知');
});
it('规划返回期间改变模型设置，拒绝继续审阅及应用', async () => {
  const original = m.run.getMockImplementation()!;
  m.run.mockImplementationOnce(async (...args) => { const response = await original(...args); m.current!.executionTarget!.modelCode = 'different-model'; return response; });
  const { result } = renderHook(() => useExecutionSplit(m.current!, 'cloud', vi.fn()));
  await act(async () => { await result.current.begin('u1'); });
  expect(result.current.error).toContain('执行目标已变化'); expect(m.run).toHaveBeenCalledTimes(1);
  expect(m.current!.executableUnits![0].executionSlice).toBeUndefined();
});
