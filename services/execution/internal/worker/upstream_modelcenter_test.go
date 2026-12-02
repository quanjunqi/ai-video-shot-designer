package worker

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"shotdesigner/services/execution/internal/artifact"
	"shotdesigner/services/execution/internal/creds"
	"shotdesigner/services/execution/internal/job"
	"shotdesigner/services/execution/internal/modelcenter"
)

// fakeMCStore 是 mcStore 的内存实现：只记录这条分支真正用到的四个动作。
type fakeMCStore struct {
	mu          sync.Mutex
	taskID      string
	fileIDs     []string
	gatewayErr  error
	recordErr   error
	recordCalls int
	completed   bool
	succeeded   bool
	result      json.RawMessage
	errMsg      string
	retryCalls  int
	retryResult bool
}

func (f *fakeMCStore) GatewayTask(context.Context, string) (string, []string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.taskID, f.fileIDs, f.gatewayErr
}

func (f *fakeMCStore) RecordGatewayTask(_ context.Context, _ string, taskID string, fileIDs []string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.recordErr != nil {
		return f.recordErr
	}
	f.taskID, f.fileIDs = taskID, fileIDs
	f.recordCalls++
	return nil
}

func (f *fakeMCStore) Complete(_ context.Context, _ string, succeeded bool, result json.RawMessage, errMsg string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.completed, f.succeeded, f.result, f.errMsg = true, succeeded, result, errMsg
	return nil
}

func (f *fakeMCStore) FailOrRetry(context.Context, string, string, float64) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.retryCalls++
	return f.retryResult, nil
}

func (f *fakeMCStore) snapshot() (bool, bool, json.RawMessage, string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.completed, f.succeeded, f.result, f.errMsg
}

// mcHarness 组装三个被调方：workspace（reveal Key）、模型中心、asset；参考图单独一台。
type mcHarness struct {
	store      *fakeMCStore
	opts       ModelCenterOptions
	submitBody map[string]any
	submits    int32
	polls      int32
	closeFns   []func()
}

func newMCHarness(t *testing.T, opts func(*ModelCenterOptions), mcHandler func(w http.ResponseWriter, r *http.Request, h *mcHarness)) *mcHarness {
	t.Helper()
	h := &mcHarness{store: &fakeMCStore{}}

	credSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/model-gateway-access/reveal") {
			t.Errorf("creds: unexpected %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"apiKey":"k-1"}`)
	}))
	h.closeFns = append(h.closeFns, credSrv.Close)

	refSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write([]byte("REFERENCE"))
	}))
	h.closeFns = append(h.closeFns, refSrv.Close)

	assetSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/uploads"):
			w.WriteHeader(201)
			_, _ = io.WriteString(w, `{"id":"upl_1","object_key":"k","status":"uploading"}`)
		case r.Method == http.MethodPut && strings.Contains(r.URL.Path, "/content"):
			w.WriteHeader(http.StatusNoContent)
		case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/commit"):
			_, _ = io.WriteString(w, `{"id":"ast_1","object_key":"k","byte_size":9,"status":"ready"}`)
		default:
			t.Errorf("asset: unexpected %s %s", r.Method, r.URL.Path)
			w.WriteHeader(404)
		}
	}))
	h.closeFns = append(h.closeFns, assetSrv.Close)

	mcSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == modelcenter.BasePath+"/files":
			if err := r.ParseMultipartForm(4 << 20); err != nil {
				t.Errorf("files: %v", err)
			}
			w.WriteHeader(201)
			_, _ = io.WriteString(w, `{"file_id":"ref-1","width":8,"height":8,"bytes":9,"mime":"image/png"}`)
		case r.Method == http.MethodPost && r.URL.Path == modelcenter.BasePath+"/images":
			raw, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(raw, &h.submitBody)
			atomic.AddInt32(&h.submits, 1)
			w.WriteHeader(http.StatusAccepted)
			_, _ = io.WriteString(w, `{"task_id":"t-1","config_id":"c-1","state":"queued","error_code":null}`)
		default:
			atomic.AddInt32(&h.polls, 1)
			mcHandler(w, r, h)
		}
	}))
	h.closeFns = append(h.closeFns, mcSrv.Close)

	h.opts = ModelCenterOptions{
		BaseURL:        mcSrv.URL,
		ImageModelCode: "img-code",
		PublicBaseURL:  "https://app.test",
		Creds:          creds.NewClient(credSrv.URL, "internal-token"),
		HTTP:           mcSrv.Client(),
		Downloader:     refSrv.Client(),
		Artifacts: &artifact.Client{
			AssetBaseURL: assetSrv.URL,
			Token:        "asset-token",
			AssetHTTP:    assetSrv.Client(),
		},
		PollInterval: 5 * time.Millisecond,
	}
	if opts != nil {
		opts(&h.opts)
	}
	// 供 handler 拼参考图地址（避免测试里再起一台）。
	h.opts.Downloader = refSrv.Client()
	t.Cleanup(func() {
		for _, f := range h.closeFns {
			f()
		}
	})
	return h
}

func imageJob(payload string) job.Job {
	if payload == "" {
		payload = `{"modelId":"logical-image-model","runtime":{"prompt":"雾夜钟楼","aspect_ratio":"16:9","reference_images":[{"url":"` + "%REF%" + `","role":"identity"}]}}`
	}
	return job.Job{
		ID:            "job_1",
		Kind:          "image",
		WorkspaceID:   "ws_1",
		ProjectID:     "p_1",
		EpisodeID:     "e_1",
		IntentPayload: json.RawMessage(payload),
	}
}

// 主路径：参考图先上传拿 file_id → 提交用 generate + reference_file_ids → 轮询到 succeeded →
// 下载 → 转存 → 结果里是浏览器可达的绝对 URL，且不出现 modelId（应用不感知模型）。
// 注意：带参考图是「生成」不是「编辑」——网关的 edit 只收 source_file_id，不收参考图。
func TestModelCenterImageHappyPath(t *testing.T) {
	var refURL string
	h := newMCHarness(t, func(o *ModelCenterOptions) {}, func(w http.ResponseWriter, r *http.Request, h *mcHarness) {
		w.Header().Set("Content-Type", "application/json")
		if strings.HasSuffix(r.URL.Path, "/tasks/t-1") {
			if atomic.LoadInt32(&h.polls) < 2 {
				_, _ = io.WriteString(w, `{"task_id":"t-1","config_id":"c-1","state":"processing"}`)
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
	// 参考图地址用 harness 内部的 ref 服务：这里直接塞一个字面 data URL 更稳，不依赖外部。
	refURL = "data:image/png;base64," + b64("REFERENCE")
	j := imageJob(`{"modelId":"logical-image-model","runtime":{"prompt":"雾夜钟楼","aspect_ratio":"16:9","reference_images":[{"url":"` + refURL + `","role":"identity"}]}}`)

	executeImageViaModelCenter(context.Background(), h.store, h.opts, j)

	done, ok, raw, msg := h.store.snapshot()
	if !done || !ok {
		t.Fatalf("应成功完成，得到 done=%v ok=%v msg=%q", done, ok, msg)
	}
	if got := atomic.LoadInt32(&h.submits); got != 1 {
		t.Fatalf("提交次数 = %d，应为 1", got)
	}
	if h.submitBody["model_code"] != "img-code" || h.submitBody["operation"] != "generate" {
		t.Fatalf("提交体 = %+v（带参考图必须走 generate，走 edit 会被网关拒绝）", h.submitBody)
	}
	in, _ := h.submitBody["input"].(map[string]any)
	if in["aspect_ratio"] != "16:9" || in["prompt"] != "雾夜钟楼" {
		t.Fatalf("input = %+v", in)
	}
	ids, _ := in["reference_file_ids"].([]any)
	if len(ids) != 1 || ids[0] != "ref-1" {
		t.Fatalf("reference_file_ids = %+v（必须是模型中心返回的 file_id，不是本地 asset id）", in["reference_file_ids"])
	}
	if h.store.taskID != "t-1" || len(h.store.fileIDs) != 1 || h.store.fileIDs[0] != "ref-1" {
		t.Fatalf("落库锚点 = task:%q files:%+v", h.store.taskID, h.store.fileIDs)
	}

	var payload mcResultPayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		t.Fatalf("result payload: %v", err)
	}
	if payload.Result["output.image_urls.0"] != "https://app.test/api/v1/assets/ast_1/content" {
		t.Fatalf("产物 URL = %v", payload.Result["output.image_urls.0"])
	}
	var probe map[string]any
	_ = json.Unmarshal(raw, &probe)
	if _, exists := probe["modelId"]; exists {
		t.Fatal("结果里不应出现 modelId（应用不感知模型）")
	}
}

// 原图编辑：只带 source_image（不带参考图）时必须发 edit + source_file_id，
// 这是网关契约里「基于一张原图改」的唯一合法形状。
func TestModelCenterSourceImageUsesEdit(t *testing.T) {
	h := newMCHarness(t, func(o *ModelCenterOptions) {}, func(w http.ResponseWriter, r *http.Request, h *mcHarness) {
		w.Header().Set("Content-Type", "application/json")
		if strings.HasSuffix(r.URL.Path, "/tasks/t-1") {
			_, _ = io.WriteString(w, `{"task_id":"t-1","config_id":"c-1","state":"failed","error_code":"STOP_FOR_TEST"}`)
			return
		}
		t.Errorf("modelcenter: unexpected %s %s", r.Method, r.URL.Path)
	})
	j := imageJob(`{"runtime":{"prompt":"改一下","source_image":"data:image/png;base64,` + b64("SRC") + `"}}`)

	executeImageViaModelCenter(context.Background(), h.store, h.opts, j)

	if h.submitBody["operation"] != "edit" {
		t.Fatalf("只带原图必须走 edit，提交体 = %+v", h.submitBody)
	}
	in, _ := h.submitBody["input"].(map[string]any)
	if in["source_file_id"] == "" || in["source_file_id"] == nil {
		t.Fatalf("edit 必须带 source_file_id，input = %+v", in)
	}
}

// 原图 + 参考图同时出现：网关两条路互斥（edit 不收参考图，generate 不收原图）。
// 必须在提交前就明确失败，既不静默丢参数，也不让上游白跑一次。
func TestModelCenterSourceAndReferenceRejectedBeforeSubmit(t *testing.T) {
	h := newMCHarness(t, func(o *ModelCenterOptions) {}, func(w http.ResponseWriter, _ *http.Request, _ *mcHarness) {
		t.Error("不应提交：原图与参考图互斥，必须在提交前失败")
		w.WriteHeader(500)
	})
	j := imageJob(`{"runtime":{"prompt":"p","source_image":"data:image/png;base64,` + b64("SRC") +
		`","reference_images":[{"url":"data:image/png;base64,` + b64("REF") + `"}]}}`)

	executeImageViaModelCenter(context.Background(), h.store, h.opts, j)

	if got := atomic.LoadInt32(&h.submits); got != 0 {
		t.Fatalf("提交次数 = %d，必须为 0", got)
	}
	done, ok, _, msg := h.store.snapshot()
	if !done || ok || !strings.Contains(msg, "不能同时带原图与参考图") {
		t.Fatalf("应落失败并说明互斥，得到 done=%v ok=%v msg=%q", done, ok, msg)
	}
}

// 交付失败（上游已出图、模型中心搬回结果时断了）不是生成失败：
// 必须先请模型中心重读上游结果（免费、不重新生成），救回后正常交付。
func TestModelCenterDeliveryFailureRecoversWithoutRegenerating(t *testing.T) {
	var recovered int32
	h := newMCHarness(t, func(o *ModelCenterOptions) {}, func(w http.ResponseWriter, r *http.Request, h *mcHarness) {
		w.Header().Set("Content-Type", "application/json")
		if r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/tasks/t-1/delivery-recovery") {
			atomic.AddInt32(&recovered, 1)
			_, _ = io.WriteString(w, `{"task_id":"t-1","config_id":"c-1","state":"succeeded","files":[{"file_id":"out-1","width":1024,"height":576,"bytes":9}]}`)
			return
		}
		if strings.HasSuffix(r.URL.Path, "/tasks/t-1") {
			if atomic.LoadInt32(&recovered) == 0 {
				// 第一次轮询：交付阶段失败，且 files 为空 —— 这正是「图已画出但没搬回来」。
				_, _ = io.WriteString(w, `{"task_id":"t-1","config_id":"c-1","state":"failed","phase":"delivery","error_code":"IMAGE_DELIVERY_FAILED","files":[]}`)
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

	if got := atomic.LoadInt32(&recovered); got != 1 {
		t.Fatalf("救回请求次数 = %d，应为 1（免费救回只做一次）", got)
	}
	if got := atomic.LoadInt32(&h.submits); got != 1 {
		t.Fatalf("提交次数 = %d，救回不能重新生成", got)
	}
	done, ok, _, msg := h.store.snapshot()
	if !done || !ok {
		t.Fatalf("救回后应成功，得到 done=%v ok=%v msg=%q", done, ok, msg)
	}
}

// 续跑：库里已有 task_id 时只查不提交 —— 这是「重启不重复计费」的唯一保障。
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
func TestModelCenterMissingOwnershipFailsBeforeSubmit(t *testing.T) {	h := newMCHarness(t, func(*ModelCenterOptions) {}, nil)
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
				_, _ = io.WriteString(w, `{"task_id":"t-1","config_id":"c-1","state":"failed","error_code":"UPSTREAM_CONNECT_FAILED"}`)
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
