package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"shotdesigner/services/execution/internal/job"
	"testing"
)

func TestGenerateExplicitFrames(t *testing.T) {
	store := &fakeStore{created: job.Job{ID: "j-frame", Status: "queued"}}
	h := Handler{Store: store, Token: "test-token", GatewayVideos: true}.Routes()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, executionRequest(http.MethodPost, "/v1/generate", `{"modelId":"h3-frames","modality":"video","input":{"prompt":"dialogue","first_frame_url":"http://localhost:4300/api/v1/assets/ast_first/content","last_frame_url":"http://localhost:4300/api/v1/assets/ast_last/content"},"parameters":{"duration":5}}`))
	if w.Code != http.StatusAccepted {
		t.Fatal(w.Code, w.Body.String())
	}
	var p struct {
		Runtime map[string]interface{} `json:"runtime"`
	}
	if e := json.Unmarshal(store.createInput.IntentPayload, &p); e != nil {
		t.Fatal(e)
	}
	if p.Runtime["first_frame_url"] == nil || p.Runtime["last_frame_url"] == nil || p.Runtime["reference_image_urls"] != nil {
		t.Fatal("frame names not preserved")
	}
	for _, input := range []map[string]interface{}{
		{"prompt": "p", "first_frame_url": "https://example.com/a"},
		{"prompt": "p", "first_frame_url": 2, "last_frame_url": "https://example.com/b"},
		{"prompt": "p", "first_frame_url": "https://example.com/a", "last_frame_url": "https://example.com/b", "reference_image_urls": []any{}},
	} {
		if _, why := gatewayVideoRuntime(input, nil); why == "" {
			t.Fatal("invalid explicit frames accepted")
		}
	}
}
