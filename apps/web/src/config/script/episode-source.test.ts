import { describe, expect, it } from 'vitest';
import { getEpisodeScriptText } from './script-parser';

describe('单集原文不按长度回退整剧', () => {
  const sourceVersions = [{ version: 1, text: '△门开。\n△门关。' }, { version: 2, text: '新版' }];
  it('短集只返回合法范围内原文', () => {
    expect(getEpisodeScriptText({ sourceSpan: { start: 0, end: 4 } }, sourceVersions, 1)).toBe('△门开。');
    expect(getEpisodeScriptText({ sourceSpan: { start: 5, end: 9 } }, sourceVersions, 1)).toBe('△门关。');
  });
  it.each([{ start: -1, end: 4 }, { start: 0, end: 99 }, { start: 3, end: 3 }, { start: 0.5, end: 4 }])('无效范围不切到其他集：%j', sourceSpan => {
    expect(getEpisodeScriptText({ sourceSpan }, sourceVersions, 1)).toBe('');
  });
  it('范围随绑定版本读取，草稿独立且不回退', () => {
    expect(getEpisodeScriptText({ sourceVersion: 1, sourceSpan: { start: 0, end: 4 } }, sourceVersions, 2)).toBe('△门开。');
    expect(getEpisodeScriptText({ scriptDraft: '修改', sourceSpan: { start: 0, end: 4 } }, sourceVersions, 1)).toBe('修改');
    expect(getEpisodeScriptText({ scriptDraft: '', sourceSpan: { start: 0, end: 4 } }, sourceVersions, 1)).toBe('');
  });
});
