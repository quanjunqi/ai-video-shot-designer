-- 每个工作区一条模型中心访问 Key（ADR-011：应用不再自建模型网关）。
--
-- 与 channel_credentials 的区别：那份是「上游供应商」的凭据，随网关一起退出本仓库；
-- 这份是「应用 → 模型中心」的访问凭证，长期保留。
-- 只存 AES-256-GCM 密文（密钥派生自 WORKSPACE_CRED_KEY，与凭据共用，未设置时 fail-closed）；
-- key_hint 只保留末 4 位用于辨认，禁止写入任何明文片段超过 4 位。

CREATE TABLE IF NOT EXISTS model_gateway_access (
    workspace_id text PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    key_ciphertext bytea NOT NULL,
    key_hint text NOT NULL DEFAULT '',
    key_version integer NOT NULL DEFAULT 1,
    updated_by text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
