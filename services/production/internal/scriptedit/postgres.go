package scriptedit

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type PostgresStore struct{ Pool *pgxpool.Pool }

func (s PostgresStore) Get(ctx context.Context, workspace, project, key string) (Result, error) {
	var data []byte
	err := s.Pool.QueryRow(ctx, `SELECT result FROM script_edit_requests WHERE workspace_id=$1 AND project_id=$2 AND idempotency_key=$3`, workspace, project, key).Scan(&data)
	if errors.Is(err, pgx.ErrNoRows) {
		return Result{}, ErrNotFound
	}
	if err != nil {
		return Result{}, err
	}
	var result Result
	if err := json.Unmarshal(data, &result); err != nil {
		return Result{}, err
	}
	return result, nil
}

func (s PostgresStore) Edit(ctx context.Context, workspace, actor, project, episode, key string, in Input) (Result, error) {
	if err := in.Validate(key); err != nil {
		return Result{}, err
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return Result{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }() // best-effort after commit/rollback
	// The project lock serializes source edits and replay checks across instances.
	var version int
	err = tx.QueryRow(ctx, `SELECT current_source_version FROM projects WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, workspace, project).Scan(&version)
	if errors.Is(err, pgx.ErrNoRows) {
		return Result{}, ErrNotFound
	}
	if err != nil {
		return Result{}, err
	}
	payload, err := json.Marshal(struct {
		Actor, Episode string
		Input          Input
	}{actor, episode, in})
	if err != nil {
		return Result{}, err
	}
	digest := Hash(string(payload))
	var priorHash string
	var data []byte
	err = tx.QueryRow(ctx, `SELECT request_sha256,result FROM script_edit_requests WHERE workspace_id=$1 AND project_id=$2 AND idempotency_key=$3`, workspace, project, key).Scan(&priorHash, &data)
	if err == nil {
		if priorHash != digest {
			return Result{}, ErrConflict
		}
		var prior Result
		if err := json.Unmarshal(data, &prior); err != nil {
			return Result{}, err
		}
		return prior, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return Result{}, err
	}
	if version != in.ExpectedSourceVersion {
		return Result{}, ErrConflict
	}
	var source string
	if err := tx.QueryRow(ctx, `SELECT content FROM source_versions WHERE workspace_id=$1 AND project_id=$2 AND version=$3`, workspace, project, version).Scan(&source); err != nil {
		return Result{}, err
	}
	rows, err := tx.Query(ctx, `SELECT id,source_span_start,source_span_end,source_version,script_draft FROM episodes WHERE workspace_id=$1 AND project_id=$2 ORDER BY source_span_start,id FOR UPDATE`, workspace, project)
	if err != nil {
		return Result{}, err
	}
	result := Result{SourceVersion: version, SourceText: source, SourceHash: Hash(source), EpisodeID: episode, Spans: []Span{}}
	found := false
	var target Span
	for rows.Next() {
		var item Span
		var bound int
		var draft *string
		if err := rows.Scan(&item.ID, &item.Start, &item.End, &bound, &draft); err != nil {
			rows.Close()
			return Result{}, err
		}
		if bound != version {
			rows.Close()
			return Result{}, ErrConflict
		}
		result.Spans = append(result.Spans, item)
		if item.ID == episode {
			found = true
			target = item
			result.ScriptDraft = draft
		}
	}
	rowErr := rows.Err()
	rows.Close()
	if rowErr != nil {
		return Result{}, rowErr
	}
	if !found {
		return Result{}, ErrNotFound
	}
	draftText := ""
	if result.ScriptDraft != nil {
		draftText = *result.ScriptDraft
	}
	if Hash(draftText) != in.ExpectedDraftHash {
		return Result{}, ErrConflict
	}
	if in.Action == "apply" {
		next, delta, err := Replace(source, target.Start, target.End, in.Content)
		if err != nil {
			return Result{}, err
		}
		if len(next) > 2*1024*1024 {
			return Result{}, ErrInvalid
		}
		for i, item := range result.Spans {
			if item.ID == episode {
				result.Spans[i].End += delta
			} else if item.Start >= target.End {
				result.Spans[i].Start += delta
				result.Spans[i].End += delta
			} else if item.End > target.Start {
				return Result{}, ErrConflict
			}
		}
		result.SourceVersion++
		result.SourceText = next
		result.SourceHash = Hash(next)
		result.ScriptDraft = nil
		if _, err = tx.Exec(ctx, `INSERT INTO source_versions(workspace_id,project_id,version,content,sha256,created_by) VALUES($1,$2,$3,$4,$5,$6)`, workspace, project, result.SourceVersion, next, result.SourceHash, actor); err != nil {
			return Result{}, err
		}
		if _, err = tx.Exec(ctx, `UPDATE projects SET current_source_version=$3,updated_at=clock_timestamp() WHERE workspace_id=$1 AND id=$2`, workspace, project, result.SourceVersion); err != nil {
			return Result{}, err
		}
		for _, item := range result.Spans {
			if _, err = tx.Exec(ctx, `UPDATE episodes SET source_span_start=$4,source_span_end=$5,source_version=$6 WHERE workspace_id=$1 AND project_id=$2 AND id=$3`, workspace, project, item.ID, item.Start, item.End, result.SourceVersion); err != nil {
				return Result{}, err
			}
		}
	} else if in.Action == "draft" {
		content := in.Content
		result.ScriptDraft = &content
	} else {
		result.ScriptDraft = nil
	}
	if _, err = tx.Exec(ctx, `UPDATE episodes SET script_draft=$4,script_checked=false,interpretation_confirmed=false,updated_at=clock_timestamp() WHERE workspace_id=$1 AND project_id=$2 AND id=$3`, workspace, project, episode, result.ScriptDraft); err != nil {
		return Result{}, err
	}
	data, err = json.Marshal(result)
	if err != nil {
		return Result{}, err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO script_edit_requests(workspace_id,project_id,idempotency_key,request_sha256,result) VALUES($1,$2,$3,$4,$5)`, workspace, project, key, digest, data); err != nil {
		return Result{}, fmt.Errorf("record script edit: %w", err)
	}
	if err = tx.Commit(ctx); err != nil {
		return Result{}, err
	}
	return result, nil
}
