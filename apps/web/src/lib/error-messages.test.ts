import { describe, expect, it } from 'vitest';
import { humanizeGenerationError } from '@/lib/error-messages';

describe('humanizeGenerationError', () => {
  it('幂等键/参数错误说清没扣费且可重试', () => {
    const text = humanizeGenerationError(
      'modelcenter rejected image task: INVALID_MODEL_PARAMETER: 需要有效幂等键',
    );
    expect(text).toContain('本次没有扣费');
    expect(text).toContain('INVALID_MODEL_PARAMETER');
  });

  it('落盘失败提示走恢复交付而不是重新生成', () => {
    const text = humanizeGenerationError(
      'persist file failed: artifact: create upload 422 INVALID_UPLOAD asset_uploads_kind_check',
    );
    expect(text).toContain('恢复交付');
    expect(text).toContain('不必重新生成');
  });

  it('凭证被换掉时让用户重发一次', () => {
    expect(humanizeGenerationError('modelcenter task failed: AUTHORIZATION_CHANGED')).toContain('重新点一次生成');
  });

  it('额度用完直接说额度', () => {
    expect(humanizeGenerationError('IMAGE_QUOTA_EXCEEDED')).toContain('额度');
  });

  it('幂等键重放冲突翻成中文，且不吓唬用户说服务坏了', () => {
    const text = humanizeGenerationError('idempotency key was used with a different request');
    expect(text).toContain('重试一次');
    expect(text).not.toContain('was used with');
  });

  it('认不出来的错误截断原文，不整段甩 JSON', () => {
    const text = humanizeGenerationError('{"error":{"message":"' + 'x'.repeat(400) + '"}}');
    expect(text.length).toBeLessThan(200);
    expect(text.startsWith('生成失败：')).toBe(true);
  });

  it('空错误也有兜底', () => {
    expect(humanizeGenerationError('')).toContain('任务中心');
  });
});
