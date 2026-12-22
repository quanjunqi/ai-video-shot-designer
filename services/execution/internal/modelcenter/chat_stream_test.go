package modelcenter

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestChatStreamConsumesModelCenterSSE(t *testing.T) {
	var gotPath string
	var gotBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		if accept := r.Header.Get("Accept"); accept != "text/event-stream" {
			t.Fatalf("Accept = %q", accept)
		}
		if err := decodeJSONBody(r, &gotBody); err != nil {
			t.Fatal(err)
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("event: start\ndata: {\"request_id\":\"r-9\",\"model_code\":\"text-chat-default\",\"contract_version\":\"1.0.0\",\"release_id\":\"rel-9\"}\n\n"))
		_, _ = w.Write([]byte("event: delta\ndata: {\"text\":\"he\"}\n\n"))
		_, _ = w.Write([]byte("event: delta\ndata: {\"text\":\"llo\"}\n\n"))
		_, _ = w.Write([]byte("event: usage\ndata: {\"usage\":{\"input_tokens\":3,\"output_tokens\":2,\"source\":\"provider_reported\"}}\n\n"))
		_, _ = w.Write([]byte("event: done\ndata: {\"finish_reason\":\"stop\"}\n\n"))
	}))
	defer srv.Close()

	client := New(srv.URL, "key", srv.Client())
	res, err := client.ChatStream(context.Background(), "text-chat-default", ChatInput{Messages: []ChatMessage{{Role: "user", Content: "hi"}}})
	if err != nil {
		t.Fatal(err)
	}
	if gotPath != BasePath+"/chat" {
		t.Fatalf("path = %q", gotPath)
	}
	if stream, _ := gotBody["stream"].(bool); !stream {
		t.Fatalf("stream = %v", gotBody["stream"])
	}
	if res.Output.Message.Content != "hello" || res.Output.FinishReason != "stop" {
		t.Fatalf("output = %+v", res.Output)
	}
	if res.RequestID != "r-9" || res.ModelCode != "text-chat-default" || res.ReleaseID != "rel-9" {
		t.Fatalf("response metadata = %+v", res)
	}
	if res.Usage.InputTokens == nil || *res.Usage.InputTokens != 3 || res.Usage.OutputTokens == nil || *res.Usage.OutputTokens != 2 {
		t.Fatalf("usage = %+v", res.Usage)
	}
}

func TestChatStreamRejectsMissingDoneEvent(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("event: delta\ndata: {\"text\":\"partial\"}\n\n"))
	}))
	defer srv.Close()
	client := New(srv.URL, "key", srv.Client())
	_, err := client.ChatStream(context.Background(), "text-chat-default", ChatInput{Messages: []ChatMessage{{Role: "user", Content: "hi"}}})
	var failure *ChatFailure
	if err == nil || !strings.Contains(err.Error(), "decode") {
		t.Fatalf("err = %v", err)
	}
	if !asChatFailure(err, &failure) || failure.Stage != "decode" {
		t.Fatalf("failure = %+v", failure)
	}
}

func decodeJSONBody(r *http.Request, out *map[string]any) error {
	decoder := json.NewDecoder(r.Body)
	return decoder.Decode(out)
}

func asChatFailure(err error, target **ChatFailure) bool {
	failure, ok := err.(*ChatFailure)
	if ok {
		*target = failure
	}
	return ok
}
