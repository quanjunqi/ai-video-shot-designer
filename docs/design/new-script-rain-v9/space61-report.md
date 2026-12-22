# SPACE61：摄影定向修订与细化复用

本轮针对《借一场雨》第一镜摄影构图近远错误。候选未采纳，媒体未生产。

## 变化与依据

- 独立审阅使用 `grounded-review-v41-review-duties`：起止可见名单表示最低必见，不推定其他人物必须出画；入画及遮挡另核。按实际光轴判断近远。听电话时闭口与随后按原文答话分时核对，总证据不得与逐项结果矛盾。
- 模型摄影已返回并通过范围校验：S1唐叔相对西南光轴约1.77米、顾遥收尾约3.89米，唐叔在近侧，纠正“留在门厅所以在深远处”的错误。其他摄影字段保持。
- 旧链路仍要求camera-only修订重写细化。首次返回附解释、一次格式恢复返回旧字段，均正式拒绝，原响应留存。未剥离、删字段或冒充成功。
- 修复为显式摄影范围模式复用绑定当前原文的旧非摄影细化，组合已校验的新摄影，再走共同结构/事实/节奏诊断及独立审阅。旧时间不完整/不一致在收费前拒绝。普通新规划仍强制source-schedule-v1。该路径没有新的细化模型输出，也不把旧持久化结果当作新协议响应。
- 真实恢复只允许审阅新增调用，已返回摄影和失败细化不重发；未知会停止。详见 `space61-review-frozen-details.cjs`。

## 验证

- 全量：51 Node + 816 Vitest = 867项通过；gate 0 error/0 warning；build通过。日志：`space61/web-{tests,gate,build}-frozen.log`。
- `space61/preservation-frozen-details.json`：shots仅 `shots.0.camera.composition`变化，strategy深度全等，逐拍时间深度全等，总时长仍12/13秒。
- 真实审阅aed7a00d50cb659e0358db26ed61fc81完整返回，耗时437.997秒，供应商input39140/output42611，finish_reason=stop；业务审计1233 success，unknown0，未传max_output_tokens。原文事实、道具、声音、可见性与策略检查通过，orientation拒绝：第2镜coveragePlan.1.occlusion.1将左前侧写为正对机位。人工按坐标验证20/25的arctan约38.66°，问题成立，超本轮摄影字段范围，未自动扩改。详见manual-review.json与原始审阅。
- 第一镜近远、最低必见名单与电话听取后答话本轮未再误判；审阅中的FOV判断仍不等于真实动态遮挡/媒体验收。
- 请求完成后本地web已更新，HTTP index与新bundle字节一致，详见final-verification.json。

## 范围

局部修订保留旧内容不等于旧内容已自动通过，本次仍独立复核全部镜头。即使文本审阅通过，仍需预演及视频动作/音轨/切点验收。没有commit、push或远程部署。
