package modelcenter

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"shotdesigner/shared/observability"
)

func newTestClient(t *testing.T, h http.Handler) (*Client, func()) {
	t.Helper()
	srv := httptest.NewServer(h)
	return New(srv.URL, "ws-key-abc", srv.Client()), srv.Close
}

func TestCreateImageTaskPostsContractPayload(t *testing.T) {
	var body map[string]any
	client, closeSrv := newTestClient(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != BasePath+"/images" {
			t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
		}
		if ct := r.Header.Get("Content-Type"); ct != "application/json" {
			t.Errorf("content-type = %q", ct)
		}
		if key := r.Header.Get("Idempotency-Key"); key != "job-1" {
			t.Errorf("idempotency-key = %q, want job-1", key)
		}
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &body)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusAccepted)
		_, _ = w.Write([]byte(`{"task_id":"t-1","request_id":"r-1","model_code":"gpt-image-2","config_id":"c-1","state":"queued","error_code":null}`))
	}))
	defer closeSrv()

	w := 1024
	hgt := 1536
	task, err := client.CreateImageTask(context.Background(), "gpt-image-2", "generate", ImageInput{Prompt: "雾夜钟楼", Width: &w, Height: &hgt}, "job-1")
	if err != nil {
		t.Fatalf("CreateImageTask: %v", err)
	}
	if task.TaskID != "t-1" || task.State != StateQueued {
		t.Fatalf("task = %+v", task)
	}
	if body["model_code"] != "gpt-image-2" || body["operation"] != "generate" {
		t.Fatalf("body = %+v", body)
	}
	in, ok := body["input"].(map[string]any)
	if !ok || in["prompt"] != "雾夜钟楼" || in["width"] != float64(1024) || in["height"] != float64(1536) {
		t.Fatalf("input = %+v", body["input"])
	}
	if _, exists := in["reference_file_ids"]; exists {
		t.Fatalf("empty reference ids must be omitted: %+v", in)
	}
}

func TestCreateImageTaskRejectsUnknownOperation(t *testing.T) {
	client := New("http://example.invalid", "k", nil)
	if _, err := client.CreateImageTask(context.Background(), "m-1", "upscale", ImageInput{Prompt: "x"}, "job-2"); err == nil {
		t.Fatal("expected error for unsupported operation")
	}
}

func TestAPIErrorKeepsContractDetail(t *testing.T) {
	client, closeSrv := newTestClient(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`{"request_id":"r-9","error":{"code":"IMAGE_QUOTA_EXCEEDED","message":"2026-11 额度已用完","retryable":false,"retry_after_ms":null,"execution_uncertain":false}}`))
	}))
	defer closeSrv()

	_, err := client.CreateImageTask(context.Background(), "gpt-image-2", "generate", ImageInput{Prompt: "x"}, "job-3")
	var apiErr *APIError
	if !errors.As(err, &apiErr) {
		t.Fatalf("err type = %T (%v)", err, err)
	}
	if apiErr.Status != http.StatusTooManyRequests || apiErr.Code != "IMAGE_QUOTA_EXCEEDED" || apiErr.RequestID != "r-9" {
		t.Fatalf("api error = %+v", apiErr)
	}
	if apiErr.Retryable || apiErr.ExecutionUncertain {
		t.Fatalf("flags = %+v", apiErr.ErrorDetail)
	}
}

func TestGetTaskRequiresIDAndTreatsUnknownAsNonTerminal(t *testing.T) {
	client, closeSrv := newTestClient(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"task_id":"t-2","config_id":"c-2","state":"unknown","error_code":null}`))
	}))
	defer closeSrv()

	task, err := client.GetTask(context.Background(), "t-2")
	if err != nil {
		t.Fatalf("GetTask: %v", err)
	}
	if task.Terminal() {
		t.Fatal("unknown must not be treated as terminal")
	}
	if _, err := client.GetTask(context.Background(), "  "); err == nil {
		t.Fatal("expected error for blank task id")
	}
}

func TestOpenFileStreamsAndRejectsForbidden(t *testing.T) {
	client, closeSrv := newTestClient(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case BasePath + "/files/f-1/download":
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write([]byte("PNG-BYTES"))
		default:
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"request_id":"r-f","error":{"code":"FILE_FORBIDDEN","message":"无权读取或文件已过期","retryable":false,"retry_after_ms":null,"execution_uncertain":false}}`))
		}
	}))
	defer closeSrv()

	body, header, err := client.OpenFile(context.Background(), "f-1")
	if err != nil {
		t.Fatalf("OpenFile: %v", err)
	}
	defer body.Close()
	if header.Get("Content-Type") != "image/png" {
		t.Fatalf("content-type = %q", header.Get("Content-Type"))
	}
	raw, _ := io.ReadAll(body)
	if string(raw) != "PNG-BYTES" {
		t.Fatalf("body = %q", raw)
	}

	_, _, err = client.OpenFile(context.Background(), "f-2")
	var apiErr *APIError
	if !errors.As(err, &apiErr) || apiErr.Status != http.StatusForbidden {
		t.Fatalf("forbidden err = %v", err)
	}
}

func TestNotConfiguredFailsFast(t *testing.T) {
	if _, err := New("", "", nil).GetTask(context.Background(), "t"); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("err = %v", err)
	}
}

func TestRequestIDPropagatesToGateway(t *testing.T) {
	var gotRID string
	client, closeSrv := newTestClient(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotRID = r.Header.Get(observability.HeaderRequestID)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"task_id":"t-3","config_id":"c-3","state":"succeeded","error_code":null}`))
	}))
	defer closeSrv()

	ctx := observability.WithRequestID(context.Background(), "rid-123")
	if _, err := client.GetTask(ctx, "t-3"); err != nil {
		t.Fatalf("GetTask: %v", err)
	}
	if gotRID != "rid-123" {
		t.Fatalf("request id = %q", gotRID)
	}
}

// UploadFile 的关键是「multipart 里的字段名与文件名」：字段名错了模型中心直接 400，
// 而这类错误只会在真实付费调用时才暴露，所以必须在这里锁住。
func TestUploadFileSendsMultipartContract(t *testing.T) {
	var gotModelCode, gotFilename, gotContentType, gotBody string
	client, closeSrv := newTestClient(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != BasePath+"/files" {
			t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
		}
		if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "multipart/form-data") {
			t.Errorf("content-type = %q，应为 multipart/form-data", ct)
		}
		if err := r.ParseMultipartForm(8 << 20); err != nil {
			t.Fatalf("ParseMultipartForm: %v", err)
		}
		gotModelCode = r.FormValue("model_code")
		file, hdr, err := r.FormFile("file")
		if err != nil {
			t.Fatalf("FormFile: %v", err)
		}
		defer file.Close()
		gotFilename = hdr.Filename
		gotContentType = hdr.Header.Get("Content-Type")
		raw, _ := io.ReadAll(file)
		gotBody = string(raw)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"file_id":"f-1","width":8,"height":8,"bytes":5,"mime":"image/png"}`))
	}))
	defer closeSrv()

	f, err := client.UploadFile(context.Background(), "gpt-image-2", "reference-1", []byte("hello"), "image/png")
	if err != nil {
		t.Fatalf("UploadFile: %v", err)
	}
	if f.FileID != "f-1" {
		t.Fatalf("file_id = %q", f.FileID)
	}
	if gotModelCode != "gpt-image-2" || gotFilename != "reference-1" || gotContentType != "image/png" || gotBody != "hello" {
		t.Fatalf("multipart = model_code:%q filename:%q ct:%q body:%q", gotModelCode, gotFilename, gotContentType, gotBody)
	}
}

func TestUploadFileRejectsBadInputAndMissingFileID(t *testing.T) {
	client := New("http://example.invalid", "k", nil)
	if _, err := client.UploadFile(context.Background(), "", "a", []byte("x"), ""); err == nil {
		t.Fatal("空 model_code 应报错")
	}
	if _, err := client.UploadFile(context.Background(), "m", "a", nil, ""); err == nil {
		t.Fatal("空内容应报错")
	}

	client2, closeSrv := newTestClient(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"width":8}`))
	}))
	defer closeSrv()
	if _, err := client2.UploadFile(context.Background(), "m", "a", []byte("x"), "image/png"); err == nil || !strings.Contains(err.Error(), "file_id") {
		t.Fatalf("缺 file_id 应报错，得到 %v", err)
	}
}
