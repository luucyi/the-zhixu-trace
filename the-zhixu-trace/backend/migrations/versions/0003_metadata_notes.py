"""Editable document metadata, note tags and private attachments."""

from alembic import op

revision = "0003_metadata_notes"
down_revision = "0002_request_keys"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE documents ADD document_date date, ADD manual_fields text[] NOT NULL DEFAULT '{}'")
    # Existing titles and authors may have been manually corrected.
    op.execute("UPDATE documents SET manual_fields=ARRAY['title'] || CASE WHEN author<>'' THEN ARRAY['author'] ELSE '{}'::text[] END")
    op.execute("ALTER TABLE notes ADD tags text[] NOT NULL DEFAULT '{}'")
    op.execute("""CREATE TABLE note_attachments (
        id text PRIMARY KEY DEFAULT gen_random_uuid()::text, note_id text NOT NULL REFERENCES notes ON DELETE CASCADE,
        filename text NOT NULL, content bytea NOT NULL, size int NOT NULL, created_at timestamptz NOT NULL DEFAULT now())""")
    op.execute("CREATE INDEX attachments_note ON note_attachments(note_id)")


def downgrade():
    op.execute("DROP TABLE note_attachments")
    op.execute("ALTER TABLE notes DROP tags")
    op.execute("ALTER TABLE documents DROP document_date, DROP manual_fields")
