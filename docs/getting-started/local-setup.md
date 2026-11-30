# 本地环境搭建（Windows / PowerShell 7）

从零把「镜序 Studio」跑起来约 20 分钟，含前端、六个后端服务、本地库与对象存储。
2026-11-30 已按本页步骤在本机完整跑通（库 → 迁移 → 服务 → BFF → 前端 → 模型中心 Key）。

## 0. 前置

| 工具 | 版本 | 说明 |
|---|---|---|
| Node.js | 22.6+ | 前端与构建脚本 |
| Go | 1.22+ | 六个服务 |
| Docker Desktop | 最新 | Postgres / Redis / 对象存储 |
| PowerShell | 7.x | `deploy/local/start-local.ps1` 需要 |

Docker Hub 直连可能超时，Go 依赖建议设 `GOPROXY=https://goproxy.cn,direct`。

## 1. 端口与目录约定

| 角色 | 地址 | 说明 |
|---|---|---|
| 前端 dev | http://localhost:4300 | 只认 `localhost`，`127.0.0.1:4300` 会被拒 |
| web-bff | 127.0.0.1:8090 | 前端所有 `/api/v1/*` 都代理到这里 |
| production | 127.0.0.1:18081 | 8081 常被其他程序占用，故错开 |
| workspace | 127.0.0.1:18082 | |
| asset | 127.0.0.1:8084 | |
| execution | 127.0.0.1:8085 | |
| outbox-relay | 无端口 | 轮询 outbox 投递 |

凭据与令牌都在 `deploy/local/.env`，脚本直接读取，不要把它复制进仓库文档或日志。

## 2. 起库和中间件

```powershell
cd D:\ai-video-shot-designer
docker compose -f deploy/local/compose.yaml --profile platform --profile app up -d postgres redis
```

`platform` profile 里带 `*-db-init` 与 `minio`；不启用时迁移容器会报 `depends on undefined service minio`，所以两个 profile 一起带。

本机实测：Docker Hub 拉 `postgres:17-alpine` / `redis:7.4-alpine` 会超时，可用镜像覆盖文件指向已存在的镜像：

```yaml
# %TEMP%\sd-local-images.yaml
services:
  postgres:
    image: docker.m.daocloud.io/library/postgres:17-alpine
  redis:
    image: docker.m.daocloud.io/library/redis:7.4-alpine
```

```powershell
docker compose -f deploy/local/compose.yaml -f "$env:TEMP\sd-local-images.yaml" --profile platform --profile app up -d postgres redis
```

## 3. 对象存储

`minio/minio` 镜像当前拉不到（daocloud 拒绝、Hub 超时）。本机用已存在的 SeaweedFS 镜像起独立容器顶替：

```powershell
docker run -d --name shotdesigner-object-store -p 127.0.0.1:9333:8333 `
  -v sd-objectstore-data:/data -v "$env:TEMP\sd-s3:/etc/aigc" `
  docker.m.daocloud.io/chrislusf/seaweedfs@sha256:4b42c212543a0acd4c0e675215ecdcaf62a186ef98def76c7e12701871222d15 `
  server -dir=/data -s3 -s3.port=8333 -s3.config=/etc/aigc/s3.json
```

`%TEMP%\sd-s3\s3.json` 写一个本地身份（`sdlocal` / `sdlocal-secret-2026`），再建 bucket：

```powershell
curl.exe --aws-sigv4 "aws:amz:us-east-1:s3" --user "sdlocal:sdlocal-secret-2026" -X PUT http://127.0.0.1:9333/assets
```

> 这是本地替代方案；`deploy/local/compose.yaml` 里仍然写的是 `minio/minio:latest`，生产不跟这个走。

## 4. 跑迁移（四个库都要）

四个库分别由各自的迁移容器负责，缺一个就会出现「表不存在」的 503：

```powershell
docker compose -f deploy/local/compose.yaml -f "$env:TEMP\sd-local-images.yaml" --profile platform --profile app run --rm workspace-migrate
docker compose -f deploy/local/compose.yaml -f "$env:TEMP\sd-local-images.yaml" --profile platform --profile app run --rm production-migrate
docker compose -f deploy/local/compose.yaml -f "$env:TEMP\sd-local-images.yaml" --profile platform --profile app run --rm asset-migrate
docker compose -f deploy/local/compose.yaml -f "$env:TEMP\sd-local-images.yaml" --profile platform --profile app run --rm execution-migrate
```

迁移只增不改；容器输出里的 `NOTICE: ... does not exist, skipping` 可以忽略。

## 5. 编译并启动六个服务

```powershell
$env:GOPROXY = "https://goproxy.cn,direct"
pwsh -NoProfile -File deploy/local/start-local.ps1 -Action start -Build
pwsh -NoProfile -File deploy/local/start-local.ps1 -Action status
pwsh -NoProfile -File deploy/local/start-local.ps1 -Action stop
```

脚本做的事：读 `.env` → 组装每个服务的环境变量 → 从 `%TEMP%\sd-bin\*.exe` 拉起 → 打 `/ready`。
日志在 `%TEMP%\sd-logs\`，PID 记录在 `%TEMP%\sd-logs\pids.json`。
`-Action stop` 只停 `%TEMP%\sd-bin` 下同名可执行文件，不会误杀别的项目。

`execution` 在脚本里固定 `EXECUTION_UPSTREAM=modelcenter`：生成能力全部走模型中心，本地不再有第二套目录解析。
启动时缺 `MODEL_GATEWAY_BASE_URL`、`APP_PUBLIC_BASE_URL` 等会直接拒绝启动并在日志里写明缺项。

## 6. 前端指向真实 BFF

```powershell
$env:BFF_PROXY_TARGET = "http://127.0.0.1:8090"
cd apps\web
npm run dev -- --port 4300 --strictPort
```

打开 http://localhost:4300 。若之前指向过评审桩，先结束 4300 上的旧进程再起。

## 7. 接模型中心（`D:\ai-worker`）

应用侧只有一处配置：**设置 → 工作区与成员 → 模型中心接入**（Admin+ 可见）。
Key 由模型中心发放，粘贴后只回显末 4 位，落库加密；未接入时接口返回 `409 GATEWAY_KEY_MISSING`。

模型中心本机跑法（另一个仓库）：

```powershell
cd D:\ai-worker
$env:GOPROXY = "https://goproxy.cn,direct"
go build -o .cache\dev\gateway-runtime.exe ./cmd/gateway-runtime
go build -o .cache\dev\gateway-worker.exe  ./cmd/gateway-worker
go build -o .cache\dev\gateway-admin.exe   ./cmd/gateway-admin

# 8081 被占用时把 admin 挪到 18083，并让 runtime 指向它（进程环境优先于 -env-file）
Start-Process .cache\dev\gateway-admin.exe -ArgumentList '-env-file','".env.dev"' -Environment @{ ADMIN_ADDR = '127.0.0.1:18083' }
Start-Process .cache\dev\gateway-runtime.exe -ArgumentList '-env-file','".env.dev"' -Environment @{ ADMIN_SERVICE_URL = 'http://127.0.0.1:18083' }
Start-Process .cache\dev\gateway-worker.exe -ArgumentList '-env-file','".env.dev"'
```

验证 Key 与模型可见：

```powershell
$key = (Get-Content D:\ai-worker\.local\dev\image-app-key.txt -Raw).Trim()
curl.exe -s -H "Authorization: Bearer $key" http://127.0.0.1:8082/internal/ai/v1/models
```

拿到 Key 后填进设置页，前端阶段选择器与新建剧本的模型下拉就来自这里。

## 8. 验证清单

```powershell
foreach ($u in 'http://127.0.0.1:18082/ready','http://127.0.0.1:18081/ready','http://127.0.0.1:8084/ready','http://127.0.0.1:8085/ready','http://127.0.0.1:8090/ready') { (Invoke-WebRequest $u).StatusCode }
(Invoke-WebRequest 'http://localhost:4300/api/v1/me').Content
(Invoke-WebRequest 'http://localhost:4300/api/v1/comic-projects').Content
(Invoke-WebRequest 'http://localhost:4300/api/v1/gateway-models').Content
```

期望：五个 `/ready` 都 204；`/me` 返回 `{"actor_id":"user_dev","role":"owner","workspace_id":"ws_dev"}`；
`comic-projects` 返回真实库里的项目；`gateway-models` 返回模型中心可见模型（未接入时为 409，
模型中心不可用为 503，二者都不是应用故障）。

## 9. 已知缺口

- 模型中心目前只有图片模型（`gpt-image-2`）和视频模型（`h3-video-ref`），**没有文本模型**；解读/分镜等需要 chat 的阶段会报模型不存在，等选定供应商后补。
- 新建剧本要求五个字段非空（含文本/图片/视频模型），模型下拉读的是模型中心，未接入时无法新建。
- 真实计费生成只由人在页面上手动触发，脚本与迁移都不会调用上游。
- 迁移目前只在本机开发库执行过；其他环境要按各自流程再跑一遍。

## 10. 排错

| 现象 | 原因与处理 |
|---|---|
| 迁移报 `depends on undefined service minio` | 少了 `--profile platform` |
| `relation "projects" does not exist` / 列表 503 | `production-migrate` 没跑 |
| `/api/v1/gateway-models` 返回 409 | 工作区还没存 Key，去设置页填 |
| 返回 503 `GATEWAY_NOT_CONFIGURED` | 模型中心 runtime 没起或 `MODEL_GATEWAY_BASE_URL` 不对 |
| 模型中心 `/internal/ai/v1/models` 报 `AUTH_STATE_UNAVAILABLE` | runtime 连不上 admin（8081 被占时按第 7 节把 admin 挪到 18083） |
| `127.0.0.1:4300` 打不开 | 前端只接受 `http://localhost:4300` |
| 阶段页「未找到该剧集」 | 项目/剧集来自后端，需从项目页进入（直接深链时前端 store 还没加载） |
