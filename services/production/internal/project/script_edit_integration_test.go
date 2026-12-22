package project

import (
	"context"
	"errors"
	"sync"
	"testing"

	"shotdesigner/services/production/internal/episode"
	"shotdesigner/services/production/internal/scriptedit"
)

func TestScriptDraftAndAtomicApply(t *testing.T) {
	store := testPostgresStore(t)
	ctx := context.Background()
	input := validInput()
	input.SourceText = "甲😀\n乙\n丙"
	p, _, err := store.Create(ctx, "w", "a", "create", input)
	if err != nil {
		t.Fatal(err)
	}
	eps := episode.PostgresStore{Pool: store.Pool}
	for i, span := range [][2]int{{0, 4}, {4, 6}, {6, 7}} {
		if _, err := eps.Create(ctx, "w", p.ID, episode.CreateInput{ID: []string{"one", "two", "three"}[i], Index: i + 1, Title: "集", SourceSpanStart: span[0], SourceSpanEnd: span[1]}); err != nil {
			t.Fatal(err)
		}
	}
	edits := scriptedit.PostgresStore{Pool: store.Pool}
	draft := scriptedit.Input{Action: "draft", Content: "乙增加😀\n", ExpectedSourceVersion: 1, ExpectedDraftHash: scriptedit.Hash("")}
	r, err := edits.Edit(ctx, "w", "a", p.ID, "two", "draft", draft)
	if err != nil || r.SourceVersion != 1 || r.ScriptDraft == nil || *r.ScriptDraft != draft.Content {
		t.Fatalf("draft: %+v %v", r, err)
	}
	read, err := store.Get(ctx, "w", p.ID)
	if err != nil || read.SourceText != input.SourceText {
		t.Fatal("draft changed source", err)
	}
	if _, err := edits.Edit(ctx, "w", "a", p.ID, "two", "stale", draft); !errors.Is(err, scriptedit.ErrConflict) {
		t.Fatalf("stale draft: %v", err)
	}
	apply := draft
	apply.Action = "apply"
	apply.ExpectedDraftHash = scriptedit.Hash(draft.Content)
	r, err = edits.Edit(ctx, "w", "a", p.ID, "two", "apply", apply)
	if err != nil || r.SourceVersion != 2 || r.SourceText != "甲😀\n乙增加😀\n丙" || r.ScriptDraft != nil {
		t.Fatalf("apply: %+v %v", r, err)
	}
	r2, err := edits.Edit(ctx, "w", "a", p.ID, "two", "apply", apply)
	if err != nil || r2.SourceVersion != 2 {
		t.Fatal("same-key replay failed", err)
	}
	got, err := eps.Get(ctx, "w", p.ID, "three")
	if err != nil || got.SourceSpanStart != 10 || got.SourceSpanEnd != 11 || got.SourceVersion != 2 {
		t.Fatalf("later episode: %+v %v", got, err)
	}
	start, end, staleVersion, version := 10, 11, 1, 2
	if _, err := eps.Update(ctx, "w", p.ID, "three", episode.UpdateInput{SourceSpanStart: &start, SourceSpanEnd: &end}); !errors.Is(err, episode.ErrInvalid) {
		t.Fatalf("unguarded range update: %v", err)
	}
	if _, err := eps.Update(ctx, "w", p.ID, "three", episode.UpdateInput{SourceSpanStart: &start, SourceSpanEnd: &end, ExpectedSourceVersion: &staleVersion}); !errors.Is(err, episode.ErrConflict) {
		t.Fatalf("stale range update: %v", err)
	}
	if _, err := eps.Update(ctx, "w", p.ID, "three", episode.UpdateInput{SourceSpanStart: &start, SourceSpanEnd: &end, ExpectedSourceVersion: &version}); err != nil {
		t.Fatalf("current range update: %v", err)
	}
	invalidEnd := 1000
	if _, err := eps.Update(ctx, "w", p.ID, "three", episode.UpdateInput{SourceSpanStart: &start, SourceSpanEnd: &invalidEnd, ExpectedSourceVersion: &version}); !errors.Is(err, episode.ErrInvalid) {
		t.Fatalf("out of source range accepted: %v", err)
	}
	if _, err := eps.Update(ctx, "w", p.ID, "three", episode.UpdateInput{ScriptDraft: &draft.Content}); !errors.Is(err, episode.ErrInvalid) {
		t.Fatalf("legacy draft overwrite: %v", err)
	}
	replay, err := edits.Get(ctx, "w", p.ID, "apply")
	if err != nil || replay.SourceText != r.SourceText {
		t.Fatal("result lookup failed", err)
	}
	if _, err := edits.Get(ctx, "other", p.ID, "apply"); !errors.Is(err, scriptedit.ErrNotFound) {
		t.Fatal("workspace leak")
	}
	apply.Content = "different"
	if _, err := edits.Edit(ctx, "w", "a", p.ID, "two", "apply", apply); !errors.Is(err, scriptedit.ErrConflict) {
		t.Fatal("same key different payload accepted")
	}
	var old string
	if err := store.Pool.QueryRow(ctx, `SELECT content FROM source_versions WHERE workspace_id='w' AND project_id=$1 AND version=1`, p.ID).Scan(&old); err != nil || old != input.SourceText {
		t.Fatal("old source changed", err)
	}
}

func TestScriptApplyRollbackAndConcurrency(t *testing.T) {
	store := testPostgresStore(t)
	ctx := context.Background()
	in := validInput()
	in.SourceText = "甲\n乙"
	p, _, err := store.Create(ctx, "w", "a", "create", in)
	if err != nil {
		t.Fatal(err)
	}
	eps := episode.PostgresStore{Pool: store.Pool}
	if _, err := eps.Create(ctx, "w", p.ID, episode.CreateInput{ID: "one", Index: 1, Title: "集", SourceSpanStart: 0, SourceSpanEnd: 3}); err != nil {
		t.Fatal(err)
	}
	edits := scriptedit.PostgresStore{Pool: store.Pool}
	input := scriptedit.Input{Action: "apply", Content: "新文", ExpectedSourceVersion: 1, ExpectedDraftHash: scriptedit.Hash("")}
	// Fail after source version INSERT; the whole transaction must roll back.
	if _, err := store.Pool.Exec(ctx, `CREATE FUNCTION reject_test_edit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END $$; CREATE TRIGGER reject_test_edit BEFORE UPDATE ON episodes FOR EACH ROW EXECUTE FUNCTION reject_test_edit()`); err != nil {
		t.Fatal(err)
	}
	if _, err := edits.Edit(ctx, "w", "a", p.ID, "one", "rollback", input); err == nil {
		t.Fatal("injected failure not returned")
	}
	original, err := store.Get(ctx, "w", p.ID)
	if err != nil || original.CurrentSourceVersion != 1 || original.SourceText != in.SourceText {
		t.Fatal("partial commit", err)
	}
	var count int
	if err := store.Pool.QueryRow(ctx, `SELECT count(*) FROM source_versions WHERE project_id=$1`, p.ID).Scan(&count); err != nil || count != 1 {
		t.Fatal("orphan source version", err)
	}
	if _, err := store.Pool.Exec(ctx, `DROP TRIGGER reject_test_edit ON episodes`); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	results := make(chan error, 2)
	for _, key := range []string{"parallel-1", "parallel-2"} {
		wg.Add(1)
		go func(key string) {
			defer wg.Done()
			_, err := edits.Edit(ctx, "w", "a", p.ID, "one", key, input)
			results <- err
		}(key)
	}
	wg.Wait()
	close(results)
	success, conflict := 0, 0
	for err := range results {
		if err == nil {
			success++
		} else if errors.Is(err, scriptedit.ErrConflict) {
			conflict++
		} else {
			t.Fatal(err)
		}
	}
	if success != 1 || conflict != 1 {
		t.Fatalf("success=%d conflict=%d", success, conflict)
	}
}
