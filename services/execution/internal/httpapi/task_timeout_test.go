package httpapi

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"shotdesigner/services/execution/internal/creds"
	"shotdesigner/shared/taskrun"
	"strings"
	"testing"
	"time"
)

type budgetTransport func(*http.Request) (*http.Response, error)

func (f budgetTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestRunRouteAllowsGatewayBudgetAndPreservesParent(t *testing.T) {
	ws := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, `{"apiKey":"test"}`) }))
	defer ws.Close()
	old := chatHTTP
	t.Cleanup(func() { chatHTTP = old })
	for _, earlier := range []bool{false, true} {
		var remaining time.Duration
		chatHTTP = &http.Client{Transport: budgetTransport(func(r *http.Request) (*http.Response, error) {
			d, ok := r.Context().Deadline()
			if !ok {
				t.Fatal("no execution deadline")
			}
			remaining = time.Until(d)
			return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"text/event-stream"}}, Body: io.NopCloser(strings.NewReader("event: start\ndata: {\"request_id\":\"test-budget\"}\n\nevent: delta\ndata: {\"text\":\"ok\"}\n\nevent: done\ndata: {\"finish_reason\":\"stop\"}\n\n"))}, nil
		})}
		h := Handler{Token: "test-token", Creds: creds.NewClient(ws.URL, "svc"), GatewayBaseURL: "http://model-center"}
		r := executionRequest(http.MethodPost, "/internal/v1/tasks/run", `{"modelId":"glm","runtime":{"messages":[{"role":"user","content":"test"}]}}`)
		if earlier {
			ctx, cancel := context.WithTimeout(r.Context(), time.Second)
			defer cancel()
			r = r.WithContext(ctx)
		}
		rec := httptest.NewRecorder()
		h.Routes().ServeHTTP(rec, r)
		if rec.Code != 200 {
			t.Fatalf("route failed: %d %s", rec.Code, rec.Body.String())
		}
		if earlier {
			if remaining > time.Second {
				t.Fatal("parent deadline extended")
			}
		} else if remaining <= 10*time.Minute || remaining > taskrun.Default {
			t.Fatalf("gateway cut short: %v", remaining)
		}
		if chatHTTP.Timeout != 0 {
			t.Fatal("shared client mutated")
		}
	}
}
