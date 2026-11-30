package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"shotdesigner/services/execution/internal/job"
)

// 网关图片分支：不碰本地目录，直接把阶段选的模型随 job 交出，返回 202 + 轮询地址。
func TestGenerateImageViaGatewayQueuesJob(t *testing.T) {
	store := &fakeStore{created: job.Job{ID: "job-gw-1", Status: "queued"}}
	h := Handler{Store: store, Token: "test-token", GatewayImages: true}.Routes()

	body := `{"modelId":"gpt-image-2","modality":"image","mode":"text-to-image",
		"input":{"prompt":"雨夜钟楼"},
		"parameters":{"aspect_ratio":"16:9","resolution":"2k"},
		"metadata":{"project_id":"p1","episode_id":"e1","asset_id":"a1"}}`
	w := httptest.NewRecorder()
	h.ServeHTTP(w, executionRequest(http.MethodPost, "/v1/generate", body))

	if w.Code != http.StatusAccepted {
		t.Fatalf("应返回 202，实际 %d body=%s", w.Code, w.Body.String())
	}
	var resp map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("响应不是 JSON: %v", err)
	}
	if resp["task_id"] != "job-gw-1" || !strings.Contains(w.Body.String(), "/internal/v1/tasks/job-gw-1") {
		t.Fatalf("响应应带任务与轮询地址: %s", w.Body.String())
	}
	if store.createInput.Kind != "image" {
		t.Fatalf("job kind 应为 image，实际 %q", store.createInput.Kind)
	}
	if store.createInput.ProjectID != "p1" || store.createInput.EpisodeID != "e1" || store.createInput.AssetID != "a1" {
		t.Fatalf("归因未透传: %+v", store.createInput)
	}
	var payload map[string]any
	if err := json.Unmarshal(store.createInput.IntentPayload, &payload); err != nil {
		t.Fatalf("payload 解析失败: %v", err)
	}
	runtime, _ := payload["runtime"].(map[string]any)
	if runtime["model_code"] != "gpt-image-2" {
		t.Fatalf("payload 应带模型码供 worker 使用: %+v", runtime)
	}
	if runtime["aspect_ratio"] != "16:9" || runtime["resolution"] != "2k" {
		t.Fatalf("参数未透传: %+v", runtime)
	}
}

// 没给 prompt 就不能建 job（否则 worker 失败，白占队列）。
func TestGenerateImageViaGatewayRequiresPrompt(t *testing.T) {
	store := &fakeStore{}
	h := Handler{Store: store, Token: "test-token", GatewayImages: true}.Routes()

	w := httptest.NewRecorder()
	h.ServeHTTP(w, executionRequest(http.MethodPost, "/v1/generate",
		`{"modelId":"gpt-image-2","modality":"image","mode":"text-to-image","input":{}}`))

	if w.Code != http.StatusUnprocessableEntity || !strings.Contains(w.Body.String(), "prompt is required") {
		t.Fatalf("应 422 并说明缺 prompt，实际 %d body=%s", w.Code, w.Body.String())
	}
}
