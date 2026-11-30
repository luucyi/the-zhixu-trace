CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE users (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    email text NOT NULL UNIQUE, password_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
    token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES users ON DELETE CASCADE,
    csrf_hash text NOT NULL, expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE auth_limits (bucket text PRIMARY KEY, hits int NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE workspaces (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text, name text NOT NULL,
    export_epoch bigint NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE workspace_members (
    workspace_id text REFERENCES workspaces ON DELETE CASCADE, user_id text REFERENCES users ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('owner','editor','viewer')), PRIMARY KEY(workspace_id,user_id)
);
CREATE INDEX memberships_by_user ON workspace_members(user_id);
CREATE TABLE collections (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text, workspace_id text NOT NULL REFERENCES workspaces,
    name text NOT NULL, description text NOT NULL DEFAULT '', color text NOT NULL DEFAULT '#759c87',
    kind text NOT NULL DEFAULT 'topic', created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(workspace_id,name)
);
CREATE TABLE tags (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text, workspace_id text NOT NULL REFERENCES workspaces,
    name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(workspace_id,name)
);
CREATE TABLE documents (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text, workspace_id text NOT NULL REFERENCES workspaces,
    title text NOT NULL, author text NOT NULL DEFAULT '', kind text NOT NULL DEFAULT '资料',
    favorite boolean NOT NULL DEFAULT false, archived boolean NOT NULL DEFAULT false,
    current_version_id text, requested_extraction_id text, published_extraction_id text,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz
);
CREATE INDEX documents_space ON documents(workspace_id,created_at DESC,id DESC) WHERE deleted_at IS NULL;
CREATE TABLE document_collections (
    document_id text REFERENCES documents ON DELETE CASCADE, collection_id text REFERENCES collections ON DELETE CASCADE,
    PRIMARY KEY(document_id,collection_id)
);
CREATE INDEX documents_by_collection ON document_collections(collection_id);
CREATE TABLE document_tags (
    document_id text REFERENCES documents ON DELETE CASCADE, tag_id text REFERENCES tags ON DELETE CASCADE,
    PRIMARY KEY(document_id,tag_id)
);
CREATE INDEX documents_by_tag ON document_tags(tag_id);
CREATE TABLE document_versions (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text, document_id text NOT NULL REFERENCES documents ON DELETE CASCADE,
    number int NOT NULL, filename text NOT NULL, file_type text NOT NULL, size bigint NOT NULL,
    sha256 text NOT NULL, storage_key text NOT NULL UNIQUE, source_url text,
    created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(document_id,number)
);
CREATE INDEX versions_hash ON document_versions(sha256);
CREATE TABLE extractions (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text, version_id text NOT NULL REFERENCES document_versions ON DELETE CASCADE,
    parser text NOT NULL DEFAULT 'trace-1', status text NOT NULL DEFAULT 'queued', warning text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX extractions_by_version ON extractions(version_id);
ALTER TABLE documents ADD FOREIGN KEY(current_version_id) REFERENCES document_versions ON DELETE SET NULL;
ALTER TABLE documents ADD FOREIGN KEY(requested_extraction_id) REFERENCES extractions ON DELETE SET NULL;
ALTER TABLE documents ADD FOREIGN KEY(published_extraction_id) REFERENCES extractions ON DELETE SET NULL;
CREATE TABLE source_blocks (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text, extraction_id text NOT NULL REFERENCES extractions ON DELETE CASCADE,
    ordinal int NOT NULL, page_index int, body text NOT NULL, UNIQUE(extraction_id,ordinal)
);
CREATE TABLE chunks (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text, block_id text NOT NULL REFERENCES source_blocks ON DELETE CASCADE,
    start_offset int NOT NULL, end_offset int NOT NULL, tokens text NOT NULL,
    lexemes tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig,tokens)) STORED,
    embedding vector, embedding_model text, UNIQUE(block_id,start_offset)
);
CREATE INDEX chunks_lexemes ON chunks USING gin(lexemes);
CREATE TABLE notes (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text, workspace_id text NOT NULL REFERENCES workspaces,
    collection_id text REFERENCES collections ON DELETE SET NULL, title text NOT NULL, body text NOT NULL DEFAULT '',
    kind text NOT NULL, revision int NOT NULL DEFAULT 1, tokens text NOT NULL,
    lexemes tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig,tokens)) STORED,
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notes_lexemes ON notes USING gin(lexemes);
CREATE INDEX notes_space ON notes(workspace_id,created_at DESC,id DESC);
CREATE TABLE note_revisions (
    note_id text REFERENCES notes ON DELETE CASCADE, revision int NOT NULL, snapshot jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(note_id,revision)
);
-- Only offsets are persisted. All excerpts are read from the authorized immutable block.
CREATE TABLE citations (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text, workspace_id text NOT NULL REFERENCES workspaces,
    document_id text NOT NULL, version_id text NOT NULL, extraction_id text NOT NULL,
    block_id text REFERENCES source_blocks ON DELETE SET NULL, start_offset int NOT NULL, end_offset int NOT NULL,
    CHECK(start_offset >= 0 AND end_offset > start_offset)
);
CREATE INDEX citations_document ON citations(document_id);
CREATE TABLE note_links (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text, note_id text NOT NULL REFERENCES notes ON DELETE CASCADE,
    target_note_id text REFERENCES notes ON DELETE CASCADE, citation_id text REFERENCES citations,
    is_annotation boolean NOT NULL DEFAULT false, CHECK(num_nonnulls(target_note_id,citation_id)=1),
    CHECK(note_id <> target_note_id), UNIQUE(note_id,target_note_id), UNIQUE(note_id,citation_id)
);
CREATE TABLE messages (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text, workspace_id text NOT NULL REFERENCES workspaces,
    question text NOT NULL, scope jsonb NOT NULL, mode text, notice text, model text,
    prompt_version text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE answer_claims (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text, message_id text NOT NULL REFERENCES messages ON DELETE CASCADE,
    ordinal int NOT NULL, kind text NOT NULL, body text, UNIQUE(message_id,ordinal)
);
CREATE TABLE claim_sources (
    claim_id text REFERENCES answer_claims ON DELETE CASCADE, citation_id text REFERENCES citations,
    PRIMARY KEY(claim_id,citation_id)
);
-- queued rows double as the transactional outbox. Only PostgreSQL owns job state.
CREATE TABLE jobs (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text, workspace_id text NOT NULL REFERENCES workspaces,
    user_id text NOT NULL REFERENCES users, kind text NOT NULL, target_id text NOT NULL,
    request_key text, fingerprint text, status text NOT NULL DEFAULT 'queued', stage text NOT NULL DEFAULT 'queued',
    attempts int NOT NULL DEFAULT 0, runner text, lease_until timestamptz, dispatched_at timestamptz,
    error text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(workspace_id,user_id,kind,request_key)
);
CREATE INDEX jobs_delivery ON jobs(status,dispatched_at);
CREATE INDEX jobs_target ON jobs(target_id);
CREATE TABLE job_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, job_id text NOT NULL REFERENCES jobs ON DELETE CASCADE,
    event text NOT NULL, data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX job_event_cursor ON job_events(job_id,id);
CREATE TABLE exports (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text, workspace_id text NOT NULL REFERENCES workspaces,
    epoch bigint NOT NULL, ready boolean NOT NULL DEFAULT false, expires_at timestamptz NOT NULL DEFAULT now()+interval '1 day'
);
CREATE TABLE audit_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, workspace_id text NOT NULL REFERENCES workspaces,
    user_id text NOT NULL REFERENCES users, action text NOT NULL, target_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
