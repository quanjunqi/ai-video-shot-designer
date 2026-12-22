package managementtest

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

type uploadFake struct {
	calls int
	data  []byte
}

func (u *uploadFake) Put(_ context.Context, _ string, data []byte, mime string) (string, error) {
	u.calls++
	u.data = data
	if mime != "image/png" {
		return "", errors.New("wrong source format")
	}
	return "https://example.org/private-object?signature=ephemeral", nil
}

func TestSourceVerifiesServerDigestBeforeUpload(t *testing.T) {
	data := append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 100)...)
	i := testIntent()
	i.SourceSHA = SHA(data)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/assets/"+i.AssetID+"/content" || r.Header.Get("X-Workspace-Id") != i.WorkspaceID {
			t.Error("unbound source read")
		}
		w.Write(data)
	}))
	defer server.Close()
	u := &uploadFake{}
	s := AssetSource{BaseURL: server.URL, Uploader: u}
	if _, err := s.Reference(context.Background(), i); err != nil || u.calls != 1 || SHA(u.data) != i.SourceSHA {
		t.Fatal("verified source upload failed", err)
	}
	i.SourceSHA = SHA([]byte("wrong"))
	if _, err := s.Reference(context.Background(), i); err == nil || u.calls != 1 {
		t.Fatal("changed source was uploaded")
	}
}
