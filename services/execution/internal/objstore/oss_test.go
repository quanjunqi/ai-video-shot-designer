package objstore

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"testing"
	"time"

	"github.com/aliyun/aliyun-oss-go-sdk/oss"
)

func TestSignedUploadUsesExpiryAndPreservesPublicUploader(t *testing.T) {
	puts := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "PUT" || r.Header.Get("Content-Type") != "image/png" {
			t.Error("invalid upload")
		}
		puts++
		w.WriteHeader(200)
	}))
	defer server.Close()
	client, err := oss.New(server.URL, "fixture-id", "fixture-secret", oss.ForcePathStyle(true))
	if err != nil {
		t.Fatal(err)
	}
	bucket, err := client.Bucket("fixture-bucket")
	if err != nil {
		t.Fatal(err)
	}
	public := &OSS{bucket: bucket, publicBase: "https://cdn.example.com", prefix: "refs"}
	before := time.Now().Unix()
	raw, err := public.Signed().Put(context.Background(), "job/input.png", []byte("fixture"), "image/png")
	if err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	expires, err := strconv.ParseInt(u.Query().Get("Expires"), 10, 64)
	if err != nil || expires < before+3590 || expires > time.Now().Unix()+3610 || u.Query().Get("Signature") == "" || puts != 1 {
		t.Fatal("missing bounded signature")
	}
	if public.signed {
		t.Fatal("mutated existing video uploader")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err = public.Signed().Put(ctx, "cancelled", []byte("fixture"), "image/png"); err == nil {
		t.Fatal("ignored cancellation")
	}
}
