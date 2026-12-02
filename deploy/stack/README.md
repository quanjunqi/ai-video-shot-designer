# 统一部署栈（镜序 Studio + 模型中心网关）

一个 Compose 项目 `aigc-stack`，一张固定网络 `aigc-net`。服务之间用 **服务名:端口**（内网域名）互调，
不再依赖宿主机 `127.0.0.1` 端口拼地址。

## 目录

| 文件 | 作用 |
|---|---|
| `compose.yaml` | 全部服务（镜序 6 个 + 前端 + 网关 3 个 + 各自的库/缓存/对象存储 + 一次性迁移） |
| `build.ps1` | 交叉编译 Linux 二进制到 `bin/`，构建前端到 `bin/web/` |
| `Dockerfile.service` | 通用运行镜像（alpine + 单个二进制，`ARG SERVICE` 选择） |
| `Dockerfile.web` | 前端镜像（nginx 静态托管 + `/api` 反代 `web-bff:8080`） |
| `nginx.conf` | 前端反代配置（含大文件上传/长超时，给图片视频资产用） |
| `.env` | 全部环境变量（含密钥，**已 gitignore**） |
| `s3-*.json` | 两个 SeaweedFS 的 S3 身份配置（已 gitignore） |

`bin/`、`s3-*.json`、`.env` 都是本机生成物，不进仓库。

## 启动

```powershell
# 1) 编二进制 + 前端（改了 Go / 前端代码后重跑）
pwsh -File D:\ai-video-shot-designer\deploy\stack\build.ps1

# 2) 起栈
docker compose --env-file D:\ai-video-shot-designer\deploy\stack\.env `
  -f D:\ai-video-shot-designer\deploy\stack\compose.yaml up -d

# 3) 看状态
docker compose -f D:\ai-video-shot-designer\deploy\stack\compose.yaml ps
```

入口：<http://localhost:4300>

## 内网域名一览（容器间）

| 调用方 → 被调方 | 地址 |
|---|---|
| web(nginx) → web-bff | `http://web-bff:8080`（`/api/` 反代） |
| web-bff → workspace / production / asset / execution | `http://workspace:8082`、`http://production:8081`、`http://asset:8084`、`http://execution:8085` |
| outbox-relay → execution | `http://execution:8085` |
| **execution → 模型中心** | `http://gateway-runtime:8082` |
| execution → asset | `http://asset:8084` |
| 各服务 → 镜序库/缓存/对象存储 | `postgres:5432`、`redis:6379`、`object-store:8333` |
| 网关 → 自己的库/缓存/对象存储 | `gateway-postgres:5432`、`gateway-redis:6379`、`gateway-object-store:8333` |
| 网关 admin ↔ runtime | `http://gateway-admin:18083`、`http://gateway-runtime:8082` |

## 两个容易踩的点（已处理）

1. **资产地址**：库里存的是浏览器地址 `http://localhost:4300/api/v1/assets/...`。容器里的 `localhost`
   是它自己，直接拉会 connection refused。execution 现在会把 `APP_PUBLIC_BASE_URL` 前缀换成
   `APP_INTERNAL_BASE_URL`（`http://web-bff:8080`）再下载，见 `mcFetchImage`/`rewriteInternalBase`。
2. **数据不迁移**：所有数据卷都是 `external`，直接挂已有卷——`shotdesigner_postgres-data`、
   `sd-objectstore-data`、`aigc-dev_postgres-data`、`aigc-dev_s3-data` 等，切容器化不动数据。

## 回滚到原生进程

旧容器没有被删除，只是停止了。回滚：

```powershell
docker compose -f D:\ai-video-shot-designer\deploy\stack\compose.yaml down
docker start shotdesigner-postgres-1 shotdesigner-redis-1 shotdesigner-object-store `
             aigc-dev-postgres-1 aigc-dev-redis-1 aigc-dev-object-store-1
# 再用 %TEMP%\sd-start.ps1 与 D:\ai-worker\scripts\dev.ps1 的方式拉起原生进程
```

## 一次性任务

`sd-db-init`、`sd-migrate-*`、`gw-migrate-*`、`gw-storage-init` 都是 `restart: "no"`，
`docker compose up` 跑完即退出（`ps` 里显示 Exited(0) 是正常）。迁移是幂等的，重复 `up` 不会重复执行建表。
