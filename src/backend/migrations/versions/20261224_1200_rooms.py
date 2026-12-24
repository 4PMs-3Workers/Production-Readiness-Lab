"""Add the administrator-managed consultation room catalog."""

import sqlalchemy as sa
from alembic import context, op
from sqlalchemy.dialects.mysql import BINARY

revision = "20261224_1200_rooms"
down_revision = "20261212_1200_support"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "rooms",
        sa.Column("id", BINARY(16), primary_key=True),
        sa.Column("name", sa.String(150), nullable=False),
        sa.Column("name_key", sa.String(300), nullable=False),
        sa.UniqueConstraint("name_key", name="uq_rooms_name_key"),
        mysql_engine="InnoDB",
        mysql_charset="utf8mb4",
        mysql_collate="utf8mb4_0900_ai_ci",
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM rooms)")):
        raise RuntimeError("Refusing to discard the room catalog")
    # MySQL commits DDL implicitly. Check every protected step on this
    # downgrade path before dropping even an empty catalog.
    script = context.get_context().script
    if script is None:
        raise RuntimeError("Cannot verify downgrade path without the migration scripts")
    for step in script.iterate_revisions(revision, context.get_revision_argument()):
        if step.revision in {down_revision, "20261211_1200_faculty_routing"}:
            step.module.check_downgrade()
    op.drop_table("rooms")
