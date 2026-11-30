import hmac
import re
import secrets
from typing import Annotated

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import APIRouter, Depends, Request, Response
from fastapi.security import APIKeyHeader
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from . import contracts as out
from .core import (
    Db,
    PageSize,
    Problem,
    digest,
    missing,
    one,
    page,
    run,
    settings,
)

router = APIRouter()
passwords = PasswordHasher()
dummy_hash = passwords.hash(secrets.token_urlsafe(32))
cookie_name = "trace_session"
csrf_header = APIKeyHeader(name="X-CSRF-Token", auto_error=False)


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=240)]


class Credentials(Input):
    email: str = Field(max_length=254)
    password: str = Field(min_length=1, max_length=256)

    @field_validator("email")
    @classmethod
    def email_address(cls, value):
        value = value.strip().casefold()
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
            raise ValueError("请输入有效邮箱")
        return value


class Registration(Credentials):
    password: str = Field(min_length=10, max_length=256)
    workspace_name: Name = "个人空间"


class SpaceInput(Input):
    name: Name


class PasswordChange(Input):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=10, max_length=256)


def limit_auth(db, request, action):
    address = request.client.host if request.client else "local"
    key = digest(f"{action}/{address}")
    run(db, "DELETE FROM auth_limits WHERE expires_at <= now()")
    row = one(
        db,
        """INSERT INTO auth_limits VALUES (:key,1,now()+interval '10 minutes')
        ON CONFLICT(bucket) DO UPDATE SET hits=auth_limits.hits+1 RETURNING hits""",
        key=key,
    )
    db.commit()
    if row["hits"] > 30:
        raise Problem(429, "auth_rate_limited", "请求过于频繁，请稍后再试。")


def check_origin(request):
    origin = request.headers.get("origin")
    if origin and origin != str(request.base_url).rstrip("/") and origin not in settings.allowed_origins:
        raise Problem(403, "invalid_origin", "请求来源未获授权。")


def current_session(db, token):
    session = one(
        db,
        """SELECT u.id,u.email,s.csrf_hash FROM sessions s JOIN users u ON u.id=s.user_id
        WHERE s.token_hash=:key AND s.expires_at>now()""",
        key=digest(token or ""),
    )
    if not session:
        raise Problem(401, "login_required", "请先登录。")
    return session


def authenticate(request: Request, db: Db, csrf: Annotated[str | None, Depends(csrf_header)]):
    session = current_session(db, request.cookies.get(cookie_name))
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        check_origin(request)
        if not hmac.compare_digest(digest(csrf or ""), session["csrf_hash"]):
            raise Problem(403, "invalid_csrf", "会话校验失败，请重新获取 CSRF 令牌。")
    return session["id"]


User = Annotated[str, Depends(authenticate, scope="function")]


def member(db, user, workspace, write=False):
    row = one(
        db, "SELECT role FROM workspace_members WHERE workspace_id=:w AND user_id=:u", w=workspace, u=user
    )
    if not row:
        raise missing()
    if write and row["role"] == "viewer":
        raise Problem(403, "read_only", "当前空间仅有查看权限。")
    return row["role"]


def resource(db, table, key, user, write=False):
    # Table identifiers come exclusively from route code.
    extra = " AND deleted_at IS NULL" if table == "documents" else ""
    row = one(db, f"SELECT * FROM {table} WHERE id=:id{extra}", id=key)
    if not row:
        raise missing()
    member(db, user, row["workspace_id"], write)
    return row


def new_space(db, user, name):
    space = one(db, "INSERT INTO workspaces(name) VALUES (:name) RETURNING id,name,created_at", name=name)
    run(db, "INSERT INTO workspace_members VALUES (:w,:u,'owner')", w=space["id"], u=user)
    return {**space, "role": "owner"}


def begin_session(db, user, response):
    token = secrets.token_urlsafe(32)
    csrf = secrets.token_urlsafe(32)
    run(db, "DELETE FROM sessions WHERE expires_at <= now()")
    run(
        db,
        "INSERT INTO sessions VALUES (:key,:user,:csrf,now()+interval '14 days')",
        key=digest(token),
        user=user["id"],
        csrf=digest(csrf),
    )
    response.set_cookie(
        cookie_name,
        token,
        httponly=True,
        secure=settings.secure_cookie,
        samesite="lax",
        max_age=14 * 86400,
        path="/",
    )
    # Readable only to same-origin browser code. The server validates the session-bound digest.
    response.set_cookie(
        "trace_csrf", csrf, secure=settings.secure_cookie, samesite="lax", max_age=14 * 86400, path="/"
    )
    return {"user": {"id": user["id"], "email": user["email"]}, "csrf_token": csrf}


@router.post("/auth/register", status_code=201, tags=["账户"], response_model=out.Registered)
def register(body: Registration, request: Request, response: Response, db: Db):
    check_origin(request)
    limit_auth(db, request, "register")
    user = one(
        db,
        """INSERT INTO users(email,password_hash) VALUES (:email,:hashed)
        ON CONFLICT(email) DO NOTHING RETURNING id,email""",
        email=body.email,
        hashed=passwords.hash(body.password),
    )
    if not user:
        raise Problem(409, "email_in_use", "该邮箱已注册。")
    space = new_space(db, user["id"], body.workspace_name)
    return {**begin_session(db, user, response), "workspace": space}


@router.post("/auth/login", tags=["账户"], response_model=out.Session)
def login(body: Credentials, request: Request, response: Response, db: Db):
    check_origin(request)
    limit_auth(db, request, "login")
    user = one(db, "SELECT id,email,password_hash FROM users WHERE email=:email FOR SHARE", email=body.email)
    try:
        passwords.verify(user["password_hash"] if user else dummy_hash, body.password)
    except VerifyMismatchError:
        raise Problem(401, "invalid_credentials", "邮箱或密码有误。") from None
    if not user:
        raise Problem(401, "invalid_credentials", "邮箱或密码有误。")
    return begin_session(db, user, response)


@router.post("/auth/password", status_code=204, tags=["账户"])
def change_password(body: PasswordChange, request: Request, response: Response, user: User, db: Db):
    limit_auth(db, request, "change-password")
    row = one(db, "SELECT password_hash FROM users WHERE id=:u FOR UPDATE", u=user)
    current_session(db, request.cookies.get(cookie_name))
    try:
        passwords.verify(row["password_hash"], body.current_password)
    except VerifyMismatchError:
        raise Problem(403, "wrong_password", "当前密码不正确。") from None
    run(db, "UPDATE users SET password_hash=:h WHERE id=:u", h=passwords.hash(body.new_password), u=user)
    run(db, "DELETE FROM sessions WHERE user_id=:u", u=user)
    response.delete_cookie(cookie_name)
    response.delete_cookie("trace_csrf")


@router.get("/auth/me", tags=["账户"], response_model=out.Session)
def me(request: Request, user: User, db: Db):
    return {
        "user": one(db, "SELECT id,email FROM users WHERE id=:u", u=user),
        "csrf_token": request.cookies.get("trace_csrf"),
    }


@router.post("/auth/logout", status_code=204, tags=["账户"])
def logout(request: Request, response: Response, user: User, db: Db):
    run(db, "DELETE FROM sessions WHERE token_hash=:k", k=digest(request.cookies[cookie_name]))
    response.delete_cookie(cookie_name)
    response.delete_cookie("trace_csrf")


@router.get("/workspaces", tags=["空间"], response_model=out.Page[out.Workspace])
def spaces(user: User, db: Db, limit: PageSize = 30, cursor: str | None = None):
    return page(
        db,
        """SELECT w.id,w.name,w.created_at,m.role FROM workspaces w
        JOIN workspace_members m ON m.workspace_id=w.id WHERE m.user_id=:u""",
        {"u": user},
        limit,
        cursor,
    )


@router.post("/workspaces", status_code=201, tags=["空间"], response_model=out.Workspace)
def create_space(body: SpaceInput, user: User, db: Db):
    return new_space(db, user, body.name)
