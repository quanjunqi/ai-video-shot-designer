# 去网关迁移方案：本仓库收敛为 AI 应用服务（工作台）

> 决策依据：ADR-011（`docs/adr/app-service-remove-model-gateway.md`，状态：提议）。
> 本文是可执行清单，按阶段落地；**任何阶段都以「先增后删、可回滚」为前提**。
> 现状基线：`develop` @ `4780112`（2026-11-24 盘点）。

## 1. 目标边界

改完之后的业务架构图见 [去网关后的业务架构](app-service-after-model-center.md)（含容器视图与生成链路时序）。

```
┌─────────────── 本仓库：AI 应用服务（AI 工作台） ───────────────┐
│ 漫剧工坊 / 无限画布 / 智能创作 / 资产 / 任务中心 / 工作区成员    │
│        └── modelcenter client（新）──┐                          │
└──────────────────────────────────────┼──────────────────────────┘
                                       │ Bearer Key + /internal/ai/v1
                              模型中心（D:\ai-worker，独立部署）
                              渠道 · 上游凭证 · 协议 · 模型 · 路由 · 审计 · 成本 · 健康
```

| 能力 | 归属 | 本仓库处置 |
|---|---|---|
| 模型目录/能力约束 | 模型中心 | 只读投影（模型库） |
| 渠道、上游凭证、协议模板 | 模型中心 | 删除 |
| 逻辑模型路由、失败切换、熔断 | 模型中心 | 删除 |
| 加价、成本、用量、审计 | 模型中心 | 删除 |
| 健康探针、告警、配额、预算 | 模型中心 | 删除 |
| Job/Task 编排、产物转存 | 应用 | 保留（执行目标改为模型中心 task） |
| 项目/剧集/分镜/角色/资产/规则 | 应用 | 不变 |

## 2. 现状盘点

### 2.1 后端（Go，按网关归属分类）

| 服务 | 包 | 行数 | 网关归属 | 处置 |
|---|---|---|---|---|
| execution | `internal/engine` | 3,569 | 直连上游：模板装配、鉴权、异步轮询、结果映射 | 删除（文本/图切换后） |
| execution | `internal/audit` | 2,156 | 审计/成本台账 | 删除 |
| execution | `internal/catalog` | 952 | 模型目录快照 + 路由解析 | 删除 |
| execution | `internal/alert` | 742 | 健康告警 | 删除 |
| execution | `internal/budget` | 711 | 预算规则与占用 | 删除 |
| execution | `internal/breaker` | 680 | 熔断 | 删除 |
| execution | `internal/probe` | 659 | 渠道连通探测 | 删除 |
| execution | `internal/quota` | 357 | 配额 | 删除 |
| execution | `internal/reconcile` | 252 | 成本对账 | 删除 |
| execution | `internal/creds` | 233 | 取上游凭证明文 | 删除 |
| execution | `internal/provider` | 209 | Provider 适配器注册 | 删除 |
| execution | `internal/job` | 1,076 | 任务/尝试 | **保留**（执行目标改造） |
| execution | `internal/worker` | 684 | 执行 worker | **改造** |
| execution | `internal/artifact` | 527 | 产物转存到 asset | **保留** |
| execution | `internal/mapping` | 387 | 结果字段映射 | **保留（简化）** |
| execution | `internal/httpapi` | 3,136 | 任务 API + 审计/健康/探针/告警 | **拆分** |
| production | `internal/catalog` | 6,368 | 目录、协议模板、渠道同步、路由、加价 | 删除 |
| production | `internal/protocolgen` | 802 | 协议模板生成 | 删除 |
| production | `internal/protocolaudit` | 247 | 协议审计 | 删除 |
| production | `internal/{project,episode,episodeasset,projectcharacter,intent,ruletemplate}` | 3,059 | 产品域 | 不变 |
| workspace | `internal/*`（含 credentials/channels/routing/budget） | 2,027 | 一半网关控制面 | **拆分** |
| web-bff | `internal/httpserver`（audit/channels/catalog/credentials/budget 代理） | 3,602 中约 1,400 | 网关代理 | 删除代理 |
| asset / outbox-relay | — | 1,538 / 698 | 产品域 | 不变 |

合计待删约 **2.2 万行 Go**（engine/audit/catalog/alert/budget/breaker/probe/quota/reconcile/creds/provider + production 目录 + workspace 控制面 + BFF 代理）。

### 2.2 数据库

| 库 | 表 | 处置 |
|---|---|---|
| execution | `jobs`、`job_attempts` | 保留 |
| execution | `gateway_audit_logs`、`channel_health`、`budget_holds`、`alert_config`、`price_calibration_logs` | 停止写入 → P3 新增 drop 迁移 |
| production | `projects`、`episodes`、`episode_assets`、`project_characters`、`rule_templates`、`generation_intents`、`project_creation_requests`、`outbox_events` | 保留 |
| production | `model_catalog`、`model_catalog_versions`、`model_channels`、`channel_models`、`channel_model_syncs`、`protocol_templates`、`logical_models`、`markup_type_defaults`、`source_versions` | 停止写入 → drop |
| workspace | `workspaces`、`workspace_members` | 保留 |
| workspace | `channel_credentials`、`user_channels`、`workspace_routing_policies`、`budget_rules` | drop |
| workspace | **新增** `model_gateway_access`（工作区 → 模型中心 Key，加密存储、只存密文与指纹） | 新增迁移 |

约束：`001`~`069`、`000001`~`018` 均**只增不改**；删除一律走新迁移（`070_*`、`019_*`）。

### 2.3 BFF 路由

| 处置 | 路由 |
|---|---|
| 删除 | `/api/v1/audit/logs`、`/api/v1/audit/export`、`/api/v1/audit/stats`、`/api/v1/audit/stats/trend`、`/api/v1/audit/health`、`/api/v1/alerts/config` |
| 删除 | `/api/v1/channels/`、`POST /api/v1/channels/{id}/sync` |
| 删除 | `/api/v1/catalog`、`/api/v1/catalog/{id}/capabilities`、`/api/v1/catalog/models`（写） |
| 删除 | `/api/v1/logical-models` |
| 删除 | `/api/v1/workspace/credentials`、`/api/v1/workspace/channels`、`/api/v1/workspace/budget` |
| 保留 | `/api/v1/comic-projects`、`/api/v1/assets`、`/api/v1/tasks`、`/api/v1/generation-intents`、`/api/v1/rule-templates`、`/api/v1/workspace`、`/api/v1/workspace/members`、`/api/v1/me` |
| 保留 | `POST /api/v1/generate`（内部实现改走模型中心） |
| 不新增 | ~~`GET /api/v1/models`、`GET /api/v1/models/{code}`~~ —— **已取消**（Owner 2026-11-24：工作台不需要知道模型）。本仓不提供任何模型清单/能力/参数/价格接口，应用只按能力调用统一内部接口 |

### 2.4 前端

| 文件 | 行数 | 处置 |
|---|---|---|
| `pages/ModelChannels.tsx` | 259 | 删除 |
| `pages/ModelCosts.tsx` | 258 | 删除 |
| `pages/ModelAudit.tsx` | 266 | 删除 |
| `pages/ModelHealth.tsx` | 336 | 删除 |
| `pages/ModelMarket.tsx` | 152 | 删除（不改成「模型库」：工作台不展示模型） |
| `features/models/*`（含 `ModelDetailSheet` 293、`modelPrice.ts`） | 500 | 整体删除 |
| `features/model-center/*`（导航/壳） | 128 | 整体删除 |
| `pages/ModelChannels.tsx` 之外的 18 个相关测试 | — | 与删除页同步删除，不重写「模型库」测试 |

保留：`features/comic`、`features/genworkbench`、`features/canvas`、`features/rules`、`features/tasks`、`features/settings`（去 Budget 段）。

## 3. 关键设计

### 3.1 模型中心客户端（新增 `services/execution/internal/modelcenter`）

- **不读模型目录**：应用不调用 `GET /internal/ai/v1/models`，也不把 `input_schema/constraints/features` 透给前端。模型的差异由模型中心归一化，应用只认自己的能力（文/图/视频）。
- `POST /internal/ai/v1/images`（文生图/图生图）、`POST /internal/ai/v1/chat`（文本；SSE 支持情况待确认）。
- `GET /internal/ai/v1/tasks/{id}`、`POST /internal/ai/v1/tasks/{id}/cancel`、`GET /internal/ai/v1/files/{id}`、`GET /internal/ai/v1/files/{id}/download`。
- 鉴权：`Authorization: Bearer <key>`；每个工作区一条 Key，存 `workspace.model_gateway_access`（加密，沿用 `WORKSPACE_CRED_KEY` 信封）。
- **唯一的模型标识从哪来**：模型中心当前契约要求请求体带 `model_code`（Key 也按模型授权），所以应用侧只能保留一张「能力 → 模型标识」的部署配置（env，例如 `MODEL_GATEWAY_IMAGE_MODEL_CODE`），**只用于发请求，不出现在任何页面、不下发给前端**。若模型中心后续支持按能力路由（请求不带 `model_code`），这张表整块删除即可。

### 3.2 任务模型

- `jobs` 保留：`id / workspace / actor / intent / status / started_at / finished_at / model_code / request_id`。
- 新增列（新迁移）：`gateway_task_id`、`gateway_file_ids`，用于回查模型中心任务与产物。
- `job_attempts` 从「渠道尝试」改为「网关请求尝试」，`channel_id` 列下线。
- 应用的任务中心仍然展示自己的任务，状态由模型中心回填（轮询或按需拉取）。

### 3.3 能力缺口与过渡

模型中心 R1 覆盖：`chat.text`、`image.text_to_image`、`image.image_to_image`。
**未覆盖**：视频（MiniMax / OpenAI video 模板）、ComfyUI 工作流、原生异步视频、多输出。

因此切换分两条腿：

- 文本 + 图片：P1 直接切模型中心。
- **视频：保留 `legacy 直连执行器`**（engine 中 video 部分抽成独立包 `internal/legacyupstream`），配置只走 env（`LEGACY_UPSTREAM_*`），不提供任何渠道/凭据 UI；待模型中心补齐视频后连同包一起删除。
- **无限画布：下线**（Owner 2026-11-24 决定）。画布依赖 ComfyUI 节点编排，模型中心未覆盖，故移除页面、路由、store 与 `features/canvas`，不保留占位。

这也意味着 **P3 的「物理删除 engine」必须等到模型中心支持视频**，否则视频创作会断。

## 4. 阶段计划

### P0 骨架（只增，1~2 天）

1. 新增 `modelcenter` 客户端（含契约常量、错误码映射、单测 + httptest）。
2. workspace 新增 `model_gateway_access` 迁移 + 写入/读取 API（仅内部）。
3. ~~BFF 新增 `GET /api/v1/models`、`/api/v1/models/{code}` 代理~~ —— **取消**（工作台不需要知道模型，不给前端开模型清单）。
4. env：`MODEL_GATEWAY_BASE_URL`（工作区 Key 存库，不进 env）。
验收：`go build/vet/test` 全绿；不新增对外接口、不影响现网。

### P1 执行面切换（文本/图片，2~3 天）

1. `worker` 增加开关 `EXECUTION_UPSTREAM=legacy|modelcenter`（默认 legacy）。
2. modelcenter 分支：按「能力 → 模型标识」的部署配置取 `model_code` → 提交 → 轮询 → 落 `gateway_task_id` → `artifact` 转存 → 终态。`model_code` 只是发请求用的参数，不回显给前端。
3. 双跑对照：同一 prompt 分别走两路，比对文件数、用量、终态；差异写日志。
4. 回滚：改回 `legacy` 即恢复，不涉及数据回退。
验收：文本与图片各 3 个真实用例双跑一致；取消、超时、失败重试路径覆盖。

### P2 前端收口（2 天）

1. 删除 5 个模型中心页（含 `ModelMarket`）与相关测试，**不造「模型库」页**：页面上一律不出现模型名/能力/参数/价格。
2. 创作工作台的模型选择控件下线：用户只选创作意图（文/图/视频、尺寸、张数），能力控件回到应用自有定义，不再由目录 `constraints` 驱动。
3. 任务中心去掉审计/成本相关残留；设置页去掉预算段。
验收：`npm run gate`（GATE=0）、`npm run ui:check`、`npm test`；刷新/空态/错误态三态齐备；`rg` 无模型名/渠道残留。

### P3 物理删除（2 天，前置：模型中心覆盖视频/ComfyUI）

1. 删 execution 11 个网关包 + production 目录三包 + workspace 控制面 + BFF 代理；同步删端点、env、测试。
2. 新迁移 drop 网关表（先 `pg_dump` 备份 schema+数据到 `logs/archive/`）。
3. 更新 `openapi/bff.yaml`、`.env.example`、`deploy/server/env.example`、`README`（服务描述去掉「模型网关」）。
验收：全仓 `go build ./... && go vet && go test -race`，前端 gate 全绿；`rg` 无残留引用。

### P4 生产切换（1 天）

1. 先在预发跑 P1 开关为 modelcenter，观察 24h（成功率、p95、失败码分布）。
2. 生产灰度：execution 单实例切开关；健康检查失败自动回滚到上一 release（沿用 ADR-010 机制）。
3. 观察期后再执行 P3 删除，删除本身单独发一次 release。
注意：证书、CLB、DNS 不在本次范围，未获明确许可不触碰。

## 5. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 模型中心未覆盖视频/ComfyUI | 视频创作、画布不可用 | 保留 legacy 执行器，P3 延后 |
| 模型中心单点故障 | 全部生成不可用 | 应用侧熔断降级 + 明确错误提示；不做静默重试 |
| 模型编码不一致 | 存量作品引用的模型失效 | 迁移映射表（旧 `model_catalog.id` → 新 `code`），保留只读对照 |
| 存量任务历史丢失 | 任务中心历史断裂 | `jobs` 保留，`gateway_task_id` 只对存量留空，不伪造状态 |
| 删除表不可逆 | 审计/成本数据永久丢失 | P3 前 `pg_dump` 归档，且删除单独 release |

## 6. Owner 已确认（2026-11-24）

1. 「网关」= 模型聚合网关（模型中心）；BFF 保留。
2. 视频保留：过渡期使用无 UI 的 legacy 直连执行器。
3. 访问 Key：每个工作区一条（存 workspace 加密表）。
4. 无限画布下线。
5. **工作台不需要知道模型**：应用只对接网关的统一内部接口，外部模型的差异由网关归一化。
   因此本仓不提供模型清单/能力/参数/价格接口，页面不出现模型选择；`model_code` 只作为应用侧部署配置存在。

据此开工顺序调整为：**P0 骨架 → 画布下线 → P1 执行面切换 → P2 前端收口 → P3 物理删除 → P4 生产切换**。
每阶段单独 PR、单独 release。

## 7. 进度（2026-11-24）

已完成（本地可复现，未提交、未部署）：

| 项 | 内容 | 验证 |
|---|---|---|
| P0-a | `services/execution/internal/modelcenter` 客户端（图片提交/任务/取消/文件元信息/下载/错误映射，**不含模型目录**） | `go build ./...`、`go vet ./...`、`go test ./internal/modelcenter` 全绿 |
| 画布 | 下线：路由 + 页面 + feature + store + 侧栏/首页入口；`/canvas` 深链重定向首页 | `npm run gate`（0 error）、`npm test`（215 + 50 全绿）、`npm run build` |
| 门禁 | 修 Windows 本地误报（CRLF 注记解析、路径分隔符） | `npm run ui:check`、`npm run gate` 均绿 |
| P0-b | workspace 迁移 `010_model_gateway_access.sql`：`model_gateway_access`（`workspace_id` PK、`key_ciphertext`、`key_hint`、`key_version`）+ store（UPSERT 自动 `key_version+1`、只露末 4 位、复用 `WORKSPACE_CRED_KEY` 信封）+ 4 条内部路由（GET/PUT/DELETE `.../model-gateway-access`、GET `.../reveal`） | `go build/vet ./...`、`go test ./internal/httpapi ./internal/store`（5 例：写入不回显、空 Key 400、未配置态、reveal 404/成功、DELETE 204） |
| P0-c | execution 取 Key：`creds.GatewayKey`（404 → `ErrGatewayKeyMissing`，空 Key 同样算未配置）；`Config.ModelGatewayURL` 读 `MODEL_GATEWAY_BASE_URL`（P1 装配到 worker） | `go build/vet ./...`、`go test ./internal/creds` 全绿 |
| ~~P0-d~~ | ~~BFF `GET /api/v1/models` 透传 + openapi 路径/schema~~ —— **已实现后按 Owner 第 5 条撤回**：`handlers_models.go`（BFF/execution）、代理测试、`modelcenter.ListModels/Model/ModelPage`、openapi 路径与 schema 全部删除，`api-generated.ts` 回到原状 | 删除后重跑：execution/BFF `go build/vet/test` 全绿、`npm run api:check` 绿、`git diff openapi/bff.yaml` **为空**（净撤销） |
| P0-e | env 落位：`.env.example`（`MODEL_GATEWAY_BASE_URL=http://127.0.0.1:8082`，即 ai-worker runtime）、`deploy/server/env.example`（新增 execution 下游段 + 模型中心段，补 `EXECUTION_PRODUCTION_URL/EXECUTION_WORKSPACE_URL`） | 人工核对；未读取任何真实 Key |
| P1-a | 执行面开关骨架（P1 第 1 步）：`EXECUTION_UPSTREAM=legacy|modelcenter`（空值/空白收敛为 `legacy`）、`MODEL_GATEWAY_{IMAGE,TEXT}_MODEL_CODE` 两项部署配置；`New` 在**连库之前**判定开关，`modelcenter` 因 P1-c 未落地**显式拒绝启动**（不静默回落 legacy）。两处 env 示例同步 | `go build/vet/test ./...` 全绿；新增 3 例（默认值不改既有行为、取值收敛、开关分支拒绝） |
| P1-b | execution 迁移 `019_gateway_task.sql`：`jobs` 增 `gateway_task_id`（默认空串）、`gateway_file_ids`（jsonb 数组 + `jsonb_typeof='array'` 约束），只增列不回填；理由写在文件头（上游可核实锚点、与本地 asset 文件 id 不是一套） | 迁移由 `deploy/local/migrate.sh` 记校验和；**本条未连库执行**（本地无 PG），`go test ./...` 不依赖该列 |
| P1-c | 图片任务的 modelcenter 执行分支（`internal/worker/upstream_modelcenter.go`）：取工作区 Key → 参考图/原图/蒙版上传成模型中心私有文件 → 提交（202）→ **立刻落 `gateway_task_id`** → 轮询（`unknown` 不判终态、读失败不算任务失败）→ 下载（64MiB 上限）→ 转存 asset → 结果写成 `output.image_urls.N`（绝对 URL 走 BFF `/api/v1/assets/{id}/content`）。配套：`modelcenter.UploadFile`（multipart `model_code`+`file`）、`artifact.PersistContent`（无 URL，直接建会话-上传-提交）、`job.GatewayTask/RecordGatewayTask`、`worker.Options` 与 `Run` 装配 | `go build/vet ./...` 全绿；新增 9 例（multipart 契约、PersistContent 不下载、主路径 edit+file_id+产物键与「结果里没有 modelId」、续跑不重发、提交未知不重发不重试、未配 Key 终态、019 未应用终态） |
| P1-e | **文本执行单轨化（2026-11-30）**：`POST /internal/v1/tasks/run` 的 `messages` 分支直接转模型中心 `POST /internal/ai/v1/chat`（`modelcenter.Chat` 非流式 + `httpapi/handlers_run_chat.go`），不再按本地目录解析 `modelId`；响应保持旧形状，网关结果映射成 `extracted["choices.0.message.content"]`。未绑 Key 409、网关未配置 503、网关错误透传、不重试；对话用独立 5min 客户端 | `go build/vet ./...`、`go test ./...`（execution 全包绿）；新增 6 例（chat 契约请求体/可选参数不下发/本地校验/错误明细保留/空内容判失败 + 路由到网关/409/503/422 形状） |
| P2 | 前端只保留漫剧导演工坊：删 5 个模型中心页 + 3 个通用创作页 + `features/models`、`features/model-center`、`features/genworkbench`（仅保留 `result-utils.ts`，漫剧阶段与任务详情在用）、`CurationPanel/curation`、创作草稿 store/hook 与 23 个相关测试；首页去「创作启动区/创作广场」；侧栏 5 个入口；旧深链 `/create/*`、`/models/*` → `/comic/projects`；设置中心旧重定向表的 8 条模型中心落点改指 `/comic/projects` | `npm run gate`（0 error / 0 warning）、`npm run ui:check`（42 组件 / 死组件 21，`collapsible` 转零业务引用已记债）、`npm test`（node 51 全绿）、`npm run build`、`npm run api:check` 全绿 |
| P1-f | **图片单轨化（2026-11-30）**：`POST /v1/generate` 在 `EXECUTION_UPSTREAM=modelcenter` 且配了网关地址时（`Handler.GatewayImages`）跳过目录解析，直接落 `kind="image"` job 返回 202 `{task_id,status,poll_url}`，交付复用 P1-c（不在 handler 里另写同步生图）。阶段选的 `model_code` 随 runtime 下发，worker `mcModelCode` 优先用它、缺省回落 `IMAGE_MODEL_CODE`、两者皆空判终态失败（不猜模型）；参考图上传用同一模型码。前端 `useFakeGeneration` 改 `api.generate` + 轮询 + `resolveTaskResult`。回滚：`EXECUTION_UPSTREAM=legacy` 或清空网关地址 | `go build/vet/test ./...` 全绿；新增 4 例（runtime 模型码优先、缺模型码终态且不提交、202 建 job 透传归因/参数、缺 prompt 422）；前端 `gate`/`test`/`build`/`ui:check`/`api:check` 全绿 |

P0 的原则（比接口更重要）：**应用侧不认识模型**。没有模型清单、没有能力矩阵、没有价格；
`/api/v1/models` 这类接口一律不做，P2 会连带删掉前端 5 个模型页（含 `ModelMarket`）。
唯一遗留的模型标识是 P1 部署配置里的 `model_code`（发请求用，不可见）；等模型中心支持按能力
路由后，这张配置表也删掉。

**工作区访问 Key 的产品入口**（2026-11-30 补）：设置 > 工作区与成员 >「模型中心接入」，
经 BFF `GET/PUT/DELETE /api/v1/model-gateway-access` 透传 workspace 的
`/internal/v1/workspaces/{id}/model-gateway-access`（admin+）。浏览器只看到 configured /
末 4 位 / keyVersion / updatedAt；明文仅 execution 经 `…/model-gateway-access/reveal` 取用。

P0 与原计划的差异：①原第 3 条 BFF 模型库代理已按 Owner 第 5 条取消；②原第 4 条的 env
`MODEL_GATEWAY_KEY` 改为**每工作区一条 Key、加密存在 workspace 库**（env 只留基址），
Key 永不进 env 文件、不进日志、不回显（只露末 4 位）。

未做（仍按上表阶段推进）：P1-d（双跑对照）；`/tasks/run` 的非 `messages` 图片 payload 仍按旧目录解析
（P1-f 只迁了 `/v1/generate` 这条主路径，测试入口的同步图片调用未动）；后端网关控制面与表物理删除（P3）、生产灰度（P4）。

P1-a 的开关默认拒绝而不是「先跑起来再说」：`worker` 目前只有 legacy 一条执行路径，
若 `modelcenter` 被接受后仍走 legacy，运维会以为已经切过去——这比启动失败更难发现。
P1-c 已把该处替换成真实装配，开关语义不变。

P1-c 的四个「重发就重复计费」的坑（代码里逐处注释，此处汇总）：
① 提交前先读 `gateway_task_id`，有值只续查；② 提交成功后立即落锚点，落不进去立刻终态失败并提示人工核实；
③ 提交异常（网络/5xx）一律「结果未知」→ 不重发、不重试；④ 轮询 `unknown` 不是终态、读失败不判任务失败，
等待超时也不重发。下载/转存失败只影响交付，文案明确要求「恢复交付而非重发」。

P1-c 的已知边界：只处理 `kind=image`；不写网关审计、不预扣预算、不熔断（这些属被删除的网关）；
结果键沿用 `output.image_urls.N`，且**不写 `modelId`**（应用不感知模型）；`n`（一次多张）尚未映射，
模型中心当前按单次单图返回。

### 本地开发注意

`ui-inventory.mjs` 的语义注记解析已改为 `/\r?\n/`，但**不要**为了让本地生成通过而重写
`.agents/skills/frontend-coding/ui-components.notes.md` 的行尾：该文件在索引里是 CRLF，
整文件转 LF 会产生 300+ 行无意义 diff。生成物以 CI（Linux）判定为准。

Windows 工作副本里的 Go 文件是 CRLF，因此 `gofmt -l services/execution` 会把**几乎全部既有文件**
列出来，这是既有现象、不是本轮引入的格式问题；判断"我改的文件是否已格式化"时按文件名逐个看，
新文件应为 LF（git 提交时会按 `.gitattributes` 归一）。

同理，Windows 全新 checkout 后 `npm run api:check` 可能报 `Generated types are not up-to-date!`
（生成器写出 LF、检出的是 CRLF），跑一次 `npm run api:generate` 即恢复正常，且 `git diff` 仍为空
（只有行尾差异）。不要为此手改生成文件。

## 8. 待 Owner 确认（新的）

无。三项前置确认已完成，后续按阶段产出后逐段送审。
