import { describe, expect, it } from 'vitest';
import { collectRecoveredResults } from './task-results';
import type { ServerTask } from '@/lib/api/client';

function task(patch: Partial<ServerTask> & { id: string }): ServerTask {
  return {
    kind: 'image',
    label: '图片生成',
    status: 'succeeded',
    progress: 1,
    attempt: 1,
    created_at: '2026-11-30T10:00:00Z',
    updated_at: '2026-11-30T10:00:00Z',
    ...patch,
  } as ServerTask;
}

describe('collectRecoveredResults', () => {
  it('每个资产只取最新一次成功任务的结果', () => {
    const items = collectRecoveredResults([
      task({
        id: 't-old',
        asset_id: 'a1',
        updated_at: '2026-11-30T10:00:00Z',
        result_payload: { result: { 'output.image_urls.0': 'http://x/old.png' } },
      }),
      task({
        id: 't-new',
        asset_id: 'a1',
        updated_at: '2026-11-30T11:00:00Z',
        result_payload: { result: { 'output.image_urls.0': 'http://x/new.png' } },
      }),
    ]);
    expect(items).toEqual([{ taskId: 't-new', assetId: 'a1', url: 'http://x/new.png' }]);
  });

  it('跳过失败任务与没有资产归属的任务', () => {
    const items = collectRecoveredResults([
      task({ id: 't-failed', asset_id: 'a1', status: 'failed', result_payload: null }),
      task({ id: 't-no-asset', result_payload: { result: { 'output.image_urls.0': 'http://x/n.png' } } }),
    ]);
    expect(items).toEqual([]);
  });

  it('结果缺失成功任务也不产出空链接', () => {
    const items = collectRecoveredResults([task({ id: 't-empty', asset_id: 'a2', result_payload: {} })]);
    expect(items).toEqual([]);
  });

  it('兼容 data[0].url 形式', () => {
    const items = collectRecoveredResults([
      task({ id: 't-data', asset_id: 'a3', result_payload: { result: { 'output.data.0.url': 'http://x/d.png' } } }),
    ]);
    expect(items).toEqual([{ taskId: 't-data', assetId: 'a3', url: 'http://x/d.png' }]);
  });

  it('从 runtime.prompt 反解角色名，供资产 id 对不上时按名字兜底', () => {
    const items = collectRecoveredResults([
      task({
        id: 't-char',
        asset_id: 'a4',
        result_payload: {
          result: { 'output.image_urls.0': 'http://x/c.png' },
          runtime: { prompt: '铜钱，角色立绘设定图, 四视图身份资产' },
        },
      }),
    ]);
    expect(items[0]?.nameHint).toBe('铜钱');
  });
});
