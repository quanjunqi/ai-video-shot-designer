# 生产阶段接真实视频生成

2026-12-01。视频生产（`ProductionStage`）从「本地假进度」改为真实提交模型中心并可恢复。

## 为什么要改

- 生产阶段原来是演示：点「拍摄」只往 `useTaskStore` 塞一个 job，`tickAll` 每 500ms 加 20% 进度，2.5 秒后自己标成功，Take 预览用的是本地占位图。这条路径既不产生视频，也会把「成功」写进界面。
- 同时视频上游（AutoDL ComfyUI）只接受**公网** HTTP(S) 参考图，而工作台立绘在 `ast_…` 资产上、走本机 asset 服务。只把地址原样交给上游，上游一定拉不到。

## 现在怎么做

### 1. 请求

`apps/web/src/lib/shot-video.ts` 把执行单元编译成视频请求，字段严格来自网关视频契约：

- `prompt`：单元 `prompt.text`（已含镜头语言，见 `lib/shot-camera.ts`）
- `duration`：单元时长夹到 1–15 秒
- `resolution`：项目画幅 → `480p横 / 480p竖 / 480p(1:1)`，不传宽高
- `reference_image_urls`：单元声明的角色/场景/道具 → 本集资产 `image_url`（角色优先本集变体立绘），补绝对地址、去掉占位图、去重、上限 9

`modelId` 用**网关 model_code**（`h3-video-ref`），不是展示名。执行目标锁定时把 code 一起存进 `executionTarget.modelCode`，老数据没有 code 就回退到当前阶段生效模型码。

### 2. 参考图出公网

`services/execution/internal/objstore`（阿里云 OSS）+ `artifact.ReadContent`：提交前把本机资产地址逐张读字节 → 传 `video-refs/{job_id}/{序号}-{内容短指纹}.ext` → 用公网地址提交。已是公网地址原样透传；既不是公网也不是资产地址直接失败；没配 `OSS_*` 也直接失败并说明缺哪项，绝不白扣上游排队。

要求桶或自定义域名**公共读**（`OSS_PUBLIC_BASE`，如 `https://cdn.xxx.com`），清理交给桶的生命周期规则。

### 3. 任务与恢复

- 真实视频 job 标 `external: true`：`tickAll` 跳过，进度和终态只跟服务端任务走（否则会被本地假进度判成功）。
- 提交拿到 `task_id` 后立刻写进本地 job（`taskId`），轮询 10s 一次、上限 40 分钟。刷新后由 `ProductionStage` 的挂载 effect 接着轮询，**不重新提交**（会二次计费）。
- 成功 → Take 候选并写入 `takeVideoUrl`（界面按视频渲染）；失败 → job 失败 + 可重拍；超时 → 只说「可能仍在跑」，不冒充失败。

## 验证到哪一步

- `go build / vet / test ./...`、`npm run gate`、vitest（`shot-video` 6 条 + 既有 45 条）通过。
- 端到端自检（不计费）：用真实资产地址、故意给不存在的模型码提交一次，执行日志出现 `reference image republished` → `https://cdn.qjqhs.fun/video-refs/…/1-7c38a2f62187.png`（匿名 HEAD 200，2,009,080 B），随后网关按预期拒绝 `MODEL_NOT_FOUND`。说明「读资产 → 传 OSS → 公网可达 → 提交」整条前置链路是通的。
- **真实生成（2026-12-01，用户授权跑一次）**：任务 `job_c50e489ef686af86d860bcdd`，5 秒 / 480p 横 / 1 张角色四视图，经 BFF `/api/v1/generate` 提交。链路耗时约 6 分 10 秒（11:41:35 上游受理 → 11:47:45 产物落库），网关 task `555ed9a9-2ee3-4a63-969c-bb8f54b3e6fe`。产物 `ast_e0438f7e19de678b168b74f4`：mp4 / h264 / 864×480 / 24fps / 5.17s / 1.96MB，浏览器经 `/api/v1/assets/{id}/content` 可取。说明提交、轮询、下载、落资产、回填 URL 全链路可用。
- **未做**：分镜页「拍摄 Unit」按钮的真实点击（走的是同一条后端路径，只是前端入口）；视频尾帧衔接、Take 采纳后的成片拼接仍未验证。
