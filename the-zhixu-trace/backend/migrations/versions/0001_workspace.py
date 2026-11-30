"""Initial private workspace, immutable evidence and transactional job queue."""

from pathlib import Path

from alembic import op

revision = "0001_workspace"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    sql = Path(__file__).with_name("0001_schema.sql").read_text(encoding="utf-8")
    op.get_bind().exec_driver_sql(sql)


def downgrade():
    op.execute("""DROP TABLE audit_events, exports, job_events, jobs, claim_sources,
        answer_claims, messages, note_links, citations, note_revisions, notes, chunks,
        source_blocks, extractions, document_versions, document_tags, document_collections,
        documents, tags, collections, workspace_members, workspaces, sessions, auth_limits, users""")
