# SPACE57：可逆精简复核证据与显式响应行协议

2026-12-09。已完成可逆证据精简及review-rows-v1响应协议的工程实现，本地4300更新；864测试、最终gate通过。真实输入tokens减少约15.64%，但新请求仍输出16384触顶，未取得完整新审阅。未采纳旧候选、未新增媒体，不能宣称输出上限或滴水线漏检已解决。

## 确认的限额与改动

查询SPACE56原请求参数：max_output_tokens明确为16384，上游usage输出也为16384；业务接口不透传runtime中的预算覆盖，当前值来自模型中心配置。本轮未调整该预算、未修改渠道/凭据/模型发布、未读取Codex凭据。

新增review-evidence-v1可逆表示：同形对象数组按columns/rows存储，重复长字符串及完整对象/数组采用共享索引；basis等JSON字符串仅在JSON解析后重新序列化与原字符串逐字相同时结构化编码，按原键序可还原。原始对象若与协议标签同形则转义，避免歧义。全部值/字段/顺序保持；没有摘要、删镜头/原文/摄影note、裁时或改模型值。

新review-rows-v1按输入声明claimIndex和独立原文sourceIndex返回紧凑行，程序严格按同一候选的目录展开为原actionChecks。逐句verdict/reason及原文引用仍由模型决定，不补缺项、不补引用、不改结论。声明数量/重复/越界/格式混用/未知版本拒绝，旧对象响应兼容读取。恢复提示也能保留行响应中unsupported条目；review key更新v40。声明94条全部保留。

## 可逆验证与真实结果

真实同候选的10块证据（条件预演、程序声明目录、人工修订、策略及完整镜头、开拍/收尾、取景几何、端点构图、机位/人物相对设施）逐块还原，与SPACE56原始值深度相等；声明目录只增加显式序号/统一空actor标签，原声明数据相同。候选摘要与原文摘要未变。

输入107359→91001字符，减少15.24%；真实token49196→41502，减少约15.64%。最初每节独立表格只有约1.3%收益，后续改为跨节共享及可逆JSON快照，保留实际最终测量，不将早期方案当有效优化。

仅新增1次隔离独立审阅实验9175b2474d0465120420c30ab8ecc96d，不重跑策略/人物/摄影/细化，不绕过正式旧候选diagnostics，不重发旧失败/未知。约146.5秒返回：模型中心succeeded/uncertain=false，provider输入41502、输出16384；execution审计1219 failed，BFF503/GATEWAY_UNAVAILABLE明确输出上限。未取得可用正文，不能证明新模型实际完成94行，也不能确定截断token中推理与最终正文的比例。没有补JSON或为拿结果自动重发。

因此本轮确实减少输入开销，但未解除输出上限。新行协议只完成程序/夹具验证，真实完整模型输出尚未通过。旧滴水线方位与未验证可辨性仍人工拒绝；静态预演及实片验收均未过。

## 工程检查与部署

32定向通过；完整51 Node+813 Vitest=864通过；初次gate有正则无用转义，改等价startsWith后2项可逆定向再次通过，最终gate 0 error / 0 warning，最终build通过（既有大包提示）。未因工程检查通过宣称业务质量通过。

4300健康200，最终bundle index-BejF6Ol_.js HTTP SHA256与修正后构建一致，含review-rows-v1、review-evidence-v1和v40 key。初次容器更新不作为最终交付依据，修正后重新构建镜像并核对。无远程部署、commit或push。

证据：space57/compression-verification.json、calls-summary.json、manual-review.json、gateway-requests.jsonl、business-audit.jsonl、deployment-verification.json、原意图/响应/result；space57-red.log、space57-focused.log、space57-final-focused.log、space57-tests.log、space57-gate-final.log、space57-build-final.log。

## 尚待完成

输入去重不能保证模型推理与最终正文在16k内。下一步需验证更小职责范围的复核和跨镜整体核对如何协作，或以独立候选验证明确预算；不能只提高预算就认为漏检解决，也不能删刚补齐的摄影说明来凑长度。新流程必须取得完整正文、核对关键错误抓取、衡量总输入/输出成本，之后再修订方案进入预演。
