// 任务结果 -> 资产图的纯函数。
// 独立于 React/Store，便于单测：结果只在任务里，页面丢失任务时靠这里把图找回来。
import type { ServerTask } from '@/lib/api/client';
import { resolveTaskResult } from '@/features/genworkbench/result-utils';

export interface RecoveredResult {
  taskId: string;
  assetId: string;
  url: string;
}

export function taskImageUrl(task: ServerTask): string | undefined {
  const result = resolveTaskResult(task);
  return (result['output.image_urls.0'] || result['output.data.0.url'] || result['data.0.url'] || result['url']) as
    | string
    | undefined;
}

/**
 * 每个资产只取最新一次成功任务的结果。
 * 用于回填「任务已成功但页面没拿到结果」的图（刷新、关闭页面、服务端补交付后重读上游）。
 */
export function collectRecoveredResults(tasks: ServerTask[]): RecoveredResult[] {
  const newest = new Map<string, ServerTask>();
  for (const task of tasks) {
    if (task.status !== 'succeeded' || !task.asset_id) continue;
    const prev = newest.get(task.asset_id);
    if (!prev || Date.parse(task.updated_at) >= Date.parse(prev.updated_at)) newest.set(task.asset_id, task);
  }
  const out: RecoveredResult[] = [];
  newest.forEach((task, assetId) => {
    const url = taskImageUrl(task);
    if (url) out.push({ taskId: task.id, assetId, url });
  });
  return out;
}
