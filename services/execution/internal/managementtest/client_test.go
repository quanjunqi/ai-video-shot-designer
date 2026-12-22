package managementtest

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAuthenticatedManagementContract(t *testing.T) {
	i, posts, data := testIntent(), 0, []byte("original package fixture")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Origin") != "http://localhost:4300" {
			t.Error("missing allowed origin")
		}
		if r.URL.Path == "/admin/v1/session" {
			http.SetCookie(w, &http.Cookie{Name: "session", Value: "fixture", Path: "/"})
			w.Write([]byte(`{"operator_id":"operator","csrf_token":"fixture-csrf"}`))
			return
		}
		if cookie, err := r.Cookie("session"); err != nil || cookie.Value != "fixture" || r.Header.Get("X-CSRF-Token") != "fixture-csrf" {
			t.Error("missing authenticated session")
		}
		switch {
		case strings.HasSuffix(r.URL.Path, "/tests"):
			posts++
			var body struct {
				ID        string `json:"operation_id"`
				Config    string `json:"config_id"`
				Confirmed bool   `json:"confirmed"`
				Input     struct {
					Count int      `json:"count"`
					URLs  []string `json:"reference_image_urls"`
				} `json:"input"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil ||
				body.ID != i.OperationID || body.Config != i.ConfigID || !body.Confirmed ||
				body.Input.Count != 1 || len(body.Input.URLs) != 1 {
				t.Error("incorrect submission contract")
			}
			json.NewEncoder(w).Encode(Result{TaskID: "original", ConfigID: i.ConfigID, State: "queued"})
		case strings.HasSuffix(r.URL.Path, "/latest-test"):
			if r.URL.Query().Get("operation_id") != i.OperationID {
				t.Error("recovery not bound to operation")
			}
			w.Write([]byte(`{"task":null}`))
		case strings.Contains(r.URL.Path, "/image-files/"):
			w.Write(data)
		default:
			json.NewEncoder(w).Encode(map[string]any{"config_id": i.ConfigID, "config": map[string]string{"output_format": "psd_zip"}})
		}
	}))
	defer server.Close()
	c, err := Login(context.Background(), server.URL, "http://localhost:4300", "fixture", "fixture")
	if err != nil {
		t.Fatal(err)
	}
	j := &journalFake{}
	if _, err := Run(context.Background(), j, c, sourceFake{}, i); err != nil {
		t.Fatal(err)
	}
	if r, err := Run(context.Background(), j, c, sourceFake{}, i); err != nil || r.State != "unknown" || posts != 1 {
		t.Fatal("missing receipt resubmitted")
	}
	f := File{ID: "file", Bytes: int64(len(data)), SHA256: SHA(data)}
	if got, err := c.Download(context.Background(), f); err != nil || string(got) != string(data) {
		t.Fatal("original download failed", err)
	}
	f.SHA256 = SHA([]byte("wrong"))
	if _, err := c.Download(context.Background(), f); err == nil {
		t.Fatal("digest mismatch accepted")
	}
	f.Bytes--
	if _, err := c.Download(context.Background(), f); err == nil {
		t.Fatal("truncation accepted")
	}
}

func TestRecoveryUsesOnlyOriginalDeliveryEndpoint(t *testing.T) {
	task, operation := "44444444-4444-4444-8444-444444444444", "33333333-3333-4333-8333-333333333333"
	posts := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/admin/v1/session" {
			http.SetCookie(w, &http.Cookie{Name: "session", Value: "fixture", Path: "/"})
			w.Write([]byte(`{"operator_id":"operator","csrf_token":"fixture-csrf"}`))
			return
		}
		posts++
		if r.Method != "POST" || r.URL.Path != "/admin/v1/image-tests/"+task+"/delivery-recovery" ||
			r.Header.Get("X-CSRF-Token") != "fixture-csrf" {
			t.Error("unexpected recovery endpoint or authentication")
		}
		var body map[string]string
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body) != 1 || body["operation_id"] != operation {
			t.Error("recovery body must not contain generation parameters")
		}
		w.Write([]byte(`{"state":"failed"}`))
	}))
	defer server.Close()
	c, err := Login(context.Background(), server.URL, "http://localhost:4300", "fixture", "fixture")
	if err != nil {
		t.Fatal(err)
	}
	if err := c.Recover(context.Background(), task, operation); err != nil || posts != 1 {
		t.Fatal("original recovery failed", err)
	}
	if err := c.Recover(context.Background(), "../another", operation); err == nil || posts != 1 {
		t.Fatal("unsafe task reached gateway")
	}
}
