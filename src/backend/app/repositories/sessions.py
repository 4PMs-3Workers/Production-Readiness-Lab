"""Session storage never receives raw bearer tokens."""

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import load_only

from app.models import Session, User


async def find_with_user(
    db: AsyncSession, token_hash: bytes
) -> tuple[Session, User, datetime] | None:
    row = (
        await db.execute(
            select(Session, User, func.utc_timestamp(6))
            .options(
                load_only(Session.id, Session.expires_at, Session.revoked_at, raiseload=True),
                load_only(
                    User.id, User.email, User.name, User.role, User.is_active, raiseload=True
                ),
            )
            .join(User, User.id == Session.user_id)
            .where(Session.token_hash == token_hash)
        )
    ).first()
    return (row[0], row[1], row[2].replace(tzinfo=UTC)) if row is not None else None


async def add_session(db: AsyncSession, session: Session) -> None:
    db.add(session)
    await db.flush()


async def lock_active_by_id(
    db: AsyncSession, session_id: UUID, user_id: UUID, now: datetime
) -> Session | None:
    return await db.scalar(
        select(Session)
        .where(
            Session.id == session_id,
            Session.user_id == user_id,
            Session.revoked_at.is_(None),
            Session.expires_at > now,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )


async def revoke_one(db: AsyncSession, session_id: UUID, user_id: UUID, now: datetime) -> None:
    await db.execute(
        update(Session)
        .where(Session.id == session_id, Session.user_id == user_id, Session.revoked_at.is_(None))
        .values(revoked_at=now)
    )


async def revoke_all(db: AsyncSession, user_id: UUID, now: datetime) -> None:
    await db.execute(
        update(Session)
        .where(Session.user_id == user_id, Session.revoked_at.is_(None))
        .values(revoked_at=now)
    )
