package worker

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"shotdesigner/services/execution/internal/artifact"
)

func TestSilentVideoDeliveryPreservesRawAndResumesWithoutGeneration(t *testing.T) {
	for _, fail := range []bool{false, true} {
		t.Run(fmt.Sprint(fail), func(t *testing.T) {
			var puts []string
			h := newMCHarness(t, func(o *ModelCenterOptions) {
				o.VideoModelCode = "frames"
				o.SilentVideo = func(_ context.Context, source []byte) ([]byte, error) {
					if string(source) != "RAW-VIDEO" {
						t.Error("wrong source")
					}
					if fail {
						return nil, errors.New("processor unavailable")
					}
					return []byte("SILENT-VIDEO"), nil
				}
			}, func(w http.ResponseWriter, r *http.Request, _ *mcHarness) {
				switch {
				case strings.HasSuffix(r.URL.Path, "/tasks/existing"):
					w.Header().Set("Content-Type", "application/json")
					io.WriteString(w, `{"task_id":"existing","state":"succeeded","files":[{"file_id":"raw"}]}`)
				case strings.Contains(r.URL.Path, "/files/raw/download"):
					w.Header().Set("Content-Type", "video/mp4")
					io.WriteString(w, "RAW-VIDEO")
				default:
					t.Errorf("unexpected provider request %s %s", r.Method, r.URL.Path)
				}
			})
			assetServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch {
				case strings.HasSuffix(r.URL.Path, "/uploads"):
					w.WriteHeader(201)
					io.WriteString(w, `{"id":"upload","object_key":"k","status":"uploading"}`)
				case r.Method == http.MethodPut:
					body, e := io.ReadAll(r.Body)
					if e != nil {
						t.Error(e)
					}
					puts = append(puts, string(body))
					w.WriteHeader(204)
				case strings.HasSuffix(r.URL.Path, "/commit"):
					fmt.Fprintf(w, `{"id":"ast_%d","status":"ready"}`, len(puts))
				default:
					t.Errorf("unexpected asset request %s", r.URL.Path)
				}
			}))
			defer assetServer.Close()
			h.opts.Artifacts = &artifact.Client{AssetBaseURL: assetServer.URL, Token: "asset-token", AssetHTTP: assetServer.Client()}
			h.store.taskID = "existing"
			executeVideoViaModelCenter(context.Background(), h.store, h.opts, imageJob(`{"runtime":{"prompt":"closed mouths","audio_policy":"silent","reference_image_urls":["https://example.com/reference.png"]}}`))
			done, ok, raw, msg := h.store.snapshot()
			if !done || ok == fail {
				t.Fatalf("wrong completion: %v %v %s", done, ok, msg)
			}
			var payload mcResultPayload
			if e := json.Unmarshal(raw, &payload); e != nil {
				t.Fatal(e)
			}
			if payload.Result["output.source_video_urls.0"] != "https://app.test/api/v1/assets/ast_1/content" {
				t.Fatal("raw association lost", string(raw))
			}
			if len(puts) == 0 || puts[0] != "RAW-VIDEO" {
				t.Fatal("raw not persisted first")
			}
			if fail {
				if _, exists := payload.Result["output.video_urls.0"]; exists {
					t.Fatal("raw must not be published as silent")
				}
				if !strings.Contains(msg, "恢复交付") || len(puts) != 1 {
					t.Fatal("failure must retain raw only")
				}
			} else if len(puts) != 2 || puts[1] != "SILENT-VIDEO" || payload.Result["output.audio_policy"] != "silent" || payload.Result["output.video_urls.0"] == payload.Result["output.source_video_urls.0"] {
				t.Fatal("derivative not separately persisted", string(raw))
			}
			if atomic.LoadInt32(&h.submits) != 0 || h.store.retryCalls != 0 {
				t.Fatal("recovery must never generate again")
			}
		})
	}
}
