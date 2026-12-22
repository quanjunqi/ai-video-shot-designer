package worker

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type imageURLUploader struct {
	names  []string
	bodies []string
	fail   bool
}

func TestImageURLModeReachesGatewayOnceAndUnknownIsNotResubmitted(t *testing.T) {
	uploader := &imageURLUploader{}
	h := newMCHarness(t, func(o *ModelCenterOptions) {
		o.ImageReferenceMode = "url"
		o.ImageRefs = uploader
	}, func(w http.ResponseWriter, _ *http.Request, _ *mcHarness) {
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"task_id":"t-1","state":"unknown","phase":"submitting","error_code":"UPSTREAM_RESULT_UNKNOWN"}`))
	})
	j := imageJob(`{"runtime":{"prompt":"scene","reference_images":[{"url":"data:image/png;base64,` + b64(string(imageURLTestPNG(t, 1))) + `"}]}}`)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	executeImageViaModelCenter(ctx, h.store, h.opts, j)
	if atomic.LoadInt32(&h.submits) != 1 || len(uploader.names) != 1 {
		t.Fatal("unexpected number of uploads or submits")
	}
	in := h.submitBody["input"].(map[string]any)
	urls, _ := in["reference_image_urls"].([]any)
	if len(urls) != 1 || in["reference_file_ids"] != nil {
		t.Fatal("URL reference not sent through gateway")
	}
	_, succeeded, _, _ := h.store.snapshot()
	if succeeded || h.store.retryCalls != 0 {
		t.Fatal("unknown task retried or marked successful")
	}
}

func (u *imageURLUploader) Put(_ context.Context, name string, data []byte, _ string) (string, error) {
	if u.fail {
		return "", errors.New("secret signature must never escape")
	}
	u.names = append(u.names, name)
	u.bodies = append(u.bodies, string(data))
	return "https://bucket.example.com/" + name + "?Signature=fixture", nil
}

func TestImageURLPreparationOrderAndFailClosed(t *testing.T) {
	first, second := imageURLTestPNG(t, 1), imageURLTestPNG(t, 2)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		if r.URL.Path == "/first" {
			w.Write(first)
		} else {
			w.Write(second)
		}
	}))
	defer server.Close()
	uploader := &imageURLUploader{}
	mc := ModelCenterOptions{ImageReferenceMode: "url", ImageRefs: uploader, Downloader: server.Client()}
	runtime := map[string]interface{}{"reference_images": []interface{}{server.URL + "/first", server.URL + "/second"}}
	_, _, files, urls, err := mcPrepareImageReferences(context.Background(), mc, nil, runtime, "image", "job-1")
	if err != nil || len(files) != 0 || len(urls) != 2 || len(uploader.bodies) != 2 || uploader.bodies[0] != string(first) || uploader.bodies[1] != string(second) {
		t.Fatalf("incorrect preparation: %v", err)
	}
	uploader.fail = true
	_, _, _, _, err = mcPrepareImageReferences(context.Background(), mc, nil, runtime, "image", "job-2")
	if err == nil || strings.Contains(err.Error(), "secret") {
		t.Fatal("upload failure missing or leaked raw error")
	}
	mc.ImageRefs = nil
	_, _, _, _, err = mcPrepareImageReferences(context.Background(), mc, nil, runtime, "image", "job-3")
	if err == nil {
		t.Fatal("missing OSS accepted")
	}
	runtime["source_image"] = server.URL + "/source"
	_, _, _, _, err = mcPrepareImageReferences(context.Background(), mc, nil, runtime, "image", "job-4")
	if err == nil {
		t.Fatal("mixed input accepted")
	}
}

func imageURLTestPNG(t *testing.T, red uint8) []byte {
	t.Helper()
	im := image.NewRGBA(image.Rect(0, 0, 1, 1))
	im.SetRGBA(0, 0, color.RGBA{R: red, A: 255})
	var b bytes.Buffer
	if err := png.Encode(&b, im); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestImageURLRejectsCorruptedContent(t *testing.T) {
	valid := imageURLTestPNG(t, 1)
	if _, err := imageReferenceMIME(valid); err != nil {
		t.Fatal(err)
	}
	for _, data := range [][]byte{[]byte("not image"), valid[:len(valid)-10]} {
		if _, err := imageReferenceMIME(data); err == nil {
			t.Fatal("invalid bytes accepted")
		}
	}
}
