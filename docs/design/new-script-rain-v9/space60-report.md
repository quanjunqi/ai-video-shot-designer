# SPACE60：完整审阅跑通与前置目标限定误拦修复

本轮不是重新提交SPACE58/59未知请求。只读复查两者仍unknown后，针对旧候选已知文字错误发起实质修订；所有收费意图先保存，按4300网页代理→BFF→execution→模型中心→用户8788网关调用。8次文本调用均供应商succeeded、execution审计1222–1229 success，unknown=0，无输出token预算；无新图片/视频。

## 完整审阅真实结果

新候选独立审阅fe8d974f10cba78aaa95bfa5d6b0a4e5在406.958秒后返回finish_reason=stop；供应商input39983/output39817 tokens，最终正文6697字符。输出超旧16384预算且越300秒保持连接，证明无显式token预算及新超时链路在真实调用生效，不代表模型无限执行。

review-rows-v1完整94行通过正式parser引用/数量核验；候选按已返回策略/人物/摄影/细化重建，与实际审阅输入深度全等。完整结果仍拒绝，未采纳。

## 已修与保留

- 模型把滴水线y22相对顾遥y45→y15的方位改为开拍南侧、跨过后北侧，不以世界南北代替画面背景。
- 新人物规划曾把第一镜endSceneId写回门厅，人工反馈后已改为雨棚，原文事件sourceLocations继续保留原场次。第一次人工反馈误要求把sourceLocations也改到雨棚，程序按现有契约拦住；已明确撤回错误意见并保留原记录，未人工替换模型值。
- 新摄影首次返回不完整JSON，finish_reason仍stop，parser拒绝，未程序补括号；后续根据修正的人物依据重新获得完整摄影/细化。
- 送审前把“目标是全程可读，但未经真实预演”误认已确认结论。程序只新增前置“目标是/目标为”的有限限定，限定不跨逗号/句界或转折，独立后句及转折后强断言仍拒绝。不是通用中文语义求解或画面可见性证明。
- 对比结果：原文分组、共享布局、演员起止点、cameraPath、焦距、景别及逐拍timingPlan深度全等，时长保留12/13秒。

## 仍未解决的真实质量问题

独立审阅抓到S1 camera.composition把唐叔写为“画面深远处”；唐叔相对固定机位比顾遥近，此文字错误真实存在，不接受当前候选。

审阅结论本身也有过度推断：ending visibleCharacters只列顾遥是最低必见职责，不是排他入画表，不能据此要求唐叔必须出画、编造动作或机械补名单。sound总证据声称顾遥“不回应”，与原文顾遥答话及候选分时声源说明不一致；不能把该总证据当声音验收通过。手部/伞面/门扇动态可读仍待预演，改成“目标”并不代表视觉改善。

## 工程验证与交付

66项定向回归通过，865项全量（51 Node+814 Vitest）、gate0/0、build通过。代码末轮复查又增加“不跨无关逗号目标”反例，最终结果以web-tests-final.log、web-gate-final.log、web-build-final.log及deployment-verification.json为准。仅更新本地web容器，后端超时配置保持SPACE59已验收值；未commit/push/远程部署。

证据：calls-summary.json、preservation-verification.json、review.json、unapproved-candidate.json、reconstruction-verification.json、manual-review.json、gateway-requests.jsonl、business-audit.jsonl。旧人工错误及更正分别见manual-findings-in-progress.json与manual-findings-correction.json。
