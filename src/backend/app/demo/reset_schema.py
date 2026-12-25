"""Read-only catalog proof, including effects that could escape the selected schema."""

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.demo.data import SeedError
from app.demo.loader import check_database
from app.models import Base


async def schema_catalog(db: AsyncSession, target: str) -> dict[str, object]:
    grants = (await db.execute(text("SHOW GRANTS FOR CURRENT_USER"))).scalars().all()
    privileges: set[str] = set()
    for grant in grants:
        if " ON *.* TO " in grant and grant.startswith("GRANT "):
            privileges.update(grant[6:].split(" ON *.* TO ")[0].split(", "))
    if any(grant.startswith("REVOKE ") for grant in grants) or not (
        {"SELECT", "PROCESS", "TRIGGER", "EVENT"} <= privileges or "ALL PRIVILEGES" in privileges
    ):
        # SELECT exposes cross-schema FK/routine metadata; TRIGGER/EVENT have separate
        # visibility rules. Partial revokes could hide an incoming foreign reference.
        raise SeedError(
            "Demo schema: direct global SELECT/PROCESS/TRIGGER/EVENT visibility required"
        )
    tables = (
        await db.execute(
            text(
                "SELECT TABLE_NAME, TABLE_TYPE, ENGINE FROM information_schema.TABLES "
                "WHERE TABLE_SCHEMA = :target ORDER BY TABLE_NAME"
            ),
            {"target": target},
        )
    ).all()
    if {row[0] for row in tables} != {*Base.metadata.tables, "alembic_version"} or any(
        row[1] != "BASE TABLE" or row[2] != "InnoDB" for row in tables
    ):
        raise SeedError("Demo schema: unknown objects or nontransactional tables")
    for kind in ("TRIGGERS", "ROUTINES", "EVENTS"):
        column = {
            "TRIGGERS": "TRIGGER_SCHEMA",
            "ROUTINES": "ROUTINE_SCHEMA",
            "EVENTS": "EVENT_SCHEMA",
        }[kind]
        if await db.scalar(
            text(f"SELECT COUNT(*) FROM information_schema.{kind} WHERE {column} = :target"),
            {"target": target},
        ):
            raise SeedError("Demo schema: triggers, routines and events are not permitted")
    edges = (
        await db.execute(
            text(
                "SELECT TABLE_SCHEMA, REFERENCED_TABLE_SCHEMA "
                "FROM information_schema.KEY_COLUMN_USAGE "
                "WHERE REFERENCED_TABLE_NAME IS NOT NULL AND "
                "(TABLE_SCHEMA = :target OR REFERENCED_TABLE_SCHEMA = :target)"
            ),
            {"target": target},
        )
    ).all()
    if any(row[0] != target or row[1] != target for row in edges):
        raise SeedError("Demo schema: cross-database references are not permitted")
    catalog: dict[str, object] = {"tables": [list(row) for row in tables]}
    queries = {
        "columns": "SELECT TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, COLUMN_DEFAULT, "
        "IS_NULLABLE, COLUMN_TYPE, COLLATION_NAME, EXTRA, GENERATION_EXPRESSION "
        "FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :target "
        "ORDER BY TABLE_NAME, ORDINAL_POSITION",
        "indexes": "SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME, "
        "SUB_PART, COLLATION, EXPRESSION, IS_VISIBLE FROM information_schema.STATISTICS "
        "WHERE TABLE_SCHEMA = :target ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX",
        "keys": "SELECT TABLE_NAME, CONSTRAINT_NAME, COLUMN_NAME, ORDINAL_POSITION, "
        "REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE "
        "WHERE TABLE_SCHEMA = :target ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION",
        "references": "SELECT TABLE_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME, "
        "UPDATE_RULE, DELETE_RULE "
        "FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = :target "
        "ORDER BY TABLE_NAME, CONSTRAINT_NAME",
        "checks": "SELECT t.TABLE_NAME, t.CONSTRAINT_NAME, t.ENFORCED, c.CHECK_CLAUSE "
        "FROM information_schema.TABLE_CONSTRAINTS t JOIN information_schema.CHECK_CONSTRAINTS c "
        "ON t.CONSTRAINT_SCHEMA = c.CONSTRAINT_SCHEMA AND t.CONSTRAINT_NAME = c.CONSTRAINT_NAME "
        "WHERE t.CONSTRAINT_SCHEMA = :target ORDER BY t.TABLE_NAME, t.CONSTRAINT_NAME",
    }
    for name, query in queries.items():
        catalog[name] = [
            list(row) for row in (await db.execute(text(query), {"target": target})).all()
        ]
    # First prove that every expected name is an ordinary base table. Reading
    # alembic_version before this could evaluate an unreviewed replacement view.
    await check_database(db, target)
    return catalog


async def require_offline(db: AsyncSession) -> None:
    if await db.scalar(
        text(
            "SELECT COUNT(*) FROM information_schema.PROCESSLIST "
            "WHERE DB = DATABASE() AND ID <> CONNECTION_ID()"
        )
    ):
        raise SeedError(
            "Demo maintenance: other target connections exist; stop and drain API/worker"
        )
