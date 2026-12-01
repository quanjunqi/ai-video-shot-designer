package httpapi

import (
	"strings"
	"testing"
)

// 幂等键必须并发唯一：以前用「纳秒 + pid」，Windows 的墙钟按系统定时器 tick 前进，
// 同一 tick 内的连续调用会拿到同一个纳秒值 —— 用户一次点批量生成，几个任务挤在
// 同一 tick 里就会撞键，后到的因为内容不同被判 conflict，任务建不出来。
func TestNewJobIdempotencyKeyIsUniqueUnderBurst(t *testing.T) {
	const n = 5000
	seen := make(map[string]struct{}, n)
	for i := 0; i < n; i++ {
		key := newJobIdempotencyKey()
		if !strings.HasPrefix(key, "gen_") {
			t.Fatalf("key %q 缺少 gen_ 前缀", key)
		}
		if len(key) < 20 {
			t.Fatalf("key %q 太短，不像随机值", key)
		}
		if _, dup := seen[key]; dup {
			t.Fatalf("第 %d 次生成了重复的幂等键 %q", i, key)
		}
		seen[key] = struct{}{}
	}
}
