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

// 网关视频分支：落 kind=video 的 job，runtime 只带视频契约里存在的键。
func TestGenerateVideoViaGatewayQueuesJob(t *testing.T) {
	store := &fakeStore{created: job.Job{ID: "job-gw-v1", Status: "queued"}}
	h := Handler{Store: store, Token: "test-token", GatewayVideos: true}.Routes()

	body := `{"modelId":"video-default","modality":"video","mode":"image-to-video",
		"input":{"prompt":"镜头缓慢推近，人物轻微转头",
			"reference_image_urls":["https://cdn.example.com/a.png"]},
		"parameters":{"duration":5,"resolution":"480p横"},
		"metadata":{"project_id":"p1","episode_id":"e1","shot_id":"s1"}}`
	w := httptest.NewRecorder()
	h.ServeHTTP(w, executionRequest(http.MethodPost, "/v1/generate", body))

	if w.Code != http.StatusAccepted {
		t.Fatalf("应返回 202，实际 %d body=%s", w.Code, w.Body.String())
	}
	if store.createInput.Kind != "video" {
		t.Fatalf("job kind 应为 video，实际 %q", store.createInput.Kind)
	}
	if store.createInput.ProjectID != "p1" || store.createInput.EpisodeID != "e1" {
		t.Fatalf("归因未透传: %+v", store.createInput)
	}
	var payload map[string]any
	if err := json.Unmarshal(store.createInput.IntentPayload, &payload); err != nil {
		t.Fatalf("payload 解析失败: %v", err)
	}
	runtime, _ := payload["runtime"].(map[string]any)
	if runtime["model_code"] != "video-default" {
		t.Fatalf("payload 应带模型码: %+v", runtime)
	}
	if runtime["duration"] != float64(5) || runtime["resolution"] != "480p横" {
		t.Fatalf("视频参数未透传: %+v", runtime)
	}
	if refs, _ := runtime["reference_image_urls"].([]any); len(refs) != 1 {
		t.Fatalf("参考图未透传: %+v", runtime)
	}
}

// 视频必须有参考图：工作流第 1 张是必填，缺了直接在受理前拒掉，不浪费一次上游排队。
func TestGenerateVideoViaGatewayRequiresReferenceImage(t *testing.T) {
	store := &fakeStore{}
	h := Handler{Store: store, Token: "test-token", GatewayVideos: true}.Routes()

	w := httptest.NewRecorder()
	h.ServeHTTP(w, executionRequest(http.MethodPost, "/v1/generate",
		`{"modelId":"video-default","modality":"video","input":{"prompt":"推镜"}}`))

	if w.Code != http.StatusUnprocessableEntity || !strings.Contains(w.Body.String(), "reference_image_urls is required") {
		t.Fatalf("应 422 并说明缺参考图，实际 %d body=%s", w.Code, w.Body.String())
	}
	if store.createInput.Kind != "" {
		t.Fatalf("校验失败不应建 job，实际 %+v", store.createInput)
	}
}

// 视频不接受图片那套参数：宽高传了就拒，避免「收了却悄悄丢掉」。
func TestGenerateVideoViaGatewayRejectsImageParams(t *testing.T) {
	h := Handler{Store: &fakeStore{}, Token: "test-token", GatewayVideos: true}.Routes()

	w := httptest.NewRecorder()
	h.ServeHTTP(w, executionRequest(http.MethodPost, "/v1/generate",
		`{"modelId":"video-default","modality":"video","input":{"prompt":"推镜","width":1280,
			"reference_image_urls":["https://cdn.example.com/a.png"]}}`))

	if w.Code != http.StatusUnprocessableEntity || !strings.Contains(w.Body.String(), "width/height") {
		t.Fatalf("应 422 并说明不接受宽高，实际 %d body=%s", w.Code, w.Body.String())
	}
}
