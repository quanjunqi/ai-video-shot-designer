package modelcenter

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestChatPostsContractPayload(t *testing.T) {
	var body map[string]any
	client, closeSrv := newTestClient(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != BasePath+"/chat" {
			t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
		}
		if auth := r.Header.Get("Authorization"); auth != "Bearer ws-key-abc" {
			t.Errorf("authorization = %q", auth)
		}
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &body)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"request_id":"r-1","model_code":"text-chat-default","contract_version":"r1","release_id":"rel-1",
			"output":{"message":{"role":"assistant","content":"{\"directorNote\":\"雾夜\"}"},"finish_reason":"stop"},
			"usage":{"input_tokens":120,"output_tokens":30,"source":"provider_reported"}}`))
	}))
	defer closeSrv()

	res, err := client.Chat(context.Background(), "text-chat-default", ChatInput{
		Messages: []ChatMessage{{Role: "user", Content: "写一段导演解读"}},
	})
	if err != nil {
		t.Fatalf("Chat: %v", err)
	}
	if res.Output.Message.Content == "" || res.Output.FinishReason != "stop" {
		t.Fatalf("response = %+v", res)
	}
	if body["model_code"] != "text-chat-default" || body["stream"] != false {
		t.Fatalf("body = %+v", body)
	}
	in, ok := body["input"].(map[string]any)
	if !ok {
		t.Fatalf("input = %+v", body["input"])
	}
	msgs, ok := in["messages"].([]any)
	if !ok || len(msgs) != 1 {
		t.Fatalf("messages = %+v", in["messages"])
	}
	first := msgs[0].(map[string]any)
	if first["role"] != "user" || first["content"] != "写一段导演解读" {
		t.Fatalf("message = %+v", first)
	}
	// 没传的可选参数不能凭空补值（应用不替模型猜默认）
	if _, exists := in["max_output_tokens"]; exists {
		t.Fatalf("max_output_tokens must be omitted: %+v", in)
	}
	if _, exists := in["temperature"]; exists {
		t.Fatalf("temperature must be omitted: %+v", in)
	}
}

func TestChatRejectsInvalidInputLocally(t *testing.T) {
	client := New("http://example.invalid", "k", nil)
	cases := []struct {
		name     string
		model    string
		messages []ChatMessage
	}{
		{"empty model", " ", []ChatMessage{{Role: "user", Content: "x"}}},
		{"no message", "text-chat-default", nil},
		{"bad role", "text-chat-default", []ChatMessage{{Role: "tool", Content: "x"}}},
		{"empty content", "text-chat-default", []ChatMessage{{Role: "user", Content: "  "}}},
	}
	for _, tc := range cases {
		if _, err := client.Chat(context.Background(), tc.model, ChatInput{Messages: tc.messages}); err == nil {
			t.Fatalf("%s: expected local error", tc.name)
		}
	}
}

func TestChatKeepsGatewayErrorDetail(t *testing.T) {
	client, closeSrv := newTestClient(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte(`{"request_id":"r-7","error":{"code":"MODEL_NOT_FOUND","message":"模型未在本 Key 范围内启用","retryable":false,"retry_after_ms":null,"execution_uncertain":false}}`))
	}))
	defer closeSrv()

	_, err := client.Chat(context.Background(), "text-gone", ChatInput{Messages: []ChatMessage{{Role: "user", Content: "x"}}})
	var apiErr *APIError
	if !errors.As(err, &apiErr) {
		t.Fatalf("err type = %T (%v)", err, err)
	}
	if apiErr.Status != http.StatusNotFound || apiErr.Code != "MODEL_NOT_FOUND" {
		t.Fatalf("apiErr = %+v", apiErr)
	}
	if !strings.Contains(apiErr.Message, "Key 范围") {
		t.Fatalf("message lost: %q", apiErr.Message)
	}
}

func TestChatEmptyContentIsFailure(t *testing.T) {
	client, closeSrv := newTestClient(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"request_id":"r-2","model_code":"text-chat-default","contract_version":"r1","release_id":"rel-1",
			"output":{"message":{"role":"assistant","content":""},"finish_reason":"length"},
			"usage":{"input_tokens":10,"output_tokens":0,"source":"provider_reported"}}`))
	}))
	defer closeSrv()

	if _, err := client.Chat(context.Background(), "text-chat-default", ChatInput{Messages: []ChatMessage{{Role: "user", Content: "x"}}}); err == nil {
		t.Fatal("expected empty content to be reported as failure")
	}
}
