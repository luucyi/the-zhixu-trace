"""Allow separate client request keys to resolve to a single deduplicated job."""

from alembic import op

revision = "0002_request_keys"
down_revision = "0001_workspace"
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""CREATE TABLE request_keys (
        workspace_id text REFERENCES workspaces, user_id text REFERENCES users,
        operation text, request_key text, fingerprint text NOT NULL, job_id text NOT NULL REFERENCES jobs,
        PRIMARY KEY(workspace_id,user_id,operation,request_key))""")
    op.execute("""INSERT INTO request_keys SELECT workspace_id,user_id,kind,request_key,fingerprint,id
        FROM jobs WHERE request_key IS NOT NULL""")
    op.execute("ALTER TABLE jobs DROP COLUMN request_key, DROP COLUMN fingerprint")


def downgrade():
    op.execute("ALTER TABLE jobs ADD COLUMN request_key text, ADD COLUMN fingerprint text")
    op.execute("""UPDATE jobs j SET request_key=r.request_key,fingerprint=r.fingerprint
        FROM request_keys r WHERE j.id=r.job_id AND r.operation=j.kind""")
    op.execute("ALTER TABLE jobs ADD UNIQUE(workspace_id,user_id,kind,request_key)")
    op.execute("DROP TABLE request_keys")
