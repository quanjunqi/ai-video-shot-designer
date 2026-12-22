package worker

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"shotdesigner/services/execution/internal/creds"
)

func TestModelCenterResumesWithoutResubmitting(t *testing.T) {
	h := newMCHarness(t, func(o *ModelCenterOptions) {}, func(w http.ResponseWriter, r *http.Request, h *mcHarness) {
		w.Header().Set("Content-Type", "application/json")
		if strings.HasSuffix(r.URL.Path, "/tasks/t-9") {
			_, _ = io.WriteString(w, `{"task_id":"t-9","config_id":"c-1","state":"failed","error_code":"UPSTREAM_REJECTED"}`)
			return
		}
		t.Errorf("modelcenter: unexpected %s %s", r.Method, r.URL.Path)
	})
	h.store.taskID = "t-9"
	j := imageJob(`{"runtime":{"prompt":"p","reference_images":[{"url":"data:image/png;base64,` + b64("X") + `"}]}}`)

	executeImageViaModelCenter(context.Background(), h.store, h.opts, j)

	if got := atomic.LoadInt32(&h.submits); got != 0 {
		t.Fatalf("续跑时提交次数 = %d，必须为 0", got)
	}
	done, ok, _, msg := h.store.snapshot()
	if !done || ok || !strings.Contains(msg, "UPSTREAM_REJECTED") {
		t.Fatalf("应落失败且带上游错误码，得到 done=%v ok=%v msg=%q", done, ok, msg)
	}
}

// 提交结果未知（网络层就断了）：**不能重发**，必须落失败、不走重试、并把「未重发」写进错误文案。
func TestModelCenterSubmitUnknownIsNotResubmitted(t *testing.T) {
	store := &fakeMCStore{}
	credSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"apiKey":"k-1"}`)
	}))
	defer credSrv.Close()
	mc := ModelCenterOptions{
		BaseURL:        "https://mc.test",
		ImageModelCode: "img-code",
		PublicBaseURL:  "https://app.test",
		Creds:          creds.NewClient(credSrv.URL, "t"),
		HTTP: &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return nil, io.ErrUnexpectedEOF
		})},
		PollInterval: time.Millisecond,
	}
	executeImageViaModelCenter(context.Background(), store, mc, imageJob(`{"runtime":{"prompt":"p"}}`))
	done, ok, _, msg := store.snapshot()
	if !done || ok || !strings.Contains(msg, "NOT resubmitted") {
		t.Fatalf("提交未知应落失败且声明不重发，得到 done=%v ok=%v msg=%q", done, ok, msg)
	}
	if store.retryCalls != 0 {
		t.Fatalf("提交未知绝不能走重试（retryCalls=%d）", store.retryCalls)
	}
}

// 网关把任务钉在 unknown + submitting（提交阶段就没拿到上游任务号）时，
// 再轮询也不会变：必须当场失败并提示去核实，不能让界面一直转圈。
func TestModelCenterSubmitUnknownStateStopsSpinning(t *testing.T) {
	h := newMCHarness(t, func(*ModelCenterOptions) {}, func(w http.ResponseWriter, _ *http.Request, _ *mcHarness) {
		_, _ = io.WriteString(w, `{"task_id":"t-1","config_id":"c-1","state":"unknown","phase":"submitting","error_code":"UPSTREAM_RESULT_UNKNOWN"}`)
	})
	executeImageViaModelCenter(context.Background(), h.store, h.opts, imageJob(`{"runtime":{"prompt":"p"}}`))
	done, ok, _, msg := h.store.snapshot()
	if !done || ok || !strings.Contains(msg, "提交结果未知") {
		t.Fatalf("unknown@submitting 应当立刻失败并说明原因，得到 done=%v ok=%v msg=%q", done, ok, msg)
	}
	if submits := atomic.LoadInt32(&h.submits); submits != 1 {
		t.Fatalf("只能提交一次，实际 %d", submits)
	}
}

// 轮询到 45 分钟截止、网关把任务钉在 unknown@polling：上游可能仍在跑，
// 但不能一直转圈——当场如实失败，且绝不重发。
func TestModelCenterPollUnknownStateFailsWithoutResubmit(t *testing.T) {
	h := newMCHarness(t, func(*ModelCenterOptions) {}, func(w http.ResponseWriter, _ *http.Request, _ *mcHarness) {
		_, _ = io.WriteString(w, `{"task_id":"t-1","config_id":"c-1","state":"unknown","phase":"polling","error_code":"UPSTREAM_RESULT_UNKNOWN","upstream_task_id":"up-1"}`)
	})
	executeImageViaModelCenter(context.Background(), h.store, h.opts, imageJob(`{"runtime":{"prompt":"p"}}`))
	done, ok, _, msg := h.store.snapshot()
	if !done || ok || !strings.Contains(msg, "轮询超时仍未拿到结果") {
		t.Fatalf("unknown@polling 应立刻失败并说明上游可能仍在跑，得到 done=%v ok=%v msg=%q", done, ok, msg)
	}
	if submits := atomic.LoadInt32(&h.submits); submits != 1 {
		t.Fatalf("已拿到任务号的任务只能提交一次，实际 %d", submits)
	}
}

// 没有项目/剧集归属就连提交都不该发：否则上游生成完、落盘时才失败（视频白花钱）。
func TestModelCenterMissingOwnershipFailsBeforeSubmit(t *testing.T) {
	h := newMCHarness(t, func(*ModelCenterOptions) {}, nil)
	j := imageJob(`{"runtime":{"prompt":"p"}}`)
	j.EpisodeID = ""
	executeImageViaModelCenter(context.Background(), h.store, h.opts, j)
	done, ok, _, msg := h.store.snapshot()
	if !done || ok || !strings.Contains(msg, "project_id") {
		t.Fatalf("缺归属应在提交前失败，得到 done=%v ok=%v msg=%q", done, ok, msg)
	}
	if submits := atomic.LoadInt32(&h.submits); submits != 0 {
		t.Fatalf("缺归属时不应提交，实际 %d 次", submits)
	}
}

// 工作区没配 Key：配置类失败，不给重试机会（重试也不会变好），提示要可操作。
func TestModelCenterMissingKeyIsTerminal(t *testing.T) {
	credSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(404)
	}))
	defer credSrv.Close()
	store := &fakeMCStore{}
	mc := ModelCenterOptions{Creds: creds.NewClient(credSrv.URL, "t"), PollInterval: time.Millisecond, PublicBaseURL: "https://app.test", ImageModelCode: "img-code"}
	executeImageViaModelCenter(context.Background(), store, mc, imageJob(`{"runtime":{"prompt":"p"}}`))
	done, ok, _, msg := store.snapshot()
	if !done || ok || !strings.Contains(msg, "未配置模型中心访问 Key") {
		t.Fatalf("应为终态配置失败，得到 done=%v ok=%v msg=%q", done, ok, msg)
	}
	if store.retryCalls != 0 {
		t.Fatalf("配置类失败不应重试，retryCalls=%d", store.retryCalls)
	}
}

// 019 没跑（读 gateway_task_id 报错）：必须失败并指向迁移，不能当作「没提交过」去重发。
func TestModelCenterMissingMigrationIsTerminal(t *testing.T) {
	store := &fakeMCStore{gatewayErr: io.EOF}
	mc := ModelCenterOptions{Creds: creds.NewClient("http://x.invalid", "t"), PublicBaseURL: "https://app.test", ImageModelCode: "img-code"}
	executeImageViaModelCenter(context.Background(), store, mc, imageJob(`{"runtime":{"prompt":"p"}}`))
	done, ok, _, msg := store.snapshot()
	if !done || ok || !strings.Contains(msg, "migration 019") {
		t.Fatalf("应为终态且指向 019，得到 done=%v ok=%v msg=%q", done, ok, msg)
	}
}

// 任务里带来 model_code（阶段上选的）：提交必须用它，而不是部署配置里的 ImageModelCode。
func TestModelCenterUsesRuntimeModelCode(t *testing.T) {
	h := newMCHarness(t, func(o *ModelCenterOptions) {}, func(w http.ResponseWriter, r *http.Request, h *mcHarness) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/tasks/t-1"):
			_, _ = io.WriteString(w, `{"task_id":"t-1","config_id":"c-1","state":"succeeded","files":[{"file_id":"out-1","width":8,"height":8,"bytes":9}]}`)
		case strings.HasSuffix(r.URL.Path, "/files/out-1/download"):
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write([]byte("PRODUCT"))
		default:
			t.Errorf("modelcenter: unexpected %s %s", r.Method, r.URL.Path)
			w.WriteHeader(404)
		}
	})
	executeImageViaModelCenter(context.Background(), h.store, h.opts,
		imageJob(`{"modelId":"ignored","runtime":{"prompt":"雾夜钟楼","model_code":"stage-pick"}}`))

	if _, ok, _, msg := h.store.snapshot(); !ok {
		t.Fatalf("应成功，msg=%q", msg)
	}
	if h.submitBody["model_code"] != "stage-pick" {
		t.Fatalf("提交体应使用任务里的 model_code，实际 = %+v", h.submitBody)
	}
}

// 任务和部署配置都没有模型码：明确失败，不猜一个模型去花钱，也不提交。
func TestModelCenterMissingModelCodeIsTerminal(t *testing.T) {
	h := newMCHarness(t, func(o *ModelCenterOptions) { o.ImageModelCode = "" }, nil)
	executeImageViaModelCenter(context.Background(), h.store, h.opts, imageJob(`{"runtime":{"prompt":"雾夜钟楼"}}`))
	done, ok, _, msg := h.store.snapshot()
	if !done || ok || !strings.Contains(msg, "image model code is not configured") {
		t.Fatalf("应为终态并说明缺模型码，得到 done=%v ok=%v msg=%q", done, ok, msg)
	}
	if got := atomic.LoadInt32(&h.submits); got != 0 {
		t.Fatalf("缺模型码不应提交，submits=%d", got)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func b64(s string) string {
	// 测试用最小实现：标准 base64，避免再引一个包到测试文件顶部。
	const table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
	var b strings.Builder
	data := []byte(s)
	for i := 0; i < len(data); i += 3 {
		var n uint32
		rem := len(data) - i
		n = uint32(data[i]) << 16
		if rem > 1 {
			n |= uint32(data[i+1]) << 8
		}
		if rem > 2 {
			n |= uint32(data[i+2])
		}
		b.WriteByte(table[(n>>18)&63])
		b.WriteByte(table[(n>>12)&63])
		if rem > 1 {
			b.WriteByte(table[(n>>6)&63])
		} else {
			b.WriteByte('=')
		}
		if rem > 2 {
			b.WriteByte(table[n&63])
		} else {
			b.WriteByte('=')
		}
	}
	return b.String()
}

// 已提交任务只是轮询读不到上游：绝不重发（上游可能已在生成并计费），
// 而是请网关把它捞回轮询续查，续查成功后继续等结果。
func TestModelCenterSubmitConnectFailureDoesNotRecoverOrResubmit(t *testing.T) {
	recoveries := int32(0)
	h := newMCHarness(t, func(*ModelCenterOptions) {}, func(w http.ResponseWriter, r *http.Request, _ *mcHarness) {
		if strings.HasSuffix(r.URL.Path, "/delivery-recovery") {
			atomic.AddInt32(&recoveries, 1)
			t.Error("pre-connection failure has no original delivery to recover")
		}
		_, _ = io.WriteString(w, `{"task_id":"t-1","config_id":"c-1","state":"failed","phase":"submitting","error_code":"UPSTREAM_CONNECT_FAILED"}`)
	})
	executeImageViaModelCenter(context.Background(), h.store, h.opts, imageJob(`{"runtime":{"prompt":"p"}}`))
	done, ok, _, msg := h.store.snapshot()
	if !done || ok || atomic.LoadInt32(&recoveries) != 0 || atomic.LoadInt32(&h.submits) != 1 {
		t.Fatalf("must stop without recovery or resubmission: done=%v ok=%v recoveries=%d", done, ok, atomic.LoadInt32(&recoveries))
	}
	if !strings.Contains(msg, "请求未送达上游") || !strings.Contains(msg, "gateway_task_id=t-1") {
		t.Fatalf("missing precise submission outcome: %q", msg)
	}
}

func TestModelCenterPollConnectFailureAsksGatewayToResume(t *testing.T) {
	recoveries := int32(0)
	h := newMCHarness(t, func(*ModelCenterOptions) {}, func(w http.ResponseWriter, r *http.Request, h *mcHarness) {
		if strings.HasSuffix(r.URL.Path, "/delivery-recovery") {
			atomic.AddInt32(&recoveries, 1)
			_, _ = io.WriteString(w, `{"task_id":"t-1","config_id":"c-1","state":"processing"}`)
			return
		}
		if strings.HasSuffix(r.URL.Path, "/tasks/t-1") {
			// 续查后上游恢复：第二次轮询即完成。
			if atomic.LoadInt32(&recoveries) == 0 {
				_, _ = io.WriteString(w, `{"task_id":"t-1","config_id":"c-1","state":"failed","phase":"polling","error_code":"UPSTREAM_CONNECT_FAILED"}`)
				return
			}
			_, _ = io.WriteString(w, `{"task_id":"t-1","config_id":"c-1","state":"succeeded","files":[{"file_id":"out-1","width":1024,"height":576,"bytes":9}]}`)
			return
		}
		if strings.HasSuffix(r.URL.Path, "/files/out-1/download") {
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write([]byte("PRODUCT"))
			return
		}
		t.Errorf("modelcenter: unexpected %s %s", r.Method, r.URL.Path)
		w.WriteHeader(404)
	})
	executeImageViaModelCenter(context.Background(), h.store, h.opts, imageJob(`{"runtime":{"prompt":"p"}}`))

	done, ok, _, msg := h.store.snapshot()
	if atomic.LoadInt32(&recoveries) == 0 {
		t.Fatalf("应请网关续查而不是重发，recoveries=0")
	}
	if atomic.LoadInt32(&h.submits) != 1 {
		t.Fatalf("续查路径不能重新提交，submits=%d", h.submits)
	}
	if !done || !ok {
		t.Fatalf("续查后应正常完成，得到 done=%v ok=%v msg=%q", done, ok, msg)
	}
}

// 续查次数用尽：如实说「可能已生成并计费、勿直接重发」，绝不落成「未计费可重来」。
func TestModelCenterPollConnectFailureExhaustedIsHonest(t *testing.T) {
	// 网关续查也失败，直接走「续查不动」的终态分支。
	h := newMCHarness(t, func(*ModelCenterOptions) {}, func(w http.ResponseWriter, r *http.Request, _ *mcHarness) {
		if strings.HasSuffix(r.URL.Path, "/delivery-recovery") {
			w.WriteHeader(409)
			_, _ = io.WriteString(w, `{"error":{"code":"DELIVERY_RECOVERY_UNAVAILABLE","message":"上游暂不可达"}}`)
			return
		}
		_, _ = io.WriteString(w, `{"task_id":"t-1","config_id":"c-1","state":"failed","error_code":"UPSTREAM_CONNECT_FAILED"}`)
	})
	executeImageViaModelCenter(context.Background(), h.store, h.opts, imageJob(`{"runtime":{"prompt":"p"}}`))
	done, ok, _, msg := h.store.snapshot()
	if !done || ok {
		t.Fatalf("续查失败应落终态失败，得到 done=%v ok=%v msg=%q", done, ok, msg)
	}
	if !strings.Contains(msg, "请勿重发") || !strings.Contains(msg, "gateway_task_id") {
		t.Fatalf("终态文案应说明已提交、勿重发，得到 %q", msg)
	}
}

// 幂等键只在重试时换：首次仍是 Job ID，保证「同一 Job 首投」不产生两个网关任务。
func TestSubmitIdempotencyKeyOnlyChangesOnRetry(t *testing.T) {
	j := imageJob(`{"runtime":{"prompt":"p"}}`)
	first := submitIdempotencyKey(j)
	j.Attempt = 2
	if first != j.ID {
		t.Fatalf("首投幂等键必须是 Job ID，得到 %q", first)
	}
	if got := submitIdempotencyKey(j); got == first || !strings.Contains(got, j.ID) {
		t.Fatalf("重试幂等键应带 attempt 后缀，得到 %q", got)
	}
}

// 容器化后「对外地址」在容器里是它自己：下载参考图前必须换成内网地址，
// 否则 execution 会去拉 http://localhost:4300 而拿到 connection refused。
func TestRewriteInternalBase(t *testing.T) {
	cases := []struct{ raw, want string }{
		{"http://localhost:4300/api/v1/assets/ast_1/content", "http://web-bff:8080/api/v1/assets/ast_1/content"},
		{"http://localhost:4300", "http://web-bff:8080"},
		{"https://cdn.example.com/a.png", "https://cdn.example.com/a.png"},
		{"http://localhost:43000/api/v1/assets/x", "http://localhost:43000/api/v1/assets/x"},
	}
	for _, c := range cases {
		if got := rewriteInternalBase(c.raw, "http://localhost:4300", "http://web-bff:8080"); got != c.want {
			t.Fatalf("rewrite %q => %q, want %q", c.raw, got, c.want)
		}
	}
	// 未配置内网地址（同机部署）时原样返回。
	if got := rewriteInternalBase("http://localhost:4300/a", "http://localhost:4300", ""); got != "http://localhost:4300/a" {
		t.Fatalf("空内网地址不应改写，得到 %q", got)
	}
}
