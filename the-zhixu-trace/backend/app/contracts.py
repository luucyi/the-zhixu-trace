"""Public HTTP response types shared by the resource routes and OpenAPI."""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel


class Items[T](BaseModel):
    items: list[T]


class Page[T](Items[T]):
    next_cursor: str | None


class Entity(BaseModel):
    id: str


class Error(BaseModel):
    code: str
    message: str
    request_id: str
    fields: list[dict] | None = None


class UserInfo(Entity):
    email: str


class Workspace(Entity):
    name: str
    role: Literal["owner", "editor", "viewer"]
    created_at: datetime


class Session(BaseModel):
    user: UserInfo
    csrf_token: str | None


class Registered(Session):
    workspace: Workspace


class Tag(Entity):
    workspace_id: str
    name: str
    created_at: datetime


class Collection(Tag):
    kind: Literal["topic", "course"]
    description: str
    color: str


class JobReceipt(BaseModel):
    job_id: str


class IngestReceipt(JobReceipt):
    document_id: str
    version_id: str
    extraction_id: str
    status: str
    duplicate: bool


class QuestionReceipt(JobReceipt):
    message_id: str


class ExportReceipt(JobReceipt):
    export_id: str


class JobState(Entity):
    status: Literal["queued", "running", "succeeded", "failed", "cancelled"]


class Job(JobState):
    workspace_id: str
    kind: Literal["ingest", "question", "delete", "export"]
    target_id: str
    stage: str
    attempts: int
    error: str | None
    created_at: datetime


class Extraction(Entity):
    status: str
    warning: str | None


class Block(Entity):
    ordinal: int
    page_index: int | None
    body: str


class Blocks(Items[Block]):
    extraction: Extraction
    next_after: int | None
    total: int


class SourceBlock(BaseModel):
    block_id: str
    body: str
    page_index: int | None
    ordinal: int
    extraction_id: str
    version_id: str
    document_id: str
    workspace_id: str
    title: str
    file_type: str


class Version(Entity):
    number: int
    filename: str
    file_type: str
    size: int
    sha256: str
    source_url: str | None
    created_at: datetime


class Document(Entity):
    workspace_id: str
    title: str
    author: str
    document_date: date | None
    kind: str
    favorite: bool
    archived: bool
    current_version_id: str
    requested_extraction_id: str
    published_extraction_id: str | None
    published_version_id: str | None
    filename: str
    file_type: str
    size: int
    version_number: int
    status: str
    warning: str | None
    collection_ids: list[str]
    tag_ids: list[str]
    created_at: datetime
    updated_at: datetime


class Locator(BaseModel):
    kind: Literal["pdf", "paragraph"]
    page_index: int | None
    ordinal: int
    start_offset: int
    end_offset: int


class Citation(Entity):
    availability: Literal["available", "deleted"]
    workspace_id: str
    document_id: str
    version_id: str
    extraction_id: str
    block_id: str | None
    start_offset: int
    end_offset: int
    quote: str | None
    context: str | None
    context_start_offset: int | None = None
    locator: Locator | None = None
    title: str | None = None


class Annotation(Entity):
    note_id: str
    citation_id: str | None


class Link(Annotation):
    target_note_id: str | None
    is_annotation: bool
    citation: Citation | None = None


class NoteText(BaseModel):
    tags: list[str] = []
    title: str
    body: str
    kind: str
    collection_id: str | None


class Note(NoteText, Entity):
    workspace_id: str
    citation_count: int
    revision: int
    created_at: datetime
    updated_at: datetime


class Attachment(Entity):
    filename: str
    size: int


class NoteDetail(Note):
    attachments: list[Attachment]
    links: list[Link]


class Revision(BaseModel):
    revision: int
    snapshot: NoteText
    created_at: datetime


class Revisions(Items[Revision]):
    next_before: int | None


class Hit(Entity):
    title: str
    text: str
    methods: list[Literal["keyword", "vector"]]


class DocumentHit(Hit):
    kind: Literal["document"]
    document_id: str
    version_id: str
    extraction_id: str
    block_id: str
    page_index: int | None
    ordinal: int
    start_offset: int
    end_offset: int


class NoteHit(Hit):
    kind: Literal["note"]
    note_id: str


class AnswerPart(Entity):
    ordinal: int
    kind: Literal["excerpt", "synthesis"]
    body: str | None
    availability: Literal["available", "source_deleted"]
    citations: list[Citation]


class Message(Entity):
    question: str
    scope: dict
    mode: Literal["generated", "extractive", "insufficient"] | None
    created_at: datetime


class Answer(Message):
    workspace_id: str
    model: str | None
    prompt_version: str | None
    notice: str | None
    job: JobState
    claims: list[AnswerPart]
