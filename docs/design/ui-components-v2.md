# 漫剧导演工坊 · UI 组件规范 v2（补齐版）

> 日期：2026-11-24　评审页：[ui-components-v2.html](ui-components-v2.html)（单文件、零依赖，双击即开）
> 性质：**已落地的实现说明**，不是设计提案。四个新组件都已进代码并被真实页面引用。

## 1. 这一版补了什么

v1 留下四项没抽成组件，本轮全部补齐，并顺手把空态改成规范里的三件套：

| 组件 | 文件 | 接在哪 |
|---|---|---|
| 候选卡 CandidateCard | `features/comic/asset/CandidateCard.tsx` | 道具阶段：采纳 / 退回 / 重新生成 / 标记全局 |
| 资产版本项 AssetVersionItem | `features/comic/asset/AssetVersionItem.tsx` | 资产库「资产追溯」弹窗的版本历史 |
| 引用 chip RefChip | `features/comic/asset/RefChip.tsx` | 生产阶段每个单元卡：把单元声明的资产引用解析成具体版本 |
| 结果对照 ResultCompare | `features/comic/asset/ResultCompare.tsx` | 资产追溯弹窗：上一版 vs 当前版 |
| 空态 EmptyState（改版） | `components/common/EmptyState.tsx` | 所有列表页复用；去大圆图标、加 `compact` 变体 |

## 2. 状态矩阵

### 候选卡

| 输入 | 徽标 | 动作 |
|---|---|---|
| `status=candidate` + `onAccept` | 待确认 · 琥珀 | 采纳（主）／退回（次）／重新生成／额外动作 |
| `status=candidate` 无 `onAccept` | 待确认 · 琥珀 | 只给「生成」，并写「先出图，再评审这一版」 |
| `status=approved` | 已采纳 · 绿 | 说明「后续按这一版引用」＋ 重新生成 |
| `status=rejected` | 已退回 · 灰 | 说明「可调整后重新生成」＋ 重新生成 |

版本号与短哈希分两行显示：`v2` 用描边徽标，哈希用 11 等宽字。**哈希缺失时不允许假装已绑定**——显示琥珀警告「未绑定哈希：提交前会被拦下」。真实数据里 `PropStage` 从项目道具库导入的道具 `versions: []`，正好落在这个状态。

### 资产版本项

`current` 用橙字 vN + 半档橙底（`bg-accent/40`），徽标是描边而不是实心橙；其余状态（已批准 / 被取代 / 草稿 / 已失效）只降信息层级，不用红黄吓人。`createdAt` 不传就不显示时间，避免渲染期取当前时间（`react-hooks/purity` 门禁）。

### 引用 chip

| state | 外观 | 处理 |
|---|---|---|
| `resolved` | 中性底 + 描边 + `vN` | 已绑定版本，可提交 |
| `unbound` | 琥珀底 + 「未选版本」 | 提交前拦下，不默认取最新版蒙混 |
| `missing` | 红底弱化 + 「已不存在」 | 必须重新选资产，不静默丢弃 |

生产阶段的实际接线：`episode.executableUnits[].assets` 里的引用，按名字去本集资产里找对应资产，找到就带 `currentVersion`，找不到就是 `unbound`（当前 UI 如实显示「未选版本」，不做猜测）。

### 结果对照

左右两栏等宽、`object-contain`、不裁切不拉伸；缺图写「本版未留存」，不用占位图冒充结果。比例参数 `1:1 / 4:3 / 16:9`，跟随资产类型。资产追溯弹窗只在**存在上一版**时显示对照，否则退回单图。

### 空态三件套

一句事实 + 一句下一步 + 一个主动作；去掉大圆图标与插画，整屏版 `py-8`、`compact` 版左对齐用于面板内嵌。`Assets` 页的文案同步从「暂无资产」改成「还没有资产 + 一句话说明」。

## 3. 如实记录的偏差

1. **引用 chip 只做了「按名字匹配」的解析**：资产重名时可能匹配到错误版本。真正的修法是让单元资产引用带资产 id 与版本号（数据契约改动），本轮没动契约。
2. **候选卡只在道具阶段接线**：场景状态变体（`SceneStage` 的 `VariantBlock`）还是旧的内联写法，因为它的 `ConfirmedItem` 没有版本与哈希，直接套会到处冒「未绑定哈希」。等它的资产状态收敛再搬。
3. **结果对照只在资产追溯弹窗用**：角色四视图 / 场景母版更适合并排看，但那是新交互，留给下一轮（见评审页第 10 节 C）。
4. **字号 9 / 10px 仍在用**（全站约 147 处），本页规范只认 5 档。刻意没混进这次提交。
5. ~~**工作台仍能看到模型**~~ → **已按评审第 10 节 A 落地（2026-11-24）**：模型不再来自本仓目录，只来自网关清单，详见 §6。

## 4. 验证

- `npm run gate`：质量门禁 0 error / 0 warning（含 `text-[Npx]` 与 `react-hooks/purity` 两条硬规则）
- `npm test`：51 通过；`vitest`：50 通过
- `npm run build`、`api:check`、`ui:check` 通过
- 运行时：起 dev server 实拍 `/assets`（新空态正常）、`/comic/projects`、`/assets` 无崩溃；评审页用 Edge headless 分片自查，浅色 / 深色两套令牌都渲染正常

## 5. 边界

- 只加组件与接线，没有新增依赖、没有改 token 数值、没有动数据契约；
- 评审页的颜色值仍与 `apps/web/src/tailwind-theme.css` 一一对应，改 token 必须同页更新；
- 不代用户发起真实付费生成；本轮无任何真实调用。

## 6. 决策 A 的落地（阶段上选网关模型）

**选项来源**：`GET /api/v1/gateway-models`（BFF）→ execution `GET /internal/v1/gateway-models` → 模型中心 `GET /internal/ai/v1/models`。只取 `model_code` / `display_name` / `capability` / `execution_mode`，**没有**供应商、渠道、单价、路由。

| 层 | 行为 |
|---|---|
| 阶段选择器 `StageModelPicker` | 生效链：阶段覆盖(`episode.stageModels[stage][kind]` 存 `model_code`) → 项目默认 → 网关该能力首项 |
| 项目设置 `ProjectParams` | 「默认文本/图片/视频模型」三个下拉直接列网关清单，存 `model_code` |
| 新建项目 `NewProjectDialog` | 同上，预填应用偏好时只在清单里命中才采用 |
| 资产提示词卡 `AssetPromptCard` | 删掉写死的 `SDXL/Flux/MJ-V6` 假列表；历史资产里存的是旧目录名，如实标「（旧值）」保留，不静默换模型 |
| 项目库（角色/道具/场景） | 文本抽取与角色立绘的模型也改为网关首项 |

三种失败状态都如实显示、不退回本地目录：`409 GATEWAY_KEY_MISSING`（未绑定访问 Key，属未接入）→ 提示先接入；`503 GATEWAY_NOT_CONFIGURED / GATEWAY_UNAVAILABLE` → 网关不可用；其余按错误信息原样显示。

**仍未做**：文本能力的执行仍走旧的 `/internal/v1/tasks/run`（按本仓目录 id 解析，单轨化未完），阶段选出的 `model_code` 在那个端点上解析不到——这是已知缺口，不在本轮静默降级，等 execution 单轨化（chat 能力走 modelcenter）一起收。

## 7. 验证

- `npm run gate`：质量门禁 0 error / 0 warning（含 `text-[Npx]` 与 `react-hooks/purity` 两条硬规则）
- `npm test`：51 通过；`vitest`：50 通过
- `npm run build`、`api:check`、`ui:check` 通过
- 运行时：起 dev server 实拍 `/assets`（新空态正常）、`/comic/projects`、`/assets` 无崩溃；评审页用 Edge headless 分片自查，浅色 / 深色两套令牌都渲染正常
- 后端：`execution` / `web-bff` 的 `go build`、`go vet`、`go test ./...` 全绿；新增 3 个 `gatewayModels` 单测（未配置网关 503 / 未绑 Key 409 / 正常透传且不泄露供应商字段）

