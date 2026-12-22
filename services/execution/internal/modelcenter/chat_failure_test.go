package modelcenter

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
)

func TestChatFailurePreservesSafeMetadataWithoutRetry(t *testing.T) {
	for _, tc := range []struct{ name, body, stage string }{
		{"empty", `{"request_id":"r-3","output":{"message":{"content":"  "},"finish_reason":"stop"},"usage":{"output_tokens":4096}}`, "empty_output"},
		{"truncated empty", `{"request_id":"r-3","output":{"message":{"content":""},"finish_reason":"length"},"usage":{"output_tokens":4096}}`, "truncated_output"},
		{"truncated partial", `{"request_id":"r-3","output":{"message":{"content":"private-output"},"finish_reason":"length"},"usage":{"output_tokens":4096}}`, "truncated_output"},
		{"invalid json", `{"private-output":`, "decode"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			client, closeSrv := newTestClient(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				calls++
				w.Header().Set("X-Request-ID", "r-3")
				_, _ = w.Write([]byte(tc.body))
			}))
			defer closeSrv()
			res, err := client.Chat(context.Background(), "test", ChatInput{Messages: []ChatMessage{{Role: "user", Content: "private-prompt"}}})
			var failure *ChatFailure
			if !errors.As(err, &failure) || failure.Stage != tc.stage || failure.HTTPStatus != http.StatusOK {
				t.Fatalf("failure=%v", err)
			}
			if res.RequestID != "r-3" || calls != 1 {
				t.Fatalf("request=%q calls=%d", res.RequestID, calls)
			}
			if strings.Contains(err.Error(), "private") {
				t.Fatal("body leaked into error")
			}
			if tc.stage != "decode" && (res.Usage.OutputTokens == nil || *res.Usage.OutputTokens != 4096) {
				t.Fatal("usage lost")
			}
		})
	}
}

func TestChatCancelledTransportRetainsCause(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := New("http://127.0.0.1:1", "secret", nil).Chat(ctx, "test", ChatInput{Messages: []ChatMessage{{Role: "user", Content: "x"}}})
	var failure *ChatFailure
	if !errors.Is(err, context.Canceled) || !errors.As(err, &failure) || failure.Stage != "transport" {
		t.Fatalf("err=%v", err)
	}
	if strings.Contains(err.Error(), "secret") || strings.Contains(err.Error(), "127.0.0.1") {
		t.Fatal("transport detail leaked")
	}
}

func TestSafeChatDiagnostics(t *testing.T) {
	if SafeChatID("unsafe\nvalue") != "" || SafeChatID(strings.Repeat("x", 129)) != "" || SafeChatID("r-1_ab") != "r-1_ab" {
		t.Fatal("unsafe identifier")
	}
	if SafeFinishReason("private-output") != "other" || SafeFinishReason("length") != "length" {
		t.Fatal("unsafe finish reason")
	}
}
