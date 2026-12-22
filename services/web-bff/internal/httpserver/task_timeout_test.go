package httpserver

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"shotdesigner/shared/taskrun"
	"strings"
	"testing"
	"time"
)

func TestTaskDeadlineAndCallerCancellation(t *testing.T) {
	for _, path := range []string{"/api/v1/tasks/run", "/api/v1/tasks/123"} {
		r := httptest.NewRequest(http.MethodPost, path, nil)
		h := withTimeout(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
			d, ok := r.Context().Deadline()
			want := taskrun.Ordinary
			if path == "/api/v1/tasks/run" {
				want = taskrun.Default + taskrun.ProxyGrace
			}
			if !ok || time.Until(d) > want || time.Until(d) < want-time.Second {
				t.Fatalf("%s deadline %v", path, time.Until(d))
			}
		}))
		h.ServeHTTP(httptest.NewRecorder(), r)
	}
	ctx, cancel := context.WithCancel(context.Background())
	r := httptest.NewRequest(http.MethodPost, "/api/v1/tasks/run", nil).WithContext(ctx)
	withTimeout(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		cancel()
		if r.Context().Err() != context.Canceled {
			t.Fatal("caller cancellation lost")
		}
	})).ServeHTTP(httptest.NewRecorder(), r)
}

func TestTaskClientDoesNotMutateOrdinaryTimeout(t *testing.T) {
	s := &server{httpClient: &http.Client{Timeout: taskrun.Ordinary}}
	long := s.taskClient(httptest.NewRequest(http.MethodPost, "/api/v1/tasks/run", nil))
	if long == s.httpClient || long.Timeout != taskrun.Default+taskrun.ProxyGrace {
		t.Fatal("long client budget missing")
	}
	if s.taskClient(httptest.NewRequest(http.MethodGet, "/api/v1/tasks", nil)) != s.httpClient || s.httpClient.Timeout != taskrun.Ordinary {
		t.Fatal("ordinary client mutated")
	}
}

func TestNewRejectsInvalidTaskTimeout(t *testing.T) {
	t.Setenv("TASK_RUN_TIMEOUT", "5m")
	_, err := New(Config{WorkspaceToken: "x", ProductionToken: "x", AssetToken: "x", ExecutionToken: "x"})
	if err == nil {
		t.Fatal("invalid deadline accepted")
	}
}

func TestTaskProxyWaitsPastOrdinaryClientBudget(t *testing.T) {
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "/authorize") {
			_, _ = io.WriteString(w, `{"role":"owner"}`)
			return
		}
		time.Sleep(100 * time.Millisecond)
		_, _ = io.WriteString(w, `{"ok":true}`)
	}))
	defer up.Close()
	s := newProxyServer(t, map[string]*httptest.Server{"workspace": up, "execution": up})
	s.httpClient.Timeout = 50 * time.Millisecond
	r := httptest.NewRequest(http.MethodPost, "/api/v1/tasks/run", strings.NewReader(`{}`))
	rec := httptest.NewRecorder()
	s.Routes().ServeHTTP(rec, r)
	if rec.Code != 200 || rec.Body.String() != `{"ok":true}` {
		t.Fatalf("generation cut short: %d %s", rec.Code, rec.Body.String())
	}
	if s.httpClient.Timeout != 50*time.Millisecond {
		t.Fatal("ordinary budget changed")
	}
}
