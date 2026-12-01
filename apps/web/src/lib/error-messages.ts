// 网关/服务端返回的英文错误码 → 用户能直接照做的中文。
// 原则：说清「发生了什么 + 要不要花钱重做 + 下一步点哪」，错误码留在括号里方便排查。
const RULES: Array<{ match: RegExp; text: string }> = [
  {
    match: /IDEMPOTENCY_CONFLICT|idempotency key .*(different request|reused)/i,
    text: '这次提交和同一时刻的另一条撞在了一起。本次没有扣费，直接重试一次即可',
  },
  {
    match: /INVALID_MODEL_PARAMETER/i,
    text: '模型不接受这次请求的参数（常见是幂等键缺失或尺寸越界），本次没有扣费，稍后重试一次即可',
  },
  {
    match: /IMAGE_QUOTA_EXCEEDED/i,
    text: '这个访问 Key 本月的图片额度已经用完，等下月重置或在模型中心调高额度',
  },
  {
    match: /AUTHORIZATION_CHANGED/i,
    text: '生成途中使用的凭证被更换或撤销了，请重新点一次生成',
  },
  {
    match: /UNAUTHORIZED|AUTHORIZATION_FAILED|invalid api key|invalid token/i,
    text: '访问凭证无效或已过期，请在设置里换一个可用的 Key',
  },
  {
    match: /OUTPUT_ASPECT_RATIO_MISMATCH/i,
    text: '上游出的图尺寸和要求的比例差得太多（超过 2%），已丢弃不入库；换个比例或换模型再试',
  },
  {
    match: /asset_uploads_kind_check|INVALID_UPLOAD|artifact:/i,
    text: '图已经生成，但保存到私有存储时失败；去任务中心点「恢复交付」能拿回原图，不必重新生成',
  },
  {
    match: /timeout|timed out|超时/i,
    text: '上游生成超时了，可以去任务中心看是否已出图，别急着重复提交',
  },
  {
    match: /fetch failed|network|ECONNREFUSED|ECONNRESET|Failed to fetch/i,
    text: '连不上服务端或上游模型，像是网络抖了一下，稍后重试',
  },
  {
    match: /未找到可用的图片生成模型/,
    text: '还没启用图片模型，先去模型中心启用一个再生成',
  },
];

/** 把原始错误信息翻成人话；认不出来时截断原文，不把整段 JSON 甩给用户。 */
export function humanizeGenerationError(raw?: string | null): string {
  const text = (raw ?? '').trim();
  if (!text) return '生成失败，原因没拿到；可在任务中心看这次任务的详情';
  for (const rule of RULES) {
    if (rule.match.test(text)) {
      const code = extractCode(text);
      return code ? `${rule.text}（${code}）` : rule.text;
    }
  }
  const brief = text.replace(/\s+/g, ' ').slice(0, 160);
  return `生成失败：${brief}`;
}

/** 从原始信息里挑一个可读错误码（大写常量），没有就不加括号。 */
export function extractCode(raw: string): string | undefined {
  const hit = raw.match(/\b[A-Z][A-Z0-9_]{5,40}\b/);
  return hit?.[0];
}
