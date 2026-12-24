"""Add the administrator-managed consultation room catalog."""

import sqlalchemy as sa
from alembic import op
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
    op.drop_table("rooms")
