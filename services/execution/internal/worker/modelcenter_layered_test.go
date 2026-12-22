package worker

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"

	"shotdesigner/services/execution/internal/modelcenter"
)

func TestLayeredDeliveryResumesOriginalTask(t *testing.T) {
	data := []byte{'P', 'K', 3, 4, 1, 2, 3}
	sum := sha256.Sum256(data)
	digest := hex.EncodeToString(sum[:])
	for _, good := range []bool{true, false} {
		t.Run(map[bool]string{true: "valid", false: "digest_mismatch"}[good], func(t *testing.T) {
			expected := digest
			if !good {
				expected = strings.Repeat("0", 64)
			}
			h := newMCHarness(t, nil, func(w http.ResponseWriter, r *http.Request, _ *mcHarness) {
				switch {
				case strings.HasSuffix(r.URL.Path, "/tasks/original"):
					w.Header().Set("Content-Type", "application/json")
					err := json.NewEncoder(w).Encode(modelcenter.ImageTask{
						TaskID: "original", ConfigID: "fixed-config", State: "succeeded", OutputFormat: "psd_zip",
						Files: []modelcenter.ImageFile{{FileID: "zip-1", Mime: "application/zip", SHA256: expected, Bytes: int64(len(data))}},
					})
					if err != nil {
						t.Error(err)
					}
				case strings.HasSuffix(r.URL.Path, "/files/zip-1/download"):
					w.Header().Set("Content-Type", "application/zip")
					if _, err := w.Write(data); err != nil {
						t.Error(err)
					}
				default:
					t.Errorf("unexpected request %s %s", r.Method, r.URL.Path)
					w.WriteHeader(404)
				}
			})
			h.store.taskID = "original"
			j := imageJob(`{"runtime":{"prompt":"separate layers"}}`)
			executeImageViaModelCenter(context.Background(), h.store, h.opts, j)
			done, ok, raw, msg := h.store.snapshot()
			if !done || ok != good || atomic.LoadInt32(&h.submits) != 0 {
				t.Fatalf("done=%v success=%v submits=%d error=%s", done, ok, h.submits, msg)
			}
			if !good {
				if !strings.Contains(msg, "digest mismatch") {
					t.Fatal(msg)
				}
				return
			}
			var payload mcResultPayload
			if err := json.Unmarshal(raw, &payload); err != nil {
				t.Fatal(err)
			}
			if _, exists := payload.Result["output.image_urls.0"]; exists {
				t.Fatal("ZIP exposed as image")
			}
			if payload.Result["output.layered_packages.0.sha256"] != digest ||
				payload.Result["output.layered_packages.0.status"] != "package_candidate" ||
				payload.Result["output.layered_packages.0.approved"] != false {
				t.Fatalf("package provenance missing: %s", raw)
			}
		})
	}
}

func TestLayeredFileNeedsExplicitType(t *testing.T) {
	if mcCheckLayeredFile("", modelcenter.ImageFile{Mime: "application/zip"}, []byte("ZIP"), "application/zip") == nil {
		t.Fatal("implicit ZIP accepted")
	}
	if err := mcCheckLayeredFile("", modelcenter.ImageFile{Mime: "image/png"}, []byte("old image"), "image/png"); err != nil {
		t.Fatal("old image delivery changed", err)
	}
}
