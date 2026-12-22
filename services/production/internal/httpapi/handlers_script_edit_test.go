package httpapi

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	"shotdesigner/services/production/internal/scriptedit"
)

type scriptEditStub struct {
	calls int
	err   error
}

func (s *scriptEditStub) Edit(_ context.Context, workspace, actor, project, episode, key string, _ scriptedit.Input) (scriptedit.Result, error) {
	s.calls++
	if workspace != "ws" || actor != "actor" || project != "p" || episode != "ep" || key != "request" {
		panic("incorrect scoped edit")
	}
	return scriptedit.Result{SourceVersion: 2, EpisodeID: episode}, s.err
}
func (s *scriptEditStub) Get(_ context.Context, workspace, project, key string) (scriptedit.Result, error) {
	s.calls++
	if workspace != "ws" || project != "p" || key != "request" {
		panic("incorrect scoped lookup")
	}
	return scriptedit.Result{SourceVersion: 2}, s.err
}

func TestScriptEditHTTP(t *testing.T) {
	for _, tc := range []struct {
		name, method, body, token, workspace string
		err                                  error
		status, calls                        int
	}{
		{"unauthorized", "POST", `{}`, "", "ws", nil, 401, 0},
		{"invalid context", "POST", `{}`, "secret", "", nil, 400, 0},
		{"unknown field", "POST", `{"unexpected":1}`, "secret", "ws", nil, 400, 0},
		{"trailing json", "POST", `{} {}`, "secret", "ws", nil, 400, 0},
		{"success", "POST", `{}`, "secret", "ws", nil, 200, 1},
		{"conflict", "POST", `{}`, "secret", "ws", scriptedit.ErrConflict, 409, 1},
		{"invalid", "POST", `{}`, "secret", "ws", scriptedit.ErrInvalid, 400, 1},
		{"missing", "GET", ``, "secret", "ws", scriptedit.ErrNotFound, 404, 1},
		{"lookup unauthorized", "GET", ``, "", "ws", nil, 401, 0},
		{"lookup", "GET", ``, "secret", "ws", nil, 200, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &scriptEditStub{err: tc.err}
			h := Handler{Token: "secret", ScriptEditStore: store}
			path := "/internal/v1/comic-projects/p/episodes/ep/script"
			if tc.method == "GET" {
				path = "/internal/v1/comic-projects/p/script-requests/request"
			}
			req := httptest.NewRequest(tc.method, path, strings.NewReader(tc.body))
			req.Header.Set("Authorization", "Bearer "+tc.token)
			req.Header.Set("X-Workspace-Id", tc.workspace)
			req.Header.Set("X-Actor-Id", "actor")
			req.Header.Set("X-Actor-Role", "owner")
			req.Header.Set("Idempotency-Key", "request")
			out := httptest.NewRecorder()
			h.Routes().ServeHTTP(out, req)
			if out.Code != tc.status || store.calls != tc.calls {
				t.Fatalf("status=%d calls=%d body=%s", out.Code, store.calls, out.Body.String())
			}
		})
	}
}
