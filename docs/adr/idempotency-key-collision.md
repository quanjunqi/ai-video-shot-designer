# 并发点「生成」撞幂等键：任务建不出来

- 日期：2026-12-01
- 状态：已修复并重建，未重新发起付费生成

## 现象

角色阶段一次点生成，连续弹出三条：

```
生成失败：idempotency key was used with a different request
```

没有生成图，任务中心也看不到这三条任务。

## 根因

`execution` 服务在 `/v1/generate` 落任务时，幂等键是这么造的（三处一样）：

```go
idempotencyKey := fmt.Sprintf("gen-%d-%d", time.Now().UnixNano(), os.Getpid())
```

Windows 上 Go 的墙钟由系统时钟中断推进，**同一 tick（约 15.6ms）内连续调用
`time.Now().UnixNano()` 会返回同一个值**。本机实测：

```
calls=20000 distinct=1 duplicated_values=1 max_same_value=20000
```

也就是 2 万次连续调用只得到一个纳秒值。用户一次点批量生成，几个请求挤在同一个 tick 里，
拿到的 `gen-<nano>-<pid>` 完全相同；第一个请求插库成功，后面的 payload 不同（不同角色 /
不同 prompt），`jobs` 的唯一键冲突 → `hashInput` 比对不一致 → `ErrIdempotencyConflict`，
handler 又把这条英文错误原样塞进 500 `JOB_CREATE_FAILED`，前端只能把原文糊到 toast 上。

幂等键的语义是「同一次提交的重放去重」，不是「给请求编号」。掺时间戳既没有去重收益，
又引入了这种撞键。

## 修法

1. `internal/httpapi/idempotency.go` 新增 `newJobIdempotencyKey()`：16 字节 `crypto/rand`
   → `gen_<hex32>`；随机源不可读时退到「半随机 + 进程内自增」，保证不退化回同毫秒同键。
2. 三处调用点换掉：`handlers_generate_gateway.go` 的图片、视频分支，
   `handlers_generate.go` 的异步分支。
3. 撞键不再报 500：`errors.Is(err, job.ErrIdempotencyConflict)` → **409 `IDEMPOTENCY_CONFLICT`**，
   语义上是「键被复用了」而不是「服务坏了」。
4. 前端 `lib/error-messages.ts` 增加该错误码/原文的中文映射：
   「这次提交和同一时刻的另一条撞在了一起。本次没有扣费，直接重试一次即可」。

## 验证

- 本机 `time.Now().UnixNano()` 复用实测（上面那行输出）——证明旧键必然撞。
- 新增单测 `TestNewJobIdempotencyKeyIsUniqueUnderBurst`：连续 5000 个键互不重复、前缀与长度正确。
- `go vet ./...`、`go test ./...` 全绿；前端 `npm run gate` 全绿，`error-messages.test.ts` 增一条
  断言英文原文会被翻成中文、且不再出现 `was used with`。
- `start-local.ps1 -Action start -Build` 重建并重启，服务 `/ready` 全 204。

## 未做 / 边界

- 没有重新发起真实生成：验证只到单测与错误映射，真实是否恢复正常需要用户在页面再点一次生成确认。
- 同一 Job 重试仍复用 `job.ID` 作为上游幂等键（`modelcenter/client.go`），那条语义没变。
- `worker/purger.go` 的 `req_purge_<nano>` 只是审计 RequestID，不承担幂等，未改。
