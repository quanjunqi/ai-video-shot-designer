package worker

import (
	"context"
	"testing"
)

func TestVideoFrameSources(t *testing.T) {
	for _, rt := range []map[string]interface{}{
		{"first_frame_url": "https://example.com/a"},
		{"last_frame_url": "https://example.com/b"},
		{"first_frame_url": 23, "last_frame_url": "https://example.com/b"},
		{"first_frame_url": "https://example.com/a", "last_frame_url": "https://example.com/b", "reference_image_urls": []interface{}{"https://example.com/c"}},
		{"first_frame_url": "https://example.com/a", "last_frame_url": "https://example.com/b", "reference_audio_urls": []interface{}{"https://example.com/c"}},
	} {
		if _, _, e := mcVideoImageSources(rt); e == nil {
			t.Fatal("invalid frame sources accepted")
		}
	}
	rt := map[string]interface{}{"first_frame_url": "https://example.com/first", "last_frame_url": "https://example.com/last"}
	refs, frames, e := mcVideoImageSources(rt)
	if e != nil || !frames || len(refs) != 2 || refs[0] != "https://example.com/first" {
		t.Fatalf("wrong frame sources: %v %v", refs, e)
	}
	in := mcVideoInput(rt, "dialogue", refs, nil)
	if in.FirstFrameURL != refs[0] || in.LastFrameURL != refs[1] || len(in.ReferenceImageURLs) != 0 {
		t.Fatal("named frames lost or mixed")
	}
	_, e = mcPublishReferenceImages(context.Background(), ModelCenterOptions{}, "j", "ws", []string{"http://localhost:4300/api/v1/assets/ast_frame/content"})
	if e == nil {
		t.Fatal("local frame bypassed publishing")
	}
}
