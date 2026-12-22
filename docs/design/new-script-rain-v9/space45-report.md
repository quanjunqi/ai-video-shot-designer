# SPACE45：精简策略上下文与真实验证

2026-12-08。沿用现有内网 GLM-5.3 渠道，不使用智谱官方 Key。

## 已完成的工程改动

- 相同共享布局在提示词中仅传一次；历史 C 编号仍按其原布局解码，原策略不改写。
- 机位/固定设施依据改为带列定义、零起始索引和完整说明模板的可逆表格；保留 marker、矩形范围和边界，不将世界方位当画面左右。
- 原文、完整导演规则、原文引用、共享布局、显式设计条件及机位坐标连接逐项相同。
- 同一输入策略提示词从 50,454 降至 29,698 字符，减少约 41.14%；这是字符量测量，不是 token 或成本测量。

## 验证与部署

- 首次全测有 1 处旧数组格式预期失败，原失败日志保留；更新为新版表格坐标比对后，51 项 Node + 799 项 Vitest 测试全部通过。
- 最终质量门禁 0 错误、0 警告，构建通过；构建保留既有大 chunk 提示。
- 本地 4300 已加载 `/assets/index-DUfxieEc.js`，实际文件 SHA 与本次 dist 一致。项目原文与旧候选未变，无新媒体。
- 清理部署目录的命令被策略拒绝，改为覆盖已构建静态产物，部署成功；没有删除其他文件。

## 新的真实调用

仅新增 1 次精简后策略请求，通过业务 execution 审计链，业务模型 `glm-5-3`。原 SPACE44 请求仍为未知，未改写或重发；旧请求仍可能已执行/计费。本轮策略结束后在下一次模型提交前停止。

真实请求 `03996374b152f8e91be9cb558a82d074` 于北京时间 14:28:54 受理、14:32:54 结束，仍为 240 秒 `UPSTREAM_TIMEOUT`。网关为 `unknown/execution_uncertain=true`；应用审计 1189 为 failed/HTTP 504。未取得策略正文，没有进入人物、摄影、时间细化或独立复核，也未采纳新方案。

运行时诊断为 `response_wait/timeout`：Connected、HeadersWritten、RequestWritten 均为 true，无上游 HTTP 响应码。仅能证明请求已写出而等待响应超时，不能断定中转排队、模型思考/生成或响应聚合哪一层造成问题。token 用量和扣费均不可用，不能算作免费/未计费。

超过 150 秒时本轮请求仍是 processing，持久化预算为 240000ms，确认 SPACE44 的维护阈值修复在真实请求上生效；这不代表上游超时已解决。

结论：可逆精简与部署验证通过，长文本链路未通过。41% 输入字符减少未解决本次超时，不继续追加同类请求；后续应先在 20128 内网中转侧查原请求排队/首包/完成日志及实际生效的模型参数，再决定针对性的新试验。原请求未知仍完整保留，不得重发或凭改标签清除未知。

## 证据

- `space45/prompt-comparison.json`、`strategy-preview.json`
- `space45/tests.log`（首次失败）、`tests-final.log`、`gate-final.log`、`build.log`
- `space45/deploy.log`、`final-verification.json`
- `space45-strategy.cjs` 及本轮独立 intent/response/session/result

新增证据：`space45/gateway-request.jsonl`、`audit.jsonl`、`upstream-diagnosis.log`、`request-at-150s.txt`、`result.json`、`session.json`。
