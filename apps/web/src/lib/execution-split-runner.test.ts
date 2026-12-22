import { describe, expect, it, vi } from 'vitest';
import { splitFixture, splitSource } from './__fixtures__/execution-split';
import { generateExecutionSplit } from './execution-split-runner';
import type { SplitTextRequest } from '@/types/execution-split';

function setup() {
  const { card, parts } = splitFixture();
  let saved: SplitTextRequest[] = [];
  const persist = vi.fn(async (requests: SplitTextRequest[]) => { saved = structuredClone(requests); });
  const read = vi.fn(async () => {
    expect(saved.at(-1)?.status).toBe('submitting');
    return saved.at(-1)?.stage === 'planning' ? JSON.stringify({ parts })
      : JSON.stringify({ shots: parts.map((_, i) => ({ shotId: `${card.id}:part:${i + 1}`, issues: [] })) });
  });
  const run = (requests: SplitTextRequest[] = saved) => generateExecutionSplit({ card, source: splitSource, capacity: 15, id: 'p', requests }, read, persist);
  return { run, read, persist, saved: () => saved };
}

describe('分段调用保存与恢复', () => {
  it('意图先保存，两个已返回阶段跨刷新复用且不增加调用', async () => {
    const s = setup();
    const plan = await s.run();
    expect(plan.reviewKey).toBeTruthy(); expect(s.read).toHaveBeenCalledTimes(2);
    expect(s.saved().every(r => r.status === 'returned')).toBe(true);
    await s.run(); expect(s.read).toHaveBeenCalledTimes(2);
  });
  it('意图保存失败不调用模型', async () => {
    const s = setup(); s.persist.mockRejectedValueOnce(new Error('保存失败'));
    await expect(s.run()).rejects.toThrow('保存失败'); expect(s.read).not.toHaveBeenCalled();
  });
  it('调用未知保存原记录，刷新后禁止再发', async () => {
    const s = setup(); s.read.mockRejectedValueOnce(new Error('断线'));
    await expect(s.run()).rejects.toThrow('断线');
    expect(s.saved()[0].status).toBe('unknown');
    await expect(s.run()).rejects.toThrow('未知'); expect(s.read).toHaveBeenCalledTimes(1);
  });
  it('审阅失败保留规划，仅显式重试审阅', async () => {
    const s = setup(); const original = s.read.getMockImplementation()!;
    s.read.mockImplementationOnce(original).mockResolvedValueOnce('{"shots":[]}');
    await expect(s.run()).rejects.toThrow('数量');
    expect(s.saved()[0].error).toBeUndefined(); expect(s.saved()[1].error).toBeTruthy();
    await s.run(); expect(s.read).toHaveBeenCalledTimes(3);
    expect(s.saved().at(-1)?.prompt).toContain('本次显式修订');
  });
  it('已返回无效规划不自动修正，下一次显式修正携带原响应', async () => {
    const s = setup(); s.read.mockResolvedValueOnce('{"parts":[]}');
    await expect(s.run()).rejects.toThrow(); expect(s.read).toHaveBeenCalledTimes(1);
    await s.run(); expect(s.saved()[1].prompt).toContain('{"parts":[]}');
    expect(s.read).toHaveBeenCalledTimes(3);
  });
  it('响应未能保存时服务器仍为提交中，刷新不能重发', async () => {
    const s = setup(); const persist = s.persist.getMockImplementation()!;
    s.persist.mockImplementationOnce(persist).mockRejectedValueOnce(new Error('响应保存失败'));
    await expect(s.run()).rejects.toThrow('响应保存失败');
    expect(s.saved()[0].status).toBe('submitting');
    await expect(s.run()).rejects.toThrow('未知'); expect(s.read).toHaveBeenCalledTimes(1);
  });
});
