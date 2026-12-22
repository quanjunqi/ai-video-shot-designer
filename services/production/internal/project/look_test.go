package project

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestLookValidation(t *testing.T) {
	good := Look{Revision: 1, TemplateID: "cel", TemplateVersion: "v1", Name: "漫画", Prompt: "清晰轮廓"}
	if err := good.Validate(); err != nil {
		t.Fatal(err)
	}
	for _, change := range []func(*Look){func(l *Look) { l.Revision = 0 }, func(l *Look) { l.Prompt = "" }, func(l *Look) { l.Name = "\x00" }, func(l *Look) { l.Requirements = strings.Repeat("字", 4001) }, func(l *Look) { l.ReferenceAssetID = "https://example.test/image" }} {
		invalid := good
		change(&invalid)
		if invalid.Validate() == nil {
			t.Fatalf("accepted invalid look: %+v", invalid)
		}
	}
}

func TestPostgresProjectLookRoundtripAndRevisionIsolation(t *testing.T) {
	store := testPostgresStore(t)
	ctx := context.Background()
	first, _, err := store.Create(ctx, "look-workspace", "actor", "first", validInput())
	if err != nil {
		t.Fatal(err)
	}
	other, _, err := store.Create(ctx, "look-workspace", "actor", "other", validInput())
	if err != nil {
		t.Fatal(err)
	}
	look := Look{Revision: 1, TemplateID: "cel", TemplateVersion: "v1", Name: "项目漫画", Prompt: "清晰轮廓", Requirements: "保留本色"}
	updated, err := store.Update(ctx, "look-workspace", first.ID, UpdateInput{ProjectLook: &look})
	if err != nil {
		t.Fatal(err)
	}
	var actual Look
	if err = json.Unmarshal(updated.ProjectLook, &actual); err != nil || actual != look {
		t.Fatalf("look not saved: %v %+v", err, actual)
	}
	if _, err = store.Update(ctx, "look-workspace", first.ID, UpdateInput{ProjectLook: &look}); err != ErrInvalid {
		t.Fatalf("stale revision accepted: %v", err)
	}
	list, err := store.List(ctx, "look-workspace", 100)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range list.Items {
		if p.ID == first.ID && string(p.ProjectLook) == "{}" {
			t.Fatal("list dropped look")
		}
	}
	untouched, err := store.Get(ctx, "look-workspace", other.ID)
	if err != nil || string(untouched.ProjectLook) != "{}" {
		t.Fatalf("other project changed: %v", err)
	}
}
