# 页面级评审 v3（真实渲染）

面板：`docs/design/pages-v3.html`　截图：`docs/design/shots-v3/`

## 这是什么

上一轮（`ui-components-v3.html`）是**组件样张**。这一轮换成**真实浏览器渲染的整页**：本仓 dev server + 一个只服务模型清单的评审桩，页面其余数据走 mock 种子。不是手绘、不是示意图。

## 评审环境

| 项 | 值 |
|---|---|
| 页面地址 | `http://localhost:4300`（dev server，`--strictPort`） |
| 网关清单 | 评审桩 `apps/web/scripts/review-gateway-stub.mjs`，端口 8099，只服务 `GET /api/v1/gateway-models` |
| 清单内容 | 6 条：3 条 `chat.text`、2 条图片（文生图 / 参考图重绘）、1 条 `video.generate` |
| 页面数据 | mock 种子（`src/mocks/projects.ts`），三个项目的默认模型已换成网关 `model_code` |
| 后端 | 未启动 BFF / 执行服务 |

启动命令：

```powershell
cd D:\ai-video-shot-designer\apps\web
node scripts\review-gateway-stub.mjs 8099
$env:BFF_PROXY_TARGET="http://127.0.0.1:8099"
npm run dev -- --port 4300 --strictPort
```

桩只用于评审：不进构建、不进部署、不碰生产代码路径，也没有任何真实网关调用。

## 拍了哪些页（11 张）

| # | 页面 | 文件 | 在评什么 |
|---|---|---|---|
| 01 | 项目列表 | `01-projects.png` | 删掉模型中心/通用创作入口后，导航与首屏是否还成体系 |
| 02 | 项目详情 + 项目设置三下拉（默认态） | `02-project-settings.png` | 决策 A 的主落点：模型只有名称，无供应商/渠道/单价 |
| 03 | 项目设置 · 文本下拉展开 | `03-project-settings-text-open.png` | 选项内容只有名称 + 勾选 |
| 04 | 项目设置 · 图片下拉展开 | `04-project-settings-image-open.png` | 同一组件换能力，能力不串 |
| 05 | 新建剧本项目（填充态） | `05-new-project-dialog.png` | 新建即定三个默认模型，时序是否正确 |
| 06 | 新建剧本项目 · 文本下拉展开 | `06-new-project-dialog-text-open.png` | 两个入口取值一致 |
| 07 | 确认解读后进入分镜 | `07-directing-after-analyze.png` | 阶段推进没有被模型改造带偏 |
| 08 | 角色阶段 · 角色图模型选择器 | `08-stage-characters.png` | 阶段级选择器真实形态（已修版） |
| 09 | 道具阶段 · 道具图模型选择器 | `09-stage-props.png` | 空态与选择器共存 |
| 10 | 场景阶段 · 场景图模型选择器 | `10-stage-scenes.png` | 决策 C（版本对比推广）的落点 |
| 11 | 阶段模型下拉展开 | `11-stage-model-open.png` | 显示名 + model_code 并列、当前项勾选 |

08–11 是临时放开前置 Gate 后拍的，**拍完已还原**，`EpisodeWorkbench.tsx` 无残留改动。

## 页面级才暴露出来的问题

1. **新建项目对话框三下拉打开瞬间是空的（已修）**：清单还在加载，`useState` 初始化拿到空数组，三格会一直空着。改成「state 只存用户选过的值，落值派生回落清单首项」，不用 effect 回写（`react-hooks/set-state-in-effect` 会拦）。
2. **长显示名被截断（已按推荐处理）**：维持单行省略保住紧凑密度，项目设置 3 处 + 新建项目 3 处补 `title` 悬浮看全文。
3. **侧栏仍挂「V0.2 · 镜序前端原型」（已改）**：只留 `V0.2`。
4. **角色阶段头部被顶爆（已修）**：选择器 `w-auto` 被长名撑到 230px+，右侧工具组把左侧统计挤成三行、「项目默认」竖排。改为定宽 172px + 省略、头部容器可换行且工具组右对齐、文字加 `whitespace-nowrap`。
5. **新建项目「视觉风格」默认值丢失（已修）**：注释写「打开即默认选中首个可用风格」，但 `reset()` 把 `styleId` 清空，第二次打开就变成「选择风格」空占位。现在 reset 恢复默认风格。
6. **下拉压住说明文字（已缓解）**：三条提示各收成一行（完整文案进 `title`），浮层只短暂盖住一行；浮层遮挡属 combobox 常态，未改弹出方向。

## 还拍不到什么

| 页面 | 状态 | 原因 |
|---|---|---|
| 真实出图后的候选卡 / 结果对照 / 版本对比 | 未拍到 | 需要一次真实付费生成，本轮不发起 |
| 单元 / 生产阶段 | 未拍到 | 依赖分镜与资产确认，放开 Gate 也拍不到有效内容 |
| 任务中心 / 资产库 | 只有离线态 | 无 BFF，显示「资产服务不可用」与桩的 404 提示，属既有表达 |

## 验证

- `npm run gate` 0 error 0 warning
- `npm run build` 通过；`npm test` node 51 + vitest 50 全通过
- 08–10 为 CDP 1440×900 视口截图，非缩放；其余 1440×960 / 967×883
- 未提交、未部署；评审桩与 dev server 仍在后台，评审结束需停掉
