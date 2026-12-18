"""SQLAlchemy-Modelle. Jedes neue Modell hier importieren, damit Alembic es sieht.

Geldbeträge sind immer `Numeric(14, 2)` in der jeweiligen Währung, Wechselkurse
`Numeric(18, 8)` (Gruppenwährung je 1 Einheit Fremdwährung).
"""

import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    LargeBinary,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from spliddy_api.db import Base

Money = Numeric(14, 2)
Rate = Numeric(18, 8)
JsonType = JSON().with_variant(JSONB(), "postgresql")


def new_id() -> uuid.UUID:
    return uuid.uuid4()


class Timestamped:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


# --- Konten und Anmeldung ---------------------------------------------------


class User(Timestamped, Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(80))
    # Zufällige ID für WebAuthn (user.id), damit keine internen IDs rausgehen.
    webauthn_id: Mapped[bytes] = mapped_column(LargeBinary, unique=True)
    # Gast: per Cookie angemeldet, noch ohne Passkey. Wird zum echten Konto, sobald ein Passkey dazukommt.
    guest: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    # Profilfoto direkt in der DB (klein, vom Client auf 512 px verkleinert), kein S3 nötig.
    avatar: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True, deferred=True)
    avatar_type: Mapped[str | None] = mapped_column(String(30), nullable=True)
    avatar_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    credentials: Mapped[list["Credential"]] = relationship(back_populates="user", cascade="all, delete-orphan")


class Credential(Timestamped, Base):
    """Ein Passkey."""

    __tablename__ = "credentials"

    id: Mapped[bytes] = mapped_column(LargeBinary, primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    public_key: Mapped[bytes] = mapped_column(LargeBinary)
    sign_count: Mapped[int] = mapped_column(Integer, default=0)
    transports: Mapped[list[str] | None] = mapped_column(JsonType, nullable=True)
    name: Mapped[str] = mapped_column(String(80), default="Passkey")
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Domain (RP-ID), auf der der Passkey zuletzt funktioniert hat. Leer bei alten Passkeys.
    rp_id: Mapped[str | None] = mapped_column(String(255), nullable=True)

    user: Mapped[User] = relationship(back_populates="credentials")


class AuthSession(Timestamped, Base):
    __tablename__ = "auth_sessions"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    user_agent: Mapped[str | None] = mapped_column(String(300), nullable=True)


class ApiToken(Timestamped, Base):
    """Persönliche Tokens, etwa für den MCP-Server."""

    __tablename__ = "api_tokens"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AuthChallenge(Timestamped, Base):
    """Kurzlebige WebAuthn-Challenge zwischen options- und verify-Aufruf."""

    __tablename__ = "auth_challenges"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    challenge: Mapped[bytes] = mapped_column(LargeBinary)
    purpose: Mapped[str] = mapped_column(String(20))  # register | login
    data: Mapped[dict] = mapped_column(JsonType, default=dict)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class LoginLink(Timestamped, Base):
    """Einmal-Code, um sich auf einem neuen Gerät anzumelden und dort einen Passkey anzulegen."""

    __tablename__ = "login_links"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AppSetting(Base):
    """Schlüssel/Wert-Speicher für Server-Einstellungen (z. B. erzeugte VAPID-Schlüssel)."""

    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    value: Mapped[str] = mapped_column(Text)


class PushSubscription(Timestamped, Base):
    __tablename__ = "push_subscriptions"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    endpoint: Mapped[str] = mapped_column(Text, unique=True)
    p256dh: Mapped[str] = mapped_column(Text)
    auth: Mapped[str] = mapped_column(Text)


# --- Gruppen ----------------------------------------------------------------


class Group(Timestamped, Base):
    __tablename__ = "groups"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(120))
    emoji: Mapped[str] = mapped_column(String(16), default="👥")
    color: Mapped[str] = mapped_column(String(16), default="#ccfbf1")
    currency: Mapped[str] = mapped_column(String(3), default="EUR")
    invite_code: Mapped[str] = mapped_column(String(32), unique=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    members: Mapped[list["Member"]] = relationship(
        back_populates="group", order_by="Member.created_at", cascade="all, delete-orphan"
    )
    currencies: Mapped[list["GroupCurrency"]] = relationship(cascade="all, delete-orphan", order_by="GroupCurrency.code")


class GroupAccess(Timestamped, Base):
    """Welche Konten eine Gruppe sehen und bearbeiten dürfen."""

    __tablename__ = "group_access"

    group_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    notify: Mapped[bool] = mapped_column(Boolean, default=True)
    # Zeitraum für die Ausgaben-Kachel in der Gruppe: month | year | all
    period: Mapped[str] = mapped_column(String(10), default="month", server_default="month")


class Member(Timestamped, Base):
    """Person in einer Gruppe, mit oder ohne eigenes Konto (wie bei Splid)."""

    __tablename__ = "members"
    __table_args__ = (UniqueConstraint("group_id", "user_id"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    group_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("groups.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    color: Mapped[str] = mapped_column(String(16), default="#0f766e")
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)

    group: Mapped[Group] = relationship(back_populates="members")
    user: Mapped["User | None"] = relationship(lazy="selectin")


class GroupCurrency(Base):
    """Fremdwährung einer Gruppe mit Standardkurs (Gruppenwährung je 1 Einheit)."""

    __tablename__ = "group_currencies"

    group_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True)
    code: Mapped[str] = mapped_column(String(3), primary_key=True)
    rate: Mapped[Decimal] = mapped_column(Rate)


# --- Einträge (Ausgaben, Einnahmen, Überweisungen) --------------------------


class Entry(Timestamped, Base):
    __tablename__ = "entries"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    group_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("groups.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(10), default="expense")  # expense | income | transfer
    title: Mapped[str] = mapped_column(String(200), default="")
    emoji: Mapped[str | None] = mapped_column(String(16), nullable=True)
    category: Mapped[str] = mapped_column(String(30), default="other")
    amount: Mapped[Decimal] = mapped_column(Money)
    currency: Mapped[str] = mapped_column(String(3))
    rate: Mapped[Decimal] = mapped_column(Rate, default=Decimal(1))
    date: Mapped[date] = mapped_column(Date, index=True)
    split_mode: Mapped[str] = mapped_column(String(10), default="equal")  # equal | shares | percent | amounts
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    recurring_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("recurring.id", ondelete="SET NULL"), nullable=True
    )
    import_ref: Mapped[str | None] = mapped_column(String(80), nullable=True)

    parts: Mapped[list["EntryPart"]] = relationship(
        back_populates="entry", cascade="all, delete-orphan", lazy="selectin"
    )
    receipts: Mapped[list["Receipt"]] = relationship(
        back_populates="entry", cascade="all, delete-orphan", lazy="selectin", order_by="Receipt.created_at"
    )


class EntryPart(Base):
    """Anteil einer Person an einem Eintrag: was sie bezahlt hat und was auf sie entfällt.

    Beide Werte in der Währung des Eintrags. `weight` ist die Eingabe für die Aufteilung
    (Anteile, Prozent oder Betrag, je nach `split_mode`).
    """

    __tablename__ = "entry_parts"

    entry_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("entries.id", ondelete="CASCADE"), primary_key=True)
    member_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("members.id", ondelete="CASCADE"), primary_key=True)
    paid: Mapped[Decimal] = mapped_column(Money, default=Decimal(0))
    owed: Mapped[Decimal] = mapped_column(Money, default=Decimal(0))
    weight: Mapped[Decimal | None] = mapped_column(Numeric(14, 4), nullable=True)

    entry: Mapped[Entry] = relationship(back_populates="parts")


class Receipt(Timestamped, Base):
    __tablename__ = "receipts"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    entry_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("entries.id", ondelete="CASCADE"), index=True)
    content_type: Mapped[str] = mapped_column(String(60))
    data: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    size: Mapped[int] = mapped_column(Integer)

    entry: Mapped[Entry] = relationship(back_populates="receipts")


class EntryEvent(Base):
    """Verlauf: wer hat wann was an einem Eintrag geändert."""

    __tablename__ = "entry_events"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    group_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("groups.id", ondelete="CASCADE"), index=True)
    entry_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("entries.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    action: Mapped[str] = mapped_column(String(20))  # created | updated | deleted | restored
    snapshot: Mapped[dict] = mapped_column(JsonType)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Recurring(Timestamped, Base):
    """Wiederkehrender Eintrag (Miete, Abos). `template` hat dasselbe Format wie die API-Eingabe."""

    __tablename__ = "recurring"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=new_id)
    group_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("groups.id", ondelete="CASCADE"), index=True)
    template: Mapped[dict] = mapped_column(JsonType)
    frequency: Mapped[str] = mapped_column(String(10))  # weekly | monthly | yearly
    interval: Mapped[int] = mapped_column(Integer, default=1)
    start_date: Mapped[date] = mapped_column(Date)
    next_date: Mapped[date] = mapped_column(Date, index=True)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)


__all__ = [
    "Base",
    "User",
    "Credential",
    "AuthSession",
    "ApiToken",
    "AuthChallenge",
    "LoginLink",
    "AppSetting",
    "PushSubscription",
    "Group",
    "GroupAccess",
    "Member",
    "GroupCurrency",
    "Entry",
    "EntryPart",
    "Receipt",
    "EntryEvent",
    "Recurring",
]
