import { ApiError, api } from '@/lib/api/client';
import type { components } from '@/types/api-generated';

export type ScriptEditRequest = components['schemas']['ScriptEditRequest'];
export type ScriptEditResult = components['schemas']['ScriptEditResult'];

/** Keep unsent text recoverable after a reload while the request is unknown. */
export function pendingScriptContent(projectId: string, episodeId: string): string | undefined {
  const saved = localStorage.getItem(`mdp:script-submit:${projectId}:${episodeId}`);
  if (!saved) return undefined;
  try {
    const pending: unknown = JSON.parse(saved);
    if (!pending || typeof pending !== 'object' || !('input' in pending)) return undefined;
    const input = pending.input;
    if (!input || typeof input !== 'object' || !('action' in input) || !['draft', 'apply'].includes(String(input.action)) || !('content' in input) || typeof input.content !== 'string') return undefined;
    return input.content;
  } catch { return undefined; }
}

export async function scriptDigest(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}

/** Preserve the key across reloads if the submission result cannot be read. */
export async function persistEpisodeScript(projectId: string, episodeId: string, input: ScriptEditRequest): Promise<ScriptEditResult> {
  const storageKey = `mdp:script-submit:${projectId}:${episodeId}`;
  const digest = await scriptDigest(JSON.stringify(input));
  const saved = localStorage.getItem(storageKey);
  let key: string;
  if (saved) {
    const pending: unknown = JSON.parse(saved);
    if (!pending || typeof pending !== 'object' || !('key' in pending) || typeof pending.key !== 'string' || !('digest' in pending)) throw new Error('保存记录异常，请保留当前输入并重新读取项目');
    key = pending.key;
    try {
      const result = await api.getScriptEditResult(projectId, key);
      localStorage.removeItem(storageKey);
      if (pending.digest !== digest) throw new Error('上次保存已完成，请重新读取后再保存本次修改');
      return result;
    } catch (cause) {
      if (!(cause instanceof ApiError && cause.status === 404)) throw cause;
      if (pending.digest !== digest) throw new Error('上次保存尚未确认，请保留原输入并先查询保存结果');
    }
  } else {
    key = crypto.randomUUID();
    localStorage.setItem(storageKey, JSON.stringify({ key, digest, input }));
  }
  try {
    const result = await api.editEpisodeScript(projectId, episodeId, input, key);
    localStorage.removeItem(storageKey);
    return result;
  } catch (cause) {
    if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500) {
      localStorage.removeItem(storageKey);
      throw cause;
    }
    try {
      const result = await api.getScriptEditResult(projectId, key);
      localStorage.removeItem(storageKey);
      return result;
    } catch {
      throw new Error('保存结果尚未确认，输入已保留；再次保存将核对同一请求，请勿另开修改覆盖');
    }
  }
}
