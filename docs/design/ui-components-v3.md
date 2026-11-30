# UI 原型 v3：阶段上选「网关上的哪一个模型」

> 2026-11-24 · 对应评审第 10 节 A 的落地结果（B / C 沿用 v2）
> 评审入口：`docs/design/ui-components-v3.html`（单文件、零依赖，右上角可切浅色 / 深色 / 跟随系统）

## 1. 为什么又出一版

v2 交付的是**组件规范**（10 个业务组件的状态矩阵 + 三屏骨架）。这一版交付的是**改完之后真实界面长什么样**：模型下拉从「本仓目录」换成「问网关要清单」，涉及 7 处界面。所以这版不是新设计，是**已落地代码的样张**，用来对着评审。

## 2. 页内九节

| 节 | 内容 | 看什么 |
|---|---|---|
| 00 | 改造前后对照表 | 同一处控件，数据来源整个换了；左边是改造前的真实写法 |
| 01 | 阶段模型选择器四态 | 收起 / 展开下拉 / 未绑 Key（409） / 网关不可用（503） |
| 02 | 项目设置三个默认模型 | 成功态与失败态并排：失败时整排禁用 + 下方一句原因 |
| 03 | 新建项目对话框 | 正常态；以及「某类能力为空」（只有视频那格禁用，不整块锁死） |
| 04 | 资产提示词卡 | 删掉写死的 `SDXL/Flux/MJ-V6`；历史旧值单独标「（旧值）」 |
| 05 | 项目库的文本模型 | 三处「系统自己选」的模型也换成网关文本能力 |
| 06 | 单集工坊整屏 | 选择器放进真实页面的密度与层级 |
| 07 | 失败状态矩阵 | 五种状态 × 触发 × 文案 × 下拉行为 |
| 08 | 待拍板三件 | 回退层级、旧值迁移、文本缺口 |

## 3. 样张里哪些是真数据

- **真**：`gpt-image-2`（图片，已启用）、`h3-video-ref`（视频，已启用）来自当前网关；409 / 503 / 404 三种失败文案与代码逐字一致（`handlers_gateway_models.go`、`useGatewayModels.ts`）。
- **示意**：文本条目 `text-chat-default` 是占位——网关当前没有可用的文本业务模型，页面不假装有；等网关接上文本后按真实清单显示。
- **示意**：01-B / 04 里的下拉菜单在样张里是**摊平展示**（不遮挡下一块面板），真实组件仍是浮层。

## 4. 与代码的对应

| 样张位置 | 代码 |
|---|---|
| 01 选择器 | `apps/web/src/features/comic/StageModelPicker.tsx` |
| 01 生效链 / 三态 | `apps/web/src/features/comic/useGatewayModels.ts` |
| 02 项目设置 | `apps/web/src/features/comic/ProjectParams.tsx` |
| 03 新建项目 | `apps/web/src/features/comic/NewProjectDialog.tsx` |
| 04 提示词卡 | `apps/web/src/features/comic/asset/AssetPromptCard.tsx` |
| 05 项目库 | `ProjectPropLibrary.tsx` / `ProjectSceneLibrary.tsx` / `ProjectCharacterLibrary.tsx` |
| 07 状态码 | `services/execution/internal/httpapi/handlers_gateway_models.go`（409 `GATEWAY_KEY_MISSING`、503 `GATEWAY_NOT_CONFIGURED`） |

令牌取值与 `apps/web/src/tailwind-theme.css` 同值；改 token 必须同页改，否则评审页会与真实界面脱节。

## 5. 自查记录

- 用 Edge `--headless=new` 分别截浅色（`1440×3200`）与深色（`?theme=dark`）两套，宝塔面板式布局、表格、下拉菜单、卡片均正常，无重叠遮挡。
- 修过三处样张自身的问题：`class="menu"` 被放进 flex 容器导致纵向挤压（改为 select 与菜单并列、菜单 `position:static`）；`.menu .hint` 用 flex 造成文字竖排（改 block）；`.selbox` 长文本不省略（补 `ellipsis`）。
- 页面无外链、无 CDN、无字体请求，断网可看。

## 6. 边界

- 只是评审样张，不改产品代码；样张里出现的模型标识不构成网关能力承诺。
- 不代用户发起真实生成；本页没有任何真实调用。
