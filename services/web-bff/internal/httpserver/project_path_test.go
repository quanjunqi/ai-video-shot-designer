package httpserver

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestProjectsPreservesEncodedAssetIdentity(t *testing.T) {
	for _, id := range []string{"prop-%E9%92%A5%E5%8C%99", "道具-钥匙", "literal%2Fsegment", "literal?part#end"} {
		t.Run(id, func(t *testing.T) {
			workspace := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				if _, err := io.WriteString(w, `{"role":"owner"}`); err != nil {
					t.Error(err)
				}
			}))
			defer workspace.Close()
			mux := http.NewServeMux()
			mux.HandleFunc("PATCH /internal/v1/comic-projects/p/episodes/e/assets/{assetID}", func(w http.ResponseWriter, r *http.Request) {
				if got := r.PathValue("assetID"); got != id {
					t.Errorf("asset identity changed: got %q want %q", got, id)
				}
				if r.URL.Query().Get("check") != "a+b" {
					t.Error("query changed")
				}
				w.WriteHeader(http.StatusNoContent)
			})
			production := httptest.NewServer(mux)
			defer production.Close()
			s := testServer(workspace, production)
			request := httptest.NewRequest(http.MethodPatch, "/api/v1/comic-projects/p/episodes/e/assets/"+url.PathEscape(id)+"?check=a%2Bb", strings.NewReader(`{}`))
			response := httptest.NewRecorder()
			s.projects(response, request)
			if response.Code != http.StatusNoContent {
				t.Fatalf("status %d body %s", response.Code, response.Body.String())
			}
		})
	}
}
