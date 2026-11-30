from typing import Literal

from fastapi import APIRouter
from pydantic import Field

from . import contracts as out
from .auth import Input, Name, User, member, resource
from .core import Db, PageSize, Problem, one, page, run

router = APIRouter(tags=["分类"])


class TagInput(Input):
    name: Name


class CollectionInput(TagInput):
    description: str = Field(default="", max_length=3000)
    color: str = Field(default="#759c87", pattern=r"^#[0-9a-fA-F]{6}$")
    kind: Literal["course", "topic"] = "topic"


class CollectionEdit(Input):
    name: Name | None = None
    description: str | None = Field(default=None, max_length=3000)
    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    kind: Literal["course", "topic"] | None = None


def scope_ids(db, table, ids, w):
    if ids:
        count = one(
            db,
            f"SELECT count(*) n FROM {table} WHERE workspace_id=:w AND id=ANY(:ids)",
            w=w,
            ids=list(set(ids)),
        )["n"]
        if count != len(set(ids)):
            raise Problem(422, "invalid_scope", "所选对象不属于当前空间。")


def set_relations(db, document, w, table, ids):
    if ids is None:
        return
    relation, key = (
        ("document_tags", "tag_id") if table == "tags" else ("document_collections", "collection_id")
    )
    scope_ids(db, table, ids, w)
    run(db, f"DELETE FROM {relation} WHERE document_id=:d", d=document)
    for item in set(ids):
        run(db, f"INSERT INTO {relation}(document_id,{key}) VALUES (:d,:id)", d=document, id=item)


@router.get("/workspaces/{w}/collections", response_model=out.Page[out.Collection])
def collections(w: str, user: User, db: Db, limit: PageSize = 50, cursor: str | None = None):
    member(db, user, w)
    return page(db, "SELECT * FROM collections WHERE workspace_id=:w", {"w": w}, limit, cursor)


@router.post("/workspaces/{w}/collections", status_code=201, response_model=out.Collection)
def create_collection(w: str, body: CollectionInput, user: User, db: Db):
    member(db, user, w, True)
    return one(
        db,
        """INSERT INTO collections(workspace_id,name,description,color,kind)
        VALUES (:w,:name,:description,:color,:kind) RETURNING *""",
        w=w,
        **body.model_dump(),
    )


@router.patch("/collections/{key}", response_model=out.Collection)
def edit_collection(key: str, body: CollectionEdit, user: User, db: Db):
    resource(db, "collections", key, user, True)
    return one(
        db,
        """UPDATE collections SET name=coalesce(:name,name), description=coalesce(:description,description),
        color=coalesce(:color,color),kind=coalesce(:kind,kind) WHERE id=:id RETURNING *""",
        id=key,
        **body.model_dump(),
    )


@router.delete("/collections/{key}", status_code=204)
def delete_collection(key: str, user: User, db: Db):
    resource(db, "collections", key, user, True)
    run(db, "DELETE FROM collections WHERE id=:id", id=key)


@router.get("/workspaces/{w}/tags", response_model=out.Page[out.Tag])
def tags(w: str, user: User, db: Db, limit: PageSize = 50, cursor: str | None = None):
    member(db, user, w)
    return page(db, "SELECT * FROM tags WHERE workspace_id=:w", {"w": w}, limit, cursor)


@router.post("/workspaces/{w}/tags", status_code=201, response_model=out.Tag)
def create_tag(w: str, body: TagInput, user: User, db: Db):
    member(db, user, w, True)
    return one(db, "INSERT INTO tags(workspace_id,name) VALUES (:w,:n) RETURNING *", w=w, n=body.name)


@router.delete("/tags/{key}", status_code=204)
def delete_tag(key: str, user: User, db: Db):
    resource(db, "tags", key, user, True)
    run(db, "DELETE FROM tags WHERE id=:id", id=key)
