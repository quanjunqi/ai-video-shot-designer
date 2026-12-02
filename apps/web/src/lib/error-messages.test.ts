import { describe, expect, it } from 'vitest';
import { humanizeGenerationError, isRecoverableDeliveryError } from '@/lib/error-messages';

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

  // 交付失败说成"上游超时、别急着重提"会让用户以为要重新花钱，
  // 实际上图已经画好、只是没取回，必须点名"重新读取结果、不重复扣费"。
  it('交付失败说清是取回超时、可免费读回', () => {
    const text = humanizeGenerationError(
      'modelcenter task failed: 67d7a073-05e2-4382-aebc-f44c53c4e1c8 IMAGE_DELIVERY_FAILED',
    );
    expect(text).toContain('重新读取结果');
    expect(text).toContain('不重复扣费');
    expect(text).not.toContain('上游生成超时');
    expect(text).toContain('IMAGE_DELIVERY_FAILED');
  });

  it('比例不符被丢弃时说明读不回来，只能重出', () => {
    const text = humanizeGenerationError('modelcenter task failed: xxx DELIVERY_RESULT_REJECTED');
    expect(text).toContain('只能换比例或换模型重出');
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

describe('isRecoverableDeliveryError', () => {
  it('交付失败可免费读回', () => {
    expect(isRecoverableDeliveryError('modelcenter task failed: abc IMAGE_DELIVERY_FAILED')).toBe(true);
  });

  it('比例被丢弃、鉴权失效不是"读回"能解决的', () => {
    expect(isRecoverableDeliveryError('DELIVERY_RESULT_REJECTED')).toBe(false);
    expect(isRecoverableDeliveryError('AUTHORIZATION_CHANGED')).toBe(false);
    expect(isRecoverableDeliveryError(undefined)).toBe(false);
    expect(isRecoverableDeliveryError('')).toBe(false);
  });
});
