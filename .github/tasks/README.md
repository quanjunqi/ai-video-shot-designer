# 任务卡台账

> 本目录存放**任务卡**（开工前填写，见 `.github/TASK_TEMPLATE.md`）、其**验收清单**与**开发日志**。
> 本文件是人读索引（每卡一行）；机器可读视图见 **`ledger.json`**（AC-011，审计 agent 消费，与本表同步维护）。
> **状态**与**验收清单**是 Owner 抽查的依据。

## 约定

| 项 | 约定 |
|---|---|
| 任务工作区 | **一个任务一个文件夹**：`.github/tasks/<TASK-ID>/`（新任务必用；存量平铺渐进迁移） |
| 任务卡 | `.github/tasks/<TASK-ID>/task.md`（YAML front-matter：status/priority/depends_on；无任务卡时用 `<日期>-<简述>/`） |
| 验收清单 | `.github/tasks/<TASK-ID>/acceptance.md`（规则见 `.agents/skills/acceptance-checklist/SKILL.md` AC-008） |
| 开发日志 | `.github/tasks/<TASK-ID>/devlog.md` + `devlog.events.json`（AC-010/AC-011） |
| 状态取值 | `待开工` / `进行中` / `待验收` / `已验收` / `已关闭`（写在任务卡 front-matter，本表随之同步） |
| 与 PR 的关系 | PR body 必填「🎯 验收勾对」小节（AC-005），勾对明细在验收清单文件里 |

## 索引（84 张）

| 任务 ID | 标题 | 优先级 | 状态 | 验收清单 | 文件 |
|---|---|---|---|---|---|
| TASK-FLOW-002 | 专业短剧剧本与多场景业务流程验证 | P1 | 进行中 | 15/22（SPACE101 Banana三参考实图已交付；肩侧仍未过，不采纳；审计/SHA及后端检查通过） | [TASK-FLOW-002/task.md](TASK-FLOW-002/task.md) |
| TASK-FLOW-001 | 新剧本全流程走查与体验修复 | P1 | 进行中 | 0/8（走查中） | [TASK-FLOW-001/task.md](TASK-FLOW-001/task.md) |
| TASK-VIDEO-001 | 修复视频对白与参考图角色错配 | P0 | 进行中 | 12/13（代码通过；实片验收中） | [TASK-VIDEO-001/task.md](TASK-VIDEO-001/task.md) |
| PLAN-a-and-adr008-2026-10-10 | 实施清单：设置导航收敛（方案 A）＋ 协议文档对齐（ADR-008） | — | — | — | [PLAN-a-and-adr008-2026-10-10.md](PLAN-a-and-adr008-2026-10-10.md) |
| TASK-ASSET-001 | execution 产物落盘 MinIO（第一刀） | P0（ROADMAP #3，明确"建议提前做"） | 已验收（b8b9a31 已合并） | — | [TASK-ASSET-001-artifact-persist.md](TASK-ASSET-001-artifact-persist.md) |
| TASK-AUDIT-001 | 审计能力实施清单（④ 如何做好审计） | P0（排期第一批第 5 刀） | 已验收（PR #197 已合并，2d32e05；D1–D7 全过，D8 访问控制归 AUTH-001，D9 不做） | ✅ | [TASK-AUDIT-001/task.md](TASK-AUDIT-001/task.md) |
| TASK-AUDIT-002 | 审计业务归因列（T1） | — | 已验收（PR #165 已合并） | — | [TASK-AUDIT-002-attribution-columns.md](TASK-AUDIT-002-attribution-columns.md) |
| TASK-AUTH-001 | 模型中心权限矩阵（三角色，T13 判据 5；Owner 2026-10-15 拍板提 P0，推翻「暂不含多角色管理」） | **P0** | 待验收（PR #203 已合并 fbffb64；判据 1/2/4/5 ✅、判据 3 ✅△、判据 6 ⏳ 待 Owner 真机走查） | ✅ | [TASK-AUTH-001/task.md](TASK-AUTH-001/task.md) |
| TASK-AUTH-002 | 修复前端 dev 身份切换链路（fetchMe 回读角色，T13 走查判据 2 阻塞项） | P0 | 待验收（走查脚本三角色断言端到端通过；gate 0 错） | ✅ | [TASK-AUTH-002/task.md](TASK-AUTH-002/task.md) |
| TASK-PROTOCOL-006 | 接真实渠道实战——OpenAI Responses API 全流程首战（protocol-gen SOP 首个完整实战） | P1（协议层治理收口） | 待验收（官方 openapi.json v2.3.0 → protocol-gen 生成 31 params → 审查 text-chat → 迁移 068 落库 → 快照 10 行回归全绿） | ✅ | [TASK-PROTOCOL-006/task.md](TASK-PROTOCOL-006/task.md) |
| TASK-PROTOCOL-007 | 修复 openai_responses 参数落库形状（B-002：params 对象→数组，前端降级解除） | P0（新增模板致前端 syncCatalog 崩溃降级） | 待验收（069 UPDATE 落库 array 32/37；registry/golden 同步；页面显示 10 模板 + Responses 卡片） | ✅ | [TASK-PROTOCOL-007/task.md](TASK-PROTOCOL-007/task.md) |
| TASK-PROC-010 | 协议一致性快照门禁接入 CI（快照新鲜度 + 结构校验） | P1（协议层治理收口——把一致性检查固化为 CI 门禁） | 待验收（脚本 self-test 3 反例+3 正例全过；CI Documentation Check + preflight 门 0d 已挂载；快照加 migration 字段） | ✅ | [TASK-PROC-010/task.md](TASK-PROC-010/task.md) |
| TASK-CREATE-001 | 能力驱动的生成参数控件 schema | P1 | 待验收（✅ 代码侧已实现；L3 未做，无交付记录） | — | [TASK-CREATE-001-capability-driven-controls.md](TASK-CREATE-001-capability-driven-controls.md) |
| TASK-CREATE-002 | 智能创作 Composer 布局与结果主舞台 | P1 | 待验收（✅ 代码侧已实现；交付记录自认 L3 未做） | — | [TASK-CREATE-002-composer-layout.md](TASK-CREATE-002-composer-layout.md) |
| TASK-CREATE-003 | 结果元数据、参数复用与取消/重试 | P1 | 待验收（✅ 代码侧已实现；交付记录自认 L3 未做） | — | [TASK-CREATE-003-result-detail-reuse.md](TASK-CREATE-003-result-detail-reuse.md) |
| TASK-CREATE-004 | 草稿持久化（按工作台分桶） | P1 | 待验收（✅ 代码侧已实现；交付记录自认 L3 未做） | — | [TASK-CREATE-004-draft-persistence.md](TASK-CREATE-004-draft-persistence.md) |
| TASK-CREATE-005 | 风格库与镜头语言库接入提示词 | P2 | 待验收（✅ 代码侧已实现；交付记录自认 L3 未做） | — | [TASK-CREATE-005-style-lens-presets.md](TASK-CREATE-005-style-lens-presets.md) |
| TASK-CREATE-006 | `capability.aspectRatios` 显式声明（ADR 分片 6 · D3-B） | P1（分片台账 Priority 1） | 待验收（机制+前端数据示范+测试已交付；**开工核实证伪了契约/后端/迁移三项范围**，详见卡内「范围修正」） | ✅ | [TASK-CREATE-006/task.md](TASK-CREATE-006/task.md) |
| TASK-CREATE-010 | 参数三级披露 + 字段说明 + 表单/JSON 双视图（原误标 CREATE-006，已正名） | P1 | 待验收（✅ 代码侧已实现；ADR 分片 6 = 后端 `aspectRatios` 已归位为独立待办） | — | [TASK-CREATE-010-param-tiers-and-json-view.md](TASK-CREATE-010-param-tiers-and-json-view.md) |
| TASK-FIX-001 | 修复 project_characters 缺失建表迁移与 020 重复主键缺陷 | P0（阻塞级） | 已验收（e38b033 已合并；Docker 三类验证 2026-10-15） | ✅ | [TASK-FIX-001-project-characters-migration.md](TASK-FIX-001-project-characters-migration.md) |
| TASK-FIX-002 | 状态模型三处不一致的约束修复 | — | 已验收（✅ 已实现；三迁移 + 文档 + CHANGELOG 齐备，逐条对上其验收标准） | — | [TASK-FIX-002-status-model-alignment.md](TASK-FIX-002-status-model-alignment.md) |
| TASK-FIX-003 | 协议模板补齐 `pollPath`（异步轮询路径） | — | 已验收（✅ 已实现；UI 字段/校验/预览 + 迁移 029，4/4 验收标准命中） | — | [TASK-FIX-003-protocol-poll-path.md](TASK-FIX-003-protocol-poll-path.md) |
| TASK-FIX-004 | 任务中心 /tasks 崩溃修复（KIND_META 缺 kind=text，T13 验收缺口 1） | P0 | 已验收（PR #186 已合并，1d498cc） | — | [TASK-FIX-004-task-center-kind-crash.md](TASK-FIX-004-task-center-kind-crash.md) |
| TASK-FIX-005 | 创建页积分 NaN/undefined 兜底（T13 验收缺口 2） | P1 | 已验收（PR #186 已合并，1d498cc） | — | [TASK-FIX-005-credit-nan-display.md](TASK-FIX-005-credit-nan-display.md) |
| TASK-IA-001 | 模型中心/设置中心信息架构收敛重建（v14 P1：6 项导航实装+设置 6 区+用量唯一入口；Owner 2026-10-17 确认 2 决策） | P1（排期 v2 §3.3 第 2 波首位） | 待验收（设计稿 v14 评审通过；开发阶段） | ✅ | [TASK-IA-001/task.md](TASK-IA-001/task.md) |
| TASK-SETTINGS-P2 | 设置中心 P2 骨架：账号/工作区/数据 3 区实装+外观·创作密度+通知开关（v14 P2 分期；本地演示态，P3 显式禁用） | P2（v14 §五） | 待验收（设计稿 v15 评审通过；开发阶段） | ☐ | [TASK-SETTINGS-P2/task.md](TASK-SETTINGS-P2/task.md) |（PR [#222](https://github.com/quanjunqi/ai-video-shot-designer/pull/222)）
| TASK-SETTINGS-P3A | 工作区成员真实接入（BFF 代理+前端替换+演示态降级；P3 第一刀） | P3（v14 §五；真实账号体系第一步） | 待验收 | ☐ | [TASK-SETTINGS-P3A/task.md](TASK-SETTINGS-P3A/task.md) |
| TASK-MARKET-M2 | 模型中心「模型试跑」入口（真实 runModelTest，Admin+） | P1（v14 §2.2） | 已验收 | ✅ | [TASK-MARKET-M2/task.md](TASK-MARKET-M2/task.md) |
| TASK-MARKET-M1 | 模型广场真实化：三态来源标注与演示态引导（demo/server/offline） | P1（v14 §2.2/2.3） | 已验收 | ✅ | [TASK-MARKET-M1/task.md](TASK-MARKET-M1/task.md) |
| TASK-SETTINGS-P3B | 工作区信息真实化（信息卡名称/标识/创建时间；P3 第二刀） | P3（v14 §五；真实账号体系第二步） | 待验收 | ☐ | [TASK-SETTINGS-P3B/task.md](TASK-SETTINGS-P3B/task.md) |
| TASK-INFRA-001 | 迁移执行器引入版本跟踪与校验和 | P0（基建） | 已验收（d612122 已合并；Docker 8 类场景验证 2026-10-15） | ✅ | [TASK-INFRA-001-migration-runner.md](TASK-INFRA-001-migration-runner.md) |
| TASK-INFRA-002 | CI 按改动范围执行 | — | 待验收（✅ 判据 3/4/5/6 已实测；「8 条路径单测」实为手工命令） | — | [TASK-INFRA-002-ci-path-filtering.md](TASK-INFRA-002-ci-path-filtering.md) |
| TASK-INFRA-003 | worker 可靠性（重试 / 死信 / 并发闸门） | P0（排期第一批第 7 刀） | 已验收（PR #201 已合并，e5c710ab；8/8 验收标准） | ✅ | [TASK-INFRA-003/task.md](TASK-INFRA-003/task.md) |
| TASK-INFRA-004 | 把「渠道探测」抽成一份公共能力（B3a） | P1 | 已验收（PR #193 已合并；7/7 判据） | ✅ | [TASK-INFRA-004-probe-extraction.md](TASK-INFRA-004-probe-extraction.md) |
| TASK-INFRA-005 | P0 全链路集成验收（T13，dev-plan §9） | P0（M5 验收） | 已验收（判据 1/2/3/4 ✅；判据 5 依赖 AUTH-001 已建卡 P0，待开工） | — | [TASK-INFRA-005-p0-integration-acceptance.md](TASK-INFRA-005-p0-integration-acceptance.md) |
| TASK-INFRA-006 | T13 走查自动化（headless Chrome + 三角色切换 + 五站截图） | P0（T13 收官的使能项） | 待验收（10/10 判据全过：三角色导航/五站/抽屉/产物；脚本 `.github/scripts/t13-walkthrough.mjs` 实测 EXIT=0；反例停栈 EXIT=2；截图证据在 $TMPDIR/t13-walkthrough） | ✅ | [TASK-INFRA-006/task.md](TASK-INFRA-006/task.md) |
| TASK-MODEL-001 | T0 权威价格校准 | P0 | 已验收（PR #164 已合并） | — | [TASK-MODEL-001-price-calibration.md](TASK-MODEL-001-price-calibration.md) |
| TASK-MODEL-003 | T2-1 运营报表聚合查询 API | P0（A 轨 T2 第一刀） | 已验收（PR #166 已合并） | — | [TASK-MODEL-003-cost-stats-api.md](TASK-MODEL-003-cost-stats-api.md) |
| TASK-MODEL-004 | T2-2 成本看板页面 + 审计归因展示 | P0（A 轨 T2 第二刀） | 已验收（cb1ab7a 已合并） | — | [TASK-MODEL-004-cost-dashboard-page.md](TASK-MODEL-004-cost-dashboard-page.md) |
| TASK-MODEL-005 | T3 成本预算落地（budget_rules + 预扣/结算状态机） | P0（A 轨 M2） | 已验收（PR #181 已合并，314ec60） | ✅ | [TASK-MODEL-005-budget-rules.md](TASK-MODEL-005-budget-rules.md) |
| TASK-MODEL-006 | 供给单元池真实化（底座收尾 · dev-plan T5+T6+T12） | **P0（底座收尾——业务开发的前置）** | 进行中（数据/设计输入已齐；**第一刀「删 mock 渠道」受阻 B-003**：物理删除会连带删 56 条归档历史，已列三方案待 Owner 择一） | ✅ | [TASK-MODEL-006/task.md](TASK-MODEL-006/task.md) |
| TASK-MODEL-007 | 逻辑模型自动归并（同名跨渠道 → 同一分组） | P1（底座收尾的自动化补刀——对齐 VOZEB synchronizeLogicalModelsWithChannels 的机械劳动自动化） | 进行中（PR #210 已开，待 CI + Owner 合并） | ✅ | [TASK-MODEL-007/task.md](TASK-MODEL-007/task.md) |
| TASK-OBS-001 | 任务中心展示「请求参数 / 进度 / 产物」 | P1（排期 v2 §3.2 并行候选池） | 待验收（详情抽屉已交付；4 项证据不足如实列入未过项） | ✅ | [TASK-OBS-001/task.md](TASK-OBS-001/task.md) |
| TASK-OBS-002 | T11 渠道健康面板 + 三类最小告警 | P0（A 轨 M4） | 已验收（PR #183 已合并，97df90e9） | ✅ | [TASK-OBS-002-channel-health-panel.md](TASK-OBS-002-channel-health-panel.md) |
| TASK-OBS-003 | 异步任务耗时落库（V5c） | **P1（可观测性对最贵路径失明）** | 待验收（V5c 已转绿：20 通过 / 0 失败，EXIT=0；判据 1/2/3/6 通过，4/5 已如实修正） | ✅ | [TASK-OBS-003/task.md](TASK-OBS-003/task.md) |
| TASK-P2-001 | Phase 2.1 — 统一 Executor 接口定义 | P1 | 待验收（✅ executor.go 接口 + api_connector 在位；运行时行为未验） | — | [TASK-P2-001-executor-interface.md](TASK-P2-001-executor-interface.md) |
| TASK-PROC-001 | 规则流程治理：AC-009 UI 设计稿先行关卡 + 台账同步 | P1 | 已验收（PR #179 已合并） | — | [TASK-PROC-001-rule-governance.md](TASK-PROC-001-rule-governance.md) |
| TASK-PROC-002 | 开发日志机制落地（AC-010，审计可还原开发过程） | P1 | 已验收（PR #192 已合并） | ✅ | [TASK-PROC-002-devlog-mechanism.md](TASK-PROC-002-devlog-mechanism.md) |
| TASK-PROC-003 | 台账一致性校验门禁（AC-008/010/011 结构化合规） | P1（治理；排期 §5.5「验收闭环」的机制化） | 待验收（验收 14/14；门禁正例+10 反例全过） | ✅ | [TASK-PROC-003/task.md](TASK-PROC-003/task.md) |
| TASK-PROC-004 | 存量台账真实化（13 张 unknown 卡逐卡核实与状态回填） | P1（治理） | 待验收（核实 8/8；CREATE-006 编号裁定待 Owner 确认） | ✅ | [TASK-PROC-004/task.md](TASK-PROC-004/task.md) |
| TASK-PROC-005 | 后端文件行数自动门禁 + 债务棘轮（BE-SIZE-001 / BE-LAYER-002） | **P0（规范已漂移，根因是无门禁）** | 进行中（实测 5 文件 + 3 main.go 超标；尚未改码） | ✅ | [TASK-PROC-005/task.md](TASK-PROC-005/task.md) |
| TASK-PROC-006 | cmd 装配收敛 —— 三服务 cmd/server/main.go 降到 ≤50 行 | **P1（关闭 BE-LAYER-002 的机器化）** | 待验收（三 main.go 184/94/73 → 38/37/37；基线 12→9；整链 20 通过/0 失败；判据 7 部分满足已说明） | ✅ | [TASK-PROC-006/task.md](TASK-PROC-006/task.md) |
| TASK-PROC-007 | handlers 按域拆分（BE-SIZE-001 的四个 handler 文件） | **P1（拆掉最大的 4 个 handler 文件）** | 待验收（783/525/517/757 → 485/351/435/453；基线 12→5；整链 20/0；函数零丢失） | ✅ | [TASK-PROC-007/task.md](TASK-PROC-007/task.md) |
| TASK-PROC-008 | 清零文件行数基线（engine.go 孤立注释 + 4 个测试文件拆分） | **P1（清零基线 ⇒ BE-SIZE-001 全面阻断）** | 待验收（**基线清零 0 条**；engine 526→417；4 测试文件全拆；self-test 9/9；整链 20/0；并修正门禁自身缺陷） | ✅ | [TASK-PROC-008/task.md](TASK-PROC-008/task.md) |
| TASK-PROC-009 | 覆盖率门禁的三处可信度缺陷（盲区 / shell bug / 本地复现不了 CI） | **P1（门禁自身可信度）** | 待验收（三缺陷已修 + 又查出四个；门禁改 0/1/2 三态；6/7 达标 asset 判 2；含误报撤回） | ✅ | [TASK-PROC-009/task.md](TASK-PROC-009/task.md) |
| TASK-ROUTE-001 | 路由层表结构（逻辑模型 + 多渠道候选 + 租户策略） | — | 已验收（PR #145 已合并） | — | [TASK-ROUTE-001-routing-schema.md](TASK-ROUTE-001-routing-schema.md) |
| TASK-PROTOCOL-001 | requestTemplate 数据迁移（等价可迁移子集回填 + 判别标准固化） | P1（底座收尾的自动化补刀——对齐 VOZEB requestTemplate 形态；等价子集 comfyui 已回填） | 进行中（PR #211 已开，待 CI + Owner 合并） | ✅ | [TASK-PROTOCOL-001/task.md](TASK-PROTOCOL-001/task.md) |
| TASK-PROTOCOL-002 | 协议模板 capabilities 补齐（服务 MODEL-006 判据 4） | P1（底座收尾的自动化补刀——服务 TASK-MODEL-006 判据 4「能力声明覆盖」） | 进行中（PR #212 已开，待 CI + Owner 合并） | ✅ | [TASK-PROTOCOL-002/task.md](TASK-PROTOCOL-002/task.md) |
| TASK-PROTOCOL-003 | 协议模板生成器（OpenAPI 规范 → 协议定义，确定性生成） | P1（协议层自动化补刀——VOZEB 三件套之三） | 进行中（PR #213 已开，待 CI + Owner 合并） | ✅ | [TASK-PROTOCOL-003/task.md](TASK-PROTOCOL-003/task.md) |
| TASK-PROTOCOL-004 | 协议定义三方一致性自检（注册表 ↔ DB ↔ 能力键词表） | P1（协议层治理收口——把 openai_video 漂移升级为自动门禁） | 进行中（PR #214 已开，待 CI + Owner 合并） | ✅ | [TASK-PROTOCOL-004/task.md](TASK-PROTOCOL-004/task.md) |
| TASK-PROTOCOL-005 | 注册表补 openai_video canonical 定义（修复漂移） | P1（协议层治理收口——修复 TASK-PROTOCOL-004 检出的漂移） | 进行中（PR #215 已开，待 CI + Owner 合并） | ✅ | [TASK-PROTOCOL-005/task.md](TASK-PROTOCOL-005/task.md) |
| TASK-ROUTE-002 | 逻辑模型与候选绑定 API（production 服务） | — | 已验收（PR #145 已合并） | — | [TASK-ROUTE-002-logical-models-api.md](TASK-ROUTE-002-logical-models-api.md) |
| TASK-ROUTE-003 | T4 单元熔断三件套（channel_health + 错误码分类 + 多副本共享） | P0（A 轨 M2） | 已验收（PR #177 已合并） | — | [TASK-ROUTE-003-circuit-breaker.md](TASK-ROUTE-003-circuit-breaker.md) |
| TASK-SEC-001 | 模型网关出站 SSRF 防护 | P0（阶段1 第1项） | 已验收（PR #195 已合并，0b06a8d；8/8 验收标准） | ✅ | [TASK-SEC-001/task.md](TASK-SEC-001/task.md) |
| TASK-SEC-002 | 配额与限流（QPS 令牌桶 + 日/月成本上限） | P0（排期第一批第 6 刀） | 已验收（PR #199 已合并，a5fe704；10/10 验收标准） | ✅ | [TASK-SEC-002/task.md](TASK-SEC-002/task.md) |
| TASK-SEC-003 | auth_type 增加 `token`（无前缀 Authorization） | — | 待验收（✅ 代码核实通过；缺单测/真库实测） | — | [TASK-SEC-003-auth-type-token.md](TASK-SEC-003-auth-type-token.md) |
| TASK-SEC-004 | 鉴权改数据驱动（authHeader + authPrefix） | — | 待验收（✅ 代码核实通过；卡片要求的单测+真库集成未执行） | — | [TASK-SEC-004-auth-header-prefix.md](TASK-SEC-004-auth-header-prefix.md) |
| TASK-SUPPLY-001 | ① 算力接入（设置中心）实施计划 | — | 已验收（供给池各 PR 已合并） | — | [TASK-SUPPLY-001-supply-access-plan-2026-10-11.md](TASK-SUPPLY-001-supply-access-plan-2026-10-11.md) |
| TASK-UI-001 | UI 组件与设计 token 清单（专业级 · 可成长） | P1 | 已验收（**交付段**；维护段转 CI 门禁）——v2 §3.3① 判据机器验证通过：`ui:check` 绿 / catalog 42 组件 == 磁盘 42 / 注记 42 / demo 42 | ✅ | [TASK-UI-001-component-inventory.md](TASK-UI-001-component-inventory.md) |
| TASK-UI-002 | 组件库展示页受众分离改版（产品/设计可用） | P1 | 已验收（**交付段**；维护段转 CI 门禁）——v2 §3.3① 判据机器验证通过：`ui:check` 绿 / catalog 42 组件 == 磁盘 42 / 注记 42 / demo 42 | ✅ | [TASK-UI-002-ui-kit-redesign.md](TASK-UI-002-ui-kit-redesign.md) |
| TASK-UI-003 | 收敛字号离散步长（建立小字号尺度 token + 加门禁） | P2（不与功能开发抢道；但「加门禁」这一刀建议尽早，先止血） | 已验收（PR #175 已合并；V-003b 门禁 + 989 处收敛） | ✅ | [TASK-UI-003-text-scale-convergence.md](TASK-UI-003-text-scale-convergence.md) |
| TASK-UI-004 | 死代码口径修正 + 零引用组件裁剪 | P2 | 已验收（PR #176 已合并；组件 55 → 42） | ✅ | [TASK-UI-004-dead-code-triage.md](TASK-UI-004-dead-code-triage.md) |
| TASK-EXEC-001 | execution→catalog 透传 X-Actor-Role（修复真实调用 403） | P1（真实调用链路打通） | 待验收 | ✅ | [TASK-EXEC-001/task.md](TASK-EXEC-001/task.md) |

## 现状（自动统计，供 Owner 看缺口）

- 任务卡：**44** 张（含 1 张 PLAN）；写明 **优先级** 34 张、**状态** 31 张。
- 任务卡：**45** 张（含 1 张 PLAN）；写明 **优先级** 35 张、**状态** 43 张。
- 已验收（29）：MODEL-001/003/004/005、AUDIT-001/002、ROUTE-001/002/003、ASSET-001、SUPPLY-001、OBS-002、PROC-001/002、INFRA-001/003/004/005（T13 验收）、FIX-001/004/005、SEC-001/002、UI-001~004、**FIX-002/003**（代码/规则均已合并 develop）。
- 待验收（13）：**AUTH-001**（判据 6 Owner 真机三角色走查 = T13 唯一未闭合项，见 `docs/how-to/t13-walkthrough-guide.md`）、**PROC-003**（台账校验门禁 14/14）、**PROC-004**（存量台账真实化 8/8）、**OBS-001**（详情抽屉）、**SEC-003/004**、**P2-001**、**INFRA-002**、**CREATE-001~005**（后 9 张均为**代码已实现、待正式验收**，各自残留项见 TASK-PROC-004 devlog）。
- 进行中（1）：**IA-001（设计稿 v1 待 Owner 评审，停在 AC-009 关卡）**。
- ✅ **UI-001/UI-002 已按 v2 §3.3① 拆分闭合**：「交付段」判据机器验证通过（`ui:check` 绿 / catalog 42 组件 == 磁盘 42 / 注记 42 / demo 42）→ 记已验收；「维护段」（新增组件必须同步清单）已由 CI `ui:check` 步骤长期强制，**不再占用卡片状态**。⇒ **CREATE 系列的组件基座依赖已解除**。
- 待开工（0）：———缺口已用真库量化（逻辑模型仅 2 个冒烟行 / 入池仅 3 行且 1 行 providerModel 为空 / 池原料仅覆盖 1 个渠道 / 能力声明 2-8）；**数据部分待 Owner 提供真实口径**。——把「一场走查闭合 4 条判据」从人工手点变成一条命令；前提（系统 Chrome 无头可用、栈可起、身份来自 localStorage）已实测核实。
- **仍未填写状态（1）**：`PLAN-a-and-adr008-2026-10-10`（文档类，非任务，不适用）。
- ✅ **CREATE-006 编号冲突已按 ADR 分片表裁定并正名（2026-10-15）**：平铺卡重编号为 **`TASK-CREATE-010`**（内容不变，记待验收）；**ADR 分片 6 = 后端 `capability.aspectRatios` 归位为独立待办**，列入 `plans/` 分片待办台账。
- 🆕 **真实待办源**：**`plans/2026-10-15-adr-shard-backlog.md`**（ADR 分片 6~13，2026-10-15 核实发现台账"未排期卡"多为已实现，故改用分片表定待办范围）。
- 排期唯一事实源：**`docs/product/task-queue-plan-v3-2026-10-17.md`**（**§2 全景视图：所有线在一张表上** + 波次 + 人工动作单列 + 完成度 + 阻塞登记 + 防重演约束）。
  v2（`task-queue-plan-v2-2026-10-15.md`）与 v1（`task-queue-plan-2026-10-15.md`）已被取代，保留为历史证据。
  > **v3 的根本修正**：v2 只登记波次，而**底座线（MODEL-006）与工程线（PROC-005~009）都在波次之外** ⇒
  > Owner 在排期上看不到它们，产生「一直在动，但不知道在动什么」。v3 §2 全景视图 + §8 约束 9「隐形线禁令」
  > 就是为消除这个盲区：**任何消耗 ≥ 1 个工作日的工作，必须出现在 §2 的某一行**。
  > v3 另登记 **B-001（栈比代码旧 → 走查前必须重建）** 与 **B-002（前端 Vite 只绑 IPv6，须用 `localhost:5173`）**。
- **⚠️ 存量卡大面积"已实现未闭环"已核实并回填（2026-10-15）**：13 张原 `unknown` 卡逐卡核实，结果为 2 张已验收 + 10 张转为待验收 + 1 张编号冲突暂停。**排期不应再把这些卡读作"待开发"**，见 v2 §1.4。
- **待人工动作（v2 §3.1 第 0 波）**：① 合并①→⑥ 六个 PR ② **一场走查闭合 4 条判据**（AUTH-001 判据 6 + INFRA-005 判据 1/4/5）③ **IA-001 设计稿评审**（设计稿 §7 五项勾选表）⑤ 开工 INFRA-006（T13 走查自动化）④ **确认 CREATE-006 编号裁定**（TASK-PROC-004）。
- 验收清单：**26** 个（约定每卡一个；缺口 = 「验收清单」列为 `—` 的行；**未开工的卡在开工前产出**）。
- 开发日志：**12 个任务**（24 个文件，AC-010/AC-011 启用后新开卡；存量平铺卡待迁移）。
- 台账一致性由 `.github/scripts/check-task-ledger.sh` 机器校验（CI Documentation Check + 本地 preflight 门 0b），`--self-test` 可验证门禁有效性。
- 验收留痕机制自 `TASK-UI-001` 起启用。
| TASK-MARKET-M3 | 模型中心数据源真实化（广场/目录接 server） | P1 | 已验收 | ✅ | [TASK-MARKET-M3/task.md](TASK-MARKET-M3/task.md) |
| TASK-MARKET-M4 | 图片试跑 async 支持（试跑分流 RunAsync） | P1 | 已验收 | [#237](https://github.com/quanjunqi/ai-video-shot-designer/pull/237) | [TASK-MARKET-M4/task.md](TASK-MARKET-M4/task.md) |
| TASK-MARKET-M5 | 模型目录能力归属服务端化 | P1 | 已验收 | [#239](https://github.com/quanjunqi/ai-video-shot-designer/pull/239) | [TASK-MARKET-M5/task.md](TASK-MARKET-M5/task.md) |
| TASK-MARKET-M6 | 模型广场真实详情专业化 | P1 | 已验收 | [#241](https://github.com/quanjunqi/ai-video-shot-designer/pull/241) | [TASK-MARKET-M6/task.md](TASK-MARKET-M6/task.md) |
| TASK-MARKET-M7 | 模型价格展示链路打通（独立价格列映射） | P1 | 已验收 | [#244](https://github.com/quanjunqi/ai-video-shot-designer/pull/244) | [TASK-MARKET-M7/task.md](TASK-MARKET-M7/task.md) |
| TASK-MARKET-M9 | 创作流默认模型消费修复（广场设默认生效） | P1 | 已验收 | [#248](https://github.com/quanjunqi/ai-video-shot-designer/pull/248) | [TASK-MARKET-M9/task.md](TASK-MARKET-M9/task.md) |
| TASK-MARKET-M8 | 撤销模型目录页，启停归位模型广场 | P1 | 已验收 | [#246](https://github.com/quanjunqi/ai-video-shot-designer/pull/246) | [TASK-MARKET-M8/task.md](TASK-MARKET-M8/task.md) |
| TASK-MARKET-M10 | 试跑结果图片渲染（output. 前缀抽取修复） | P1 | 已验收 | [#250](https://github.com/quanjunqi/ai-video-shot-designer/pull/250) | [TASK-MARKET-M10/task.md](TASK-MARKET-M10/task.md) |
| TASK-MARKET-M11 | 创作流真实消费修复（payload modelId/runtime 失配） | P1 | 已验收 | [#252](https://github.com/quanjunqi/ai-video-shot-designer/pull/252) | [TASK-MARKET-M11/task.md](TASK-MARKET-M11/task.md) |
| TASK-MARKET-M12 | 任务中心产物回显（成功任务直接展示生成图） | P1 | 已验收 | [#254](https://github.com/quanjunqi/ai-video-shot-designer/pull/254) | [TASK-MARKET-M12/task.md](TASK-MARKET-M12/task.md) |
| TASK-MARKET-M13 | 修复任务中心新格式任务产物缩略图不显示（result_payload 嵌套层） | P1 | 已验收 | [#265](https://github.com/quanjunqi/ai-video-shot-designer/pull/265) | [TASK-MARKET-M13/task.md](TASK-MARKET-M13/task.md) |

SPACE72（TASK-FLOW-002）：开拍图提交unknown、无图可验；URL参考配置已修、OSS签名读写与定向回归通过，原任务不重发。见[报告](../../docs/design/new-script-rain-v9/space72-report.md)。

SPACE72新增授权验证（TASK-FLOW-002）：5 URL提交交付成功；实图左右手/肩与构图未过，未采纳/视频0，原unknown保留。见[报告](../../docs/design/new-script-rain-v9/space72-report.md)。

SPACE73（TASK-FLOW-002）：两次真实图对照；单原图定向修订改对伞手，包残留/尺度未过；参考和交付SHA通过，未采纳/视频0。见[报告](../../docs/design/new-script-rain-v9/space73-report.md)。

SPACE74（TASK-FLOW-002）：区域标注清包局部通过，原包络修订未过；3次URL与交付SHA核对，保留中间候选，未生产采纳/视频0。见[报告](../../docs/design/new-script-rain-v9/space74-report.md)。

SPACE75（TASK-FLOW-002）：24份编辑协议/实际配置核实，未声明蒙版或几何硬控；PSD ZIP分层需独立接入，方案已写，0收费调用/未实现。见[报告](../../docs/design/new-script-rain-v9/space75-report.md)。

SPACE76（TASK-FLOW-002）：分镜局部修订/候选对比原型待评审；12项DOM检查通过，视觉实看未完成，0模型调用/未改正式UI。见[方案](../../docs/design/new-script-rain-v9/space76-review.md)。

SPACE77（TASK-FLOW-002）：局部修订/候选选择已接入4300；真实2URL交付、选版/恢复旧版回读、gate0/0及57定向通过。图像清包未过，不采纳/视频0。见[报告](../../docs/design/new-script-rain-v9/space77-report.md)。

SPACE78（TASK-FLOW-002）：上传标注黑框根因已修，29回归/gate0/0/4300通过；单变量调用上游失败无图，未重发，质量待验。见[报告](../../docs/design/new-script-rain-v9/space78-report.md)。

SPACE79（TASK-FLOW-002）：修复素材库卷槽耗尽导致上传500；新图清包局部改善，已选为测试镜待审；双compose/旧SHA/实际上传/选版回读通过，原15/22不变。见[报告](../../docs/design/new-script-rain-v9/space79-report.md)。

SPACE80（TASK-FLOW-002）：SPACE80修复收尾光轴与原文场次说明同步；74定向回归、gate0/0、build及4300新bundle/旧待审选版通过。两次图片上游failed，无新图；S2第二批一次恢复仍误读已有前镜证据，停止第三批，方案/媒体未过，原15/22不变。见[报告](../../docs/design/new-script-rain-v9/space80-report.md)。

SPACE81（TASK-FLOW-002）：SPACE81引用组改为直接展开及全局编号对照，修复同样本前镜证据漏读误拒；当前候选5批101声明正式文字复核通过。81定向回归、gate0/0、build与4300新bundle/原待审图回读通过；媒体/切点未验、正式未采纳，原15/22不变。见[报告](../../docs/design/new-script-rain-v9/space81-report.md)。

SPACE82（TASK-FLOW-002）：SPACE82真实单人修订审计1272成功：顾遥中心32.3%→40.5%（条件目标42.9%），人物高78.8%→74.7%（目标59.3%），横向局部改善、尺寸仍未达标；单包/空手/唐叔右手合伞与画风保留。选作测试镜v4待审并刷新回读，无结束图/构图/切点审批；正式媒体未过，原15/22不变。见[报告](../../docs/design/new-script-rain-v9/space82-report.md)。

SPACE83（TASK-FLOW-002）：SPACE83单人尺度实图审计1273成功，顾遥高度74.7%→61.3%接近59.3%条件目标、中心40.7%保持；已选v5待审并刷新回读。放大发现近侧右臂后的可疑包状轮廓在SPACE82亦存在，纠正上一轮单包已保住的过早判断，单包未过。整体/门结构/切点/视频未过，原15/22不变。见[报告](../../docs/design/new-script-rain-v9/space83-report.md)。

SPACE84（TASK-FLOW-002）：SPACE84真实局部清包审计1274成功，但近侧右臂后灰色轮廓仍在，效果未通过；保留v5，v6仅历史候选。人物比例/空手/右手伞总体保留；停止同类文字清包重复试拍，先补清楚包体及佩戴参考。正式15/22不变，视频0。见[报告](../../docs/design/new-script-rain-v9/space84-report.md)。

SPACE85（TASK-FLOW-002）：SPACE85完成2次真实人物佩戴参考调用：首图错误换到近侧右肩已拒绝；纠正图近侧包体移除、远侧左肩单包关系清楚，可作下一轮参考候选。正式资产中两候选均保存，未替换人物母版，诊断分镜仍v5，未测试对分镜传递。审计1275/1276；正式15/22不变，视频0。见[报告](../../docs/design/new-script-rain-v9/space85-report.md)。

SPACE86（TASK-FLOW-002）：SPACE86双参考修图方案已准备，v5选版及两参考SHA服务端/本地核对通过；自动审批拒绝含模型提交的组合命令，仅返回blocked by policy，未提交模型、0新费用/0图/0视频。旧v5与历史未变，正式15/22不变。见[报告](../../docs/design/new-script-rain-v9/space86-report.md)。

SPACE86恢复结果（TASK-FLOW-002）：SPACE86恢复后1次双参考图片真实完成，审计1277成功；近臂灰色轮廓未清除且腰带细节漂移，候选拒绝，v5及6版历史未变。参考正确不保证局部编辑，正式15/22不变、视频0。见[报告](../../docs/design/new-script-rain-v9/space86-report.md)。

SPACE87（TASK-FLOW-002）：三图审计1278–1280成功，角色与道具分离后的双参考得到单左肩包、无原近侧残留；目标躯干侧身及远侧遮挡仍未过，仅保资产候选。SHA及v5/六版历史回读通过，15/22不变，视频0。见[报告](../../docs/design/new-script-rain-v9/space87-report.md)。

SPACE87朝向补验（TASK-FLOW-002）：强化文字朝左拒绝；原对照TLS未发送证据已保存，新增替代图保朝右但包换近侧肩，仍拒绝。审计1281–1283与两组SHA/v5/六版历史回读通过，15/22不变、视频0。见[报告](../../docs/design/new-script-rain-v9/space87-report.md)。

SPACE88（TASK-FLOW-002）：单参考仍换到近侧肩，候选拒绝；原任务恢复交付、审计1284及SHA/参考/v5/六版历史通过。停止同类文字重试，15/22不变、视频0。见[报告](../../docs/design/new-script-rain-v9/space88-report.md)。

SPACE89（TASK-FLOW-002）：离线分层探针25测试及CLI双层夹具SHA通过；尚未接真实ZIP交付/隔离解析/实体绑定，新增模型调用0，佩戴仍未过、15/22不变。见[报告](../../docs/design/new-script-rain-v9/space89-report.md)。

SPACE90（TASK-FLOW-002）：分层ZIP交付、隔离夹具与四服务本地部署通过；未启用候选已存，真实基础测试审计入口待接，作品未验、15/22不变。

SPACE91（TASK-FLOW-002）：SPACE91真实ZIP交付与双PSD隔离解析通过；旧单PSD限制导致误拒已修。1次生成、2次受审计原交付恢复，attempt_count=1。包体/肩带同层且上衣残留肩带，佩戴及生产未过；v5/六版、15/22不变，视频0。见[报告](../../docs/design/new-script-rain-v9/space91-report.md)。

SPACE92（TASK-FLOW-002）：SPACE92重新实看并只读复核已有无包角色及独立灰帆布包，衣领无绕颈灰带；两图SHA/来源资产版本/任务/审计通过。明确角色、道具、逐镜佩戴分工，组合图不反写角色基线；无新增调用，v5/六版与15/22不变。见[报告](../../docs/design/new-script-rain-v9/space92-report.md)。

SPACE93（TASK-FLOW-002）：SPACE93两次真实图片完成：无包朝右人物的领口/肩线/空手及无带实看可作诊断；与独立灰帆布包组合后仍落在近侧肩，拒绝采纳。审计1292/1293、实际参考/提示词/媒体SHA通过；两旧源、v5/六版及15/22不变，视频0。见[报告](../../docs/design/new-script-rain-v9/space93-report.md)。

SPACE95（TASK-FLOW-002）：参考方案已接入本地工作台；构图确认、可选材质与共用请求预览完成，51 Node+845 Vitest、gate 0/0、构建/清单及320/375窄屏验证通过；未新增模型调用，正式15/22不变。证据：`docs/design/new-script-rain-v9/space95-report.md`。

SPACE94补完复核（TASK-FLOW-002）：SPACE94原交付补完实图复核：衣领、单包、空手及远侧遮挡方向改善；隐藏肩带连接与包体大部分遮挡未验收，仅保诊断候选。原任务审计1294、实际双参考及输入输出SHA复核通过；本次新增调用0，v5/六版、15/22不变。不是SPACE95新UI真实调用验收。见[报告](../../docs/design/new-script-rain-v9/space94-report.md)。

SPACE96（TASK-FLOW-002）：SPACE96已按用户要求新增1次图片生成，任务job_5acf649aa081220041f465ad、审计1295 success；干净人物和独立包双参考，未使用旧组合图。实图肩带仍在近侧肩，未满足远侧本人左肩要求，不采纳。输入输出SHA/实际提示词/参考顺序及v5六版历史回读通过，视频0、15/22不变，实际费用未知。见[报告](../../docs/design/new-script-rain-v9/space96-report.md)。

SPACE97（TASK-FLOW-002）：SPACE97新增1次图片调用，实际提示词仅本人左肩肩峰/左胯，无相机近远或遮挡比例；同一干净人物及独立灰包。新图仍有近侧肩带，肩侧未通过，不采纳。单包/空手/正常衣领可见，不能代替佩戴验收。实际参考、提示词、审计及输入输出SHA回读通过，v5六版与15/22不变，视频0，实际费用未知。见[报告](../../docs/design/new-script-rain-v9/space97-report.md)。

SPACE98（TASK-FLOW-002）：SPACE98穿戴位置评审草图完成：原姿态定位及正面人体左右关系，源SHA核对通过；用户评审待定，模型调用0，正式15/22不变。 [证据](../../docs/design/new-script-rain-v9/space98-report.md)。

SPACE98 v2 (TASK-FLOW-002): SPACE98 v2: corrected user-rejected outside-arm placement. Bag sits between same-side arm and torso; arm occludes bag. Review pending; zero model calls; 15/22 unchanged. [Evidence](../../docs/design/new-script-rain-v9/space98-report.md).

SPACE100 (TASK-FLOW-002): SPACE100: one real image delivered with user-selected schematic as reference 3; character, bag, prompt and ratio unchanged. Collar, single bag and empty hands visible; arm overlaps bag, but near-side shoulder remains wrong. Rejected, no adoption. Actual references, input/output SHA and success audit verified; v5/six versions and 15/22 unchanged. SPACE99 delivery unknown, not retried. Video calls 0; actual cost unknown. [Evidence](../../docs/design/new-script-rain-v9/space100-report.md).

| 2026-12-17-wearing-reference | Front wearing reference validation | P1 | 待验收 | [5/5 diagnostic checks; visual partial](2026-12-17-wearing-reference/acceptance.md) | [task](2026-12-17-wearing-reference/task.md) |

| 2026-12-17-new-script-e2e | 新剧本完整流程验证 | P1 | 进行中 | 0/6 | [2026-12-17-new-script-e2e/task.md](2026-12-17-new-script-e2e/task.md) |
