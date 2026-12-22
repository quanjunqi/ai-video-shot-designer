# SPACE58：取消GLM人为输出token预算

用户明确要求“不设置上限”。已通过模型中心候选→普通/流式验证→发布→回读，激活release 18。

## 配置及验证

- 业务模型glm-5-3、上游glm-5.3、8788渠道、凭据与模型定义保持一致；binding.defaults从max_output_tokens=16384改为{}。
- 网关源码normalize只按显式defaults补值；OpenAI适配器仅在非nil时发送max_tokens/max_output_tokens。省略未被自动补值。
- 两次模型中心候选验证均成功，审计参数max_output_tokens=null，分别输出12/6 tokens。
- 初次创建因携带只读模型id被422拒绝，未提交供应商；保留原意图和拒绝记录，后续新候选只移除服务端拥有的id/constraints字段。
- 模型仍有自身容量限制；网关1MiB传输保护及既有超时保留。输入schema的可选预算字段仍可接受显式值，但当前业务请求未传该字段。没有将其他上限调到极大值冒充无限。

## 完整审阅实验

完整原文、94条声明及原候选不变，经BFF→execution→模型中心发出新实验afc035bef32c405f630bd9c516e7a9d7，实际max_output_tokens=null。

约300秒后BFF返回503 UPSTREAM_UNAVAILABLE，模型中心status=unknown、execution_uncertain=true、error_code=UPSTREAM_ERROR；业务审计1220 failed。没有可用正文或usage，不能判断是否在上游完成或计费，也不能断言仍发生token截断。保留原请求，不自动重发。

取消人为预算已验收；完整审阅/语义/画面验收未通过。旧候选仍未采纳，滴水线相对方位和未经验证可辨性等旧问题仍存在；无新图片/视频。没有修改产品源码、提交、推送或远程部署。

证据：space58/model-before.json、model-readback.json、configuration-verification.json、validation-audit.jsonl、gateway-requests.jsonl、business-audit.jsonl、review-*-response.json。
