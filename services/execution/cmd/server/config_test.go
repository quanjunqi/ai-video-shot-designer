package main

import (
	"context"
	"testing"
	"time"
)

// TASK-PROC-006 判据 7：装配的**默认值**分支。
//
// 为什么这些默认值值得锁：它们决定"没配时会怎样"——保留期清理默认关闭、
// 并发上限默认 8、监听地址默认 8085。任何一条被无意改动都会改变线上行为，
// 而"改配置默认值"在 diff 里看起来无关紧要。
//
// 注：`New` 的**必填缺失/部分配置**分支需要真实 DB（pgxpool.New + Ping），
// 属集成测试范畴，本文件只覆盖纯函数面（ConfigFromEnv 与两个 env 工具）。
func TestConfigFromEnvDefaults(t *testing.T) {
	// 清空全部相关变量，验证"什么都不配"时的默认值。
	for _, k := range []string{
		"EXECUTION_LISTEN_ADDR", "EXECUTION_MAX_CONCURRENT_JOBS",
		"EXECUTION_AUDIT_RETENTION_DAYS", "EXECUTION_AUDIT_FAILURE_RETENTION_DAYS",
		"EXECUTION_AUDIT_PURGE_INTERVAL", "EXECUTION_DATABASE_URL", "EXECUTION_INTERNAL_TOKEN",
		"ASSET_BASE_URL", "ASSET_INTERNAL_TOKEN",
		"EXECUTION_UPSTREAM", "MODEL_GATEWAY_BASE_URL",
		"MODEL_GATEWAY_IMAGE_MODEL_CODE", "MODEL_GATEWAY_TEXT_MODEL_CODE",
	} {
		t.Setenv(k, "")
	}
	cfg := ConfigFromEnv()

	if cfg.Addr != "0.0.0.0:8085" {
		t.Fatalf("Addr 默认值应为 0.0.0.0:8085，得到 %q", cfg.Addr)
	}
	if cfg.MaxConcurrent != 8 {
		t.Fatalf("MaxConcurrent 默认值应为 8，得到 %d", cfg.MaxConcurrent)
	}
	// ★ 保留期默认必须为 0（= 清理不启动）。这条与 app_test.go 的
	// 「只认正数」不变量互为表里：D6 的 fail-safe 建立在两者之上。
	if cfg.AuditSuccess != 0 || cfg.AuditFailure != 0 {
		t.Fatalf("保留期默认应为 0（清理不启动），得到 success=%d failure=%d", cfg.AuditSuccess, cfg.AuditFailure)
	}
	if cfg.PurgeInterval != 24*time.Hour {
		t.Fatalf("清理间隔默认应为 24h，得到 %v", cfg.PurgeInterval)
	}
	if cfg.DSN != "" || cfg.Token != "" {
		t.Fatal("未配置时 DSN/Token 应为空（由 New 负责校验并退出）")
	}
}

// 配了就用配的（默认值不得覆盖显式配置）。
func TestConfigFromEnvHonorsExplicitValues(t *testing.T) {
	t.Setenv("EXECUTION_LISTEN_ADDR", "127.0.0.1:9999")
	t.Setenv("EXECUTION_MAX_CONCURRENT_JOBS", "3")
	t.Setenv("EXECUTION_AUDIT_RETENTION_DAYS", "30")
	t.Setenv("EXECUTION_AUDIT_PURGE_INTERVAL", "1h")

		cfg := ConfigFromEnv()
	if cfg.Addr != "127.0.0.1:9999" || cfg.MaxConcurrent != 3 ||
		cfg.AuditSuccess != 30 || cfg.PurgeInterval != time.Hour {
		t.Fatalf("显式配置未被采用：%+v", cfg)
	}
}

// ADR-011 P1-a：执行面开关。三条不变量合起来才算「开关骨架落地」——
//  1. 不写就是 legacy（老部署/老 env 一个键都不加也照旧跑，默认值不得改变既有行为）；
//  2. 只认两个值，拼错就启动失败（不能把 "modelCenter"/"model-center" 猜成某个分支）；
//  3. modelcenter 在 P1-c 落地前**必须明确拒绝启动**，而不是「启动成功但任务照旧走 legacy」。
func TestNormalizeUpstream(t *testing.T) {
	cases := []struct {
		raw  string
		want string
		ok   bool
	}{
		{"", UpstreamLegacy, true},
		{"legacy", UpstreamLegacy, true},
		{"  Legacy  ", UpstreamLegacy, true},
		{"modelcenter", UpstreamModelCenter, true},
		{"MODELCENTER", UpstreamModelCenter, true},
		{"model-center", "", false},
		{"gateway", "", false},
	}
	for _, c := range cases {
		got, err := normalizeUpstream(c.raw)
		if c.ok && (err != nil || got != c.want) {
			t.Fatalf("normalizeUpstream(%q) = (%q, %v)，期望 %q", c.raw, got, err, c.want)
		}
		if !c.ok && err != ErrUpstreamInvalid {
			t.Fatalf("normalizeUpstream(%q) 应返回 ErrUpstreamInvalid，得到 %v", c.raw, err)
		}
	}
}

func TestConfigFromEnvUpstream(t *testing.T) {
	t.Setenv("EXECUTION_UPSTREAM", "")
	t.Setenv("MODEL_GATEWAY_IMAGE_MODEL_CODE", "")
	t.Setenv("MODEL_GATEWAY_TEXT_MODEL_CODE", "")
	if cfg := ConfigFromEnv(); cfg.Upstream != "" || cfg.ImageModelCode != "" || cfg.TextModelCode != "" {
		t.Fatalf("未配置时应为空串：%+v", cfg)
	}

	t.Setenv("EXECUTION_UPSTREAM", "legacy")
	t.Setenv("MODEL_GATEWAY_IMAGE_MODEL_CODE", "img-code-a")
	t.Setenv("MODEL_GATEWAY_TEXT_MODEL_CODE", "txt-code-a")
	cfg := ConfigFromEnv()
	if cfg.Upstream != "legacy" || cfg.ImageModelCode != "img-code-a" || cfg.TextModelCode != "txt-code-a" {
		t.Fatalf("显式配置未被采用：%+v", cfg)
	}
}

// New 的开关分支必须在连库之前判定，因此这里不需要真实数据库也能锁住行为。
func TestNewValidatesUpstreamBeforeDB(t *testing.T) {
	// 开关切了但依赖没配齐：必须启动失败（否则任务会在运行时莫名失败），且不静默回落 legacy。
	if _, err := New(context.Background(), Config{Upstream: "modelcenter"}, nil); err != ErrUpstreamNotConfigured {
		t.Fatalf("modelcenter 缺依赖应返回 ErrUpstreamNotConfigured，得到 %v", err)
	}
	if _, err := New(context.Background(), Config{Upstream: "model-center"}, nil); err != ErrUpstreamInvalid {
		t.Fatalf("非法取值应返回 ErrUpstreamInvalid，得到 %v", err)
	}
	// 依赖齐全的 modelcenter 必须继续走「连库」这条线，而不是在开关处被拒：
	// 这里没有 DB，所以期望得到的是连库失败之前的必填校验（DSN/Token 缺失）。
	full := Config{
		Upstream:        "modelcenter",
		ModelGatewayURL: "http://127.0.0.1:8082",
		ImageModelCode:  "img-code",
		PublicBaseURL:   "https://example.test",
		AssetBaseURL:    "http://127.0.0.1:8084",
		AssetToken:      "t",
		WorkspaceURL:    "http://127.0.0.1:8082",
		WorkspaceToken:  "t",
	}
	if _, err := New(context.Background(), full, nil); err != ErrMissingRequired {
		t.Fatalf("依赖齐全时应走到必填校验（ErrMissingRequired），得到 %v", err)
	}
}
