-- TASK-FLOW-002: current episode spans are bound to an immutable source version.
ALTER TABLE episodes ADD COLUMN source_version integer NOT NULL DEFAULT 1 CHECK (source_version > 0);
UPDATE episodes e SET source_version = p.current_source_version
FROM projects p WHERE p.workspace_id = e.workspace_id AND p.id = e.project_id;

CREATE TABLE script_edit_requests (
    workspace_id text NOT NULL,
    project_id text NOT NULL,
    idempotency_key text NOT NULL,
    request_sha256 text NOT NULL CHECK (length(request_sha256) = 64),
    result jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, project_id, idempotency_key),
    FOREIGN KEY (workspace_id, project_id) REFERENCES projects(workspace_id, id) ON DELETE CASCADE
);
