package httpapi

import (
	"crypto/rand"
	"encoding/hex"
	"sync/atomic"
)

// jobIdempotencySeq 兜底用：随机源读失败时避免退化成「同一毫秒同一键」。
var jobIdempotencySeq atomic.Uint64

// newJobIdempotencyKey 生成一次生成请求的幂等键。
//
// 这里以前是 `gen-<UnixNano>-<pid>`：Windows 上 time.Now() 的墙钟由系统定时器推进，
// 同一 tick（约 15.6ms）内的连续调用会拿到**同一个纳秒值**。用户一次点「批量生成」，
// 几个请求挤在同一个 tick 里就会撞键，后到的因为 payload 不同被判
// `idempotency key was used with a different request`，任务根本建不出来。
// 幂等键的用途是「同一次提交重放」，不是「给请求编号」，所以直接用随机值，
// 不再掺时间。
func newJobIdempotencyKey() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err == nil {
		return "gen_" + hex.EncodeToString(b[:])
	}
	return "gen_" + hex.EncodeToString(b[:8]) + "-" + itoaUint(jobIdempotencySeq.Add(1))
}

func itoaUint(v uint64) string {
	if v == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for v > 0 {
		i--
		buf[i] = byte('0' + v%10)
		v /= 10
	}
	return string(buf[i:])
}
