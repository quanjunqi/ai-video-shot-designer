# 去网关后的业务架构（AI 工作台 + 独立模型中心）

> 状态：落地中（P0 已完成，P1 起见 [去网关迁移方案](remove-gateway-migration.md)）。
> 本文是 [ADR-011](../adr/app-service-remove-model-gateway.md) 的图形化表达：**本仓库只做应用，模型接入统一走模型中心**。

## 0. 一句话边界

| 谁 | 负责 | 不负责 |
|---|---|---|
| 本仓库（漫剧工坊） | 创作内容、任务编排、资产、工作区与权限、前端体验 | 模型目录、渠道、凭证、协议适配、路由、计费、健康 |
| 模型中心（`D:\ai-worker`） | 归一化契约、模型注册与启用、Key 与额度、任务与文件、供应商适配 | 业务创作、剧集/分镜/资产语义 |
| 上游供应商 | 实际生成 | 暴露给应用（只在模型中心里出现） |

**工作台不感知模型**：页面没有模型选择、能力矩阵、参数上限或价格；应用只按能力（文 / 图 / 视频）调用统一内部接口。

## 1. 业务架构（容器视角）

静态渲染：[`diagrams/app-service-after-model-center.svg`](diagrams/app-service-after-model-center.svg) ｜
[PNG 快照](diagrams/app-service-after-model-center.png)（评审用，权威以本节 Mermaid 为准）

```mermaid
flowchart LR
  subgraph U["使用端"]
    B["浏览器 · React 19 + TS<br/>漫剧工坊 / 创作工作台 / 任务中心 / 设置"]
  end

  subgraph A["接入层"]
    BFF["web-bff :8080<br/>唯一入口 /api/v1/*<br/>身份 + 角色守卫<br/>不代理模型目录"]
  end

  subgraph S["应用服务（本仓库，5 个可部署单元）"]
    WS["workspace :8082<br/>成员 / 角色 / 授权<br/>访问 Key：AES-GCM 密文"]
    PR["production :8081<br/>项目 / 剧集 / 分镜 / 角色<br/>规则模板 / 生成意图"]
    EX["execution :8085<br/>任务 / attempt / 幂等<br/>唯一出站：模型中心"]
    AS["asset :18084<br/>上传 / 媒体校验<br/>S3 预签名"]
    OB["outbox-relay<br/>事务外盒事件外发"]
  end

  subgraph MC["模型中心（外部系统 · D:/ai-worker）"]
    K["鉴权与 Key 范围<br/>每工作区一条 Key"]
    RG["模型注册与启用<br/>候选 → 基础测试 → 启用"]
    NM["能力契约归一化<br/>capability + 统一输入面"]
    TF["任务 / 文件 / 额度"]
  end

  subgraph UP["上游供应商"]
    U1["PearAPI / OpenAI 兼容<br/>gpt-image-2"]
    U2["AutoDL ComfyUI<br/>minimax_h3_zm_u24"]
    U3["官方 API / 本地 ComfyUI"]
  end

  subgraph DB["存储（各服务只写自己的库）"]
    PG[("PostgreSQL 16<br/>production / workspace<br/>execution / asset")]
    MINIO[("MinIO / S3<br/>资产与产物字节")]
  end

  subgraph X["已移除（ADR-011）"]
    X1["渠道管理 · 上游凭证<br/>协议模板 · 逻辑路由 · 加价"]
    X2["成本台账 · 审计日志<br/>健康探针 · 告警 · 配额 / 预算"]
    X3["前端 5 个模型页<br/>无限画布"]
  end

  B -->|"① HTTPS"| BFF
  BFF -->|"② 内部接口：Bearer INTERNAL_TOKEN<br/>X-Workspace-Id / X-Actor-Id"| S
  EX -->|"③ Bearer 工作区访问 Key /internal/ai/v1"| MC
  MC -->|"④ 供应商适配：协议 / 鉴权差异在此收口"| UP
  S -.->|"⑤ SQL / S3"| DB
  EX -.->|"过渡期例外：legacy 视频直连，仅 env、无 UI"| U2

  style X stroke-dasharray: 5 4,stroke:#9ca3af,color:#71717a
  style MC stroke-dasharray: 5 4,stroke:#1d4ed8
```

## 2. 一次图片生成走哪条路

```mermaid
sequenceDiagram
  autonumber
  actor U as 创作者
  participant FE as 前端（工作台）
  participant BFF as web-bff
  participant EX as execution
  participant WS as workspace
  participant MC as 模型中心
  participant UP as 上游供应商

  U->>FE: 选意图：提示词 / 尺寸 / 张数
  FE->>BFF: POST /api/v1/generate
  BFF->>WS: authorize（角色校验）
  BFF->>EX: 提交生成意图（带工作区与操作者）
  EX->>WS: reveal 工作区 Key（内部路由，仅内存）
  WS-->>EX: Key
  EX->>MC: POST /internal/ai/v1/images（Bearer Key）
  Note over EX,MC: model_code 来自部署配置（能力 → 模型标识），页面与日志不出现
  MC-->>EX: 202 ImageTask{task_id, state=queued}
  EX->>EX: 持久化受理记录 + 幂等键（未知结果不重发）
  MC->>UP: 按供应商协议调用（差异在模型中心收口）
  loop 轮询（租约 / 截止 / 原凭证版本）
    EX->>MC: GET /internal/ai/v1/tasks/{id}
    MC-->>EX: state ∈ queued / processing / succeeded / failed / unknown
  end
  EX->>MC: GET /internal/ai/v1/files/{id}/download
  EX->>EX: 产物转存 asset（S3），失败只重试交付，不重新生成
  EX-->>BFF: 任务终态 + 产物（不含模型元信息）
  BFF-->>U: 进度与结果
```

关键约束（都在代码里，不靠口头约定）：

- `unknown` 不是终态：先核实原任务，禁止重新提交。
- 交付失败只重试交付，不重新生成；起止时间不被恢复动作覆盖。
- 应用侧不解释上游错误码，只按模型中心给出的 `code / retryable / execution_uncertain` 决定下一步。

## 3. 与旧架构的差异（一眼看清）

| 维度 | 旧（本仓库自带网关） | 新（ADR-011 之后） |
|---|---|---|
| 模型在哪里定义 | 本仓库 production `catalog` + workspace 渠道/凭证 | 模型中心（独立库、独立发布） |
| 模型怎么选 | 前端模型广场选模型、看能力与价格 | 页面不出现模型；应用按能力调用，标识来自部署配置 |
| 凭证 | workspace 存上游供应商 Key，execution 解密使用 | workspace 只存**模型中心访问 Key**，供应商凭证在模型中心 |
| 谁出网到供应商 | execution 直连 11 个网关包 | 只有模型中心出网；应用只连一个内网地址 |
| 观测 | 自带审计 / 成本 / 健康 / 告警 | 迁到模型中心；应用只留任务与产物记录 |
| 视频 | 走自有供应商配置 | 过渡期 legacy 直连（无 UI、仅 env），模型中心覆盖后删除 |

## 4. 事实来源（可复现校验）

| 图中内容 | 权威来源 |
|---|---|
| 端口与依赖地址 | `.env.example`、`deploy/server/env.example` |
| 中间件（PG / MinIO） | `deploy/local/compose.yaml`、各服务 `go.mod`（仅 pgx + minio-go，无 redis/kafka 客户端） |
| 路由与内部接口 | `services/*/internal/httpapi/handler.go`（`Routes()`）、`services/web-bff/internal/httpserver/server.go` |
| 表与迁移号 | `services/*/migrations/*.sql`（workspace 010、production 069、execution 018） |
| 模型中心契约 | `D:\ai-worker\docs\contracts\runtime-r1.openapi.json`、`image-m2.openapi.json` |
| 决策边界 | [ADR-011](../adr/app-service-remove-model-gateway.md) |

> 图与代码不一致时以代码为准，并在同 PR 把图改对。
