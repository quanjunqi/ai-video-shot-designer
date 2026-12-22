package managementtest

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type orderedRasterSource struct{ seen []string }

func (s *orderedRasterSource) Reference(_ context.Context, i Intent) (string, error) {
	s.seen = append(s.seen, i.AssetID)
	return "https://example.org/" + i.AssetID + "?signature=private", nil
}

func TestRasterLostReceiptQueriesOriginalAndPreservesReferences(t *testing.T) {
	i := RasterIntent{Intent: testIntent(), Prompt: "same prompt", Ratio: "2:3",
		References: []RasterReference{{"ast_a1", SHA([]byte("one"))}, {"ast_a2", SHA([]byte("two"))}, {"ast_a3", SHA([]byte("three"))}}}
	posts, queries := 0, 0
	j, s := &journalFake{}, &orderedRasterSource{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/admin/v1/session":
			w.Write([]byte(`{"operator_id":"operator","csrf_token":"csrf"}`))
		case strings.HasSuffix(r.URL.Path, "/tests"):
			posts++
			if j.payload == "" {
				t.Error("submission preceded audit")
			}
			var body struct {
				Input struct {
					Prompt string   `json:"prompt"`
					Ratio  string   `json:"aspect_ratio"`
					URLs   []string `json:"reference_image_urls"`
				} `json:"input"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil ||
				body.Input.Prompt != i.Prompt || body.Input.Ratio != i.Ratio || len(body.Input.URLs) != 3 {
				t.Error("changed image input")
			} else {
				for n, ref := range i.References {
					if !strings.Contains(body.Input.URLs[n], "/"+ref.AssetID+"?") {
						t.Error("reference order changed")
					}
				}
			}
			w.WriteHeader(http.StatusBadGateway)
		case strings.HasSuffix(r.URL.Path, "/latest-test"):
			queries++
			if r.URL.Query().Get("operation_id") != i.OperationID {
				t.Error("query not bound to original")
			}
			w.Write([]byte(`{"task":null}`))
		default:
			json.NewEncoder(w).Encode(map[string]any{"config_id": i.ConfigID, "config": map[string]any{
				"upstream_execution_mode": "asynchronous", "reference_max": 14, "aspect_ratios": []string{"2:3"}}})
		}
	}))
	defer server.Close()
	g, err := Login(context.Background(), server.URL, "http://localhost:4300", "test", "test")
	if err != nil {
		t.Fatal(err)
	}
	if r, err := RunRaster(context.Background(), j, g, s, i); err == nil || r.State != "unknown" {
		t.Fatal("lost receipt did not remain unknown")
	}
	if strings.Contains(j.payload, "signature") || len(s.seen) != 3 {
		t.Fatal("signed URL persisted or missing reference")
	}
	if _, err := RunRaster(context.Background(), j, g, s, i); err != nil || posts != 1 || queries != 1 {
		t.Fatal("resume resubmitted")
	}
	i.References[0], i.References[1] = i.References[1], i.References[0]
	if _, err := RunRaster(context.Background(), j, g, s, i); err == nil || posts != 1 || queries != 1 {
		t.Fatal("changed reference order reused original operation")
	}
}

func TestRasterRejectsNonRasterDelivery(t *testing.T) {
	r := Result{TaskID: "33333333-3333-4333-8333-333333333333", ConfigID: testIntent().ConfigID,
		State: "succeeded", Files: []File{{MIME: "application/zip", SHA256: SHA([]byte("zip")), Bytes: 10}}}
	if got := validateRasterResult(r, r.ConfigID); got.State != "unknown" {
		t.Fatal("non-raster delivery accepted")
	}
}
