"""Pydantic v2 schemas for papers (docs/api/openapi.yaml: PaperContent, PaperDocument, PaperCreate, ...)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Lang = Literal["Hinglish", "English", "Hindi", "Gujarati"]
# The spec lists single/multi/truefalse/text/okng/photo; the prototype writes "subjective" for text answers.
QType = Literal["single", "multi", "truefalse", "text", "okng", "photo", "subjective"]
Skill = Literal["Tightening", "Torquing", "5S", "Safety", "Attitude", "Quality", "Others"]
Variant = Literal["first", "refresher"]
DocState = Literal["new", "live", "draft", "review", "changes"]

KEY = Field(min_length=1, max_length=64)


class Question(BaseModel):
    """One question. Unknown fields are kept as sent (spec: additionalProperties true)."""

    model_config = ConfigDict(extra="allow")

    question_key: str = KEY
    type: QType
    text: str = Field(default="", max_length=4000)
    lang: Lang = "Hinglish"
    op_text: str = Field(default="", max_length=4000)
    input: Literal["Text", "Image", "Audio"] = "Text"
    image: str | None = Field(default=None, max_length=500)
    audio: str | None = Field(default=None, max_length=500)
    options: list[str] = Field(default_factory=list, max_length=6)
    # Issue 26/27: a picture / sound clip URL per option (same order as options; null = none). Stored in `extra`.
    option_images: list[str | None] = Field(default_factory=list, max_length=6)
    option_audio: list[str | None] = Field(default_factory=list, max_length=6)
    correct: list[int] = Field(default_factory=list, max_length=6)
    okng: Literal["OK", "NG"] = "OK"
    answer_key: str = Field(default="", max_length=4000)
    written: bool = True
    voice: bool = False
    voice_eval: Literal["OK/NG", "Marks"] = "OK/NG"
    evidence: Literal["None", "Optional", "Required"] = "None"
    marks: float = Field(default=2, ge=0, le=9999)
    mandatory: bool = False
    subtopic: str | None = Field(default=None, max_length=200)
    skill: Skill | None = None
    group_key: str | None = Field(default=None, max_length=64)
    ai: dict[str, Any] | None = None
    translations: dict[str, str] | None = None

    @field_validator("option_images", "option_audio")
    @classmethod
    def _media_urls(cls, v: list[str | None]) -> list[str | None]:
        if any(x is not None and len(x) > 500 for x in v):
            raise ValueError("a media URL is at most 500 characters (upload the file first)")
        return v

    @field_validator("correct")
    @classmethod
    def _correct_in_range(cls, v: list[int]) -> list[int]:
        if any(i < 0 or i > 5 for i in v):
            raise ValueError("correct holds option positions 0-5")
        return v


class Settings(BaseModel):
    model_config = ConfigDict(extra="allow")

    attempt: Literal["Written", "Trainer"] = "Written"
    shuffle: bool = True
    out_lang: Lang = "Hinglish"


class ChecklistStep(BaseModel):
    model_config = ConfigDict(extra="allow")

    step_key: str = KEY
    text: str = Field(max_length=2000)
    kind: str | None = None
    marks: float | None = None
    key_point: str | None = Field(default=None, max_length=2000)  # what to watch for (prototype keyPoint)
    check: str | None = Field(default=None, max_length=2000)  # how the evaluator checks it


class Checklist(BaseModel):
    station_code: str = Field(min_length=1, max_length=32)
    wis_rev: int = 0
    steps: list[ChecklistStep] = Field(default_factory=list, max_length=500)


class Draw(BaseModel):
    model_config = ConfigDict(extra="allow")

    on: bool = False
    per_topic: dict[str, int] = Field(default_factory=dict)
    total_marks: float = Field(default=0, ge=0, le=10000)  # issue 41: 0 = no fixed total

    @field_validator("per_topic")
    @classmethod
    def _non_negative(cls, v: dict[str, int]) -> dict[str, int]:
        if any(n < 0 for n in v.values()):
            raise ValueError("counts are 0 or more")
        return v


class PaperContent(BaseModel):
    """The whole paper: questions, groups, pass mark, settings, OJT checklist, draw."""

    questions: list[Question] = Field(max_length=1000)
    groups: list[dict[str, Any]] = Field(default_factory=list, max_length=50)
    overall_pass: float = Field(ge=0, le=100)
    settings: Settings = Field(default_factory=Settings)
    checklist: Checklist | None = None
    copied_from: str | None = Field(default=None, max_length=300)
    draw: Draw | None = None

    @model_validator(mode="after")
    def _unique_keys(self) -> PaperContent:
        keys = [q.question_key for q in self.questions]
        if len(set(keys)) != len(keys):
            raise ValueError("question_key must be unique in a paper")
        return self


class SentBack(BaseModel):
    by: str
    at: datetime
    note: str


class VersionMeta(BaseModel):
    version: int
    minor: int
    state: DocState
    request_id: uuid.UUID | None = None
    sent_back: SentBack | None = None
    etag: str
    updated_at: datetime | None = None


class PaperContentOut(BaseModel):
    """PaperContent as returned. Questions are plain objects: trainee roles get them without the answer key."""

    questions: list[dict[str, Any]]
    groups: list[dict[str, Any]] = Field(default_factory=list)
    overall_pass: float
    settings: dict[str, Any] = Field(default_factory=dict)
    checklist: dict[str, Any] | None = None
    copied_from: str | None = None
    draw: dict[str, Any] | None = None


class PaperDocument(BaseModel):
    id: uuid.UUID
    plant_id: uuid.UUID
    shop_id: uuid.UUID
    paper_key: str
    training_id: uuid.UUID | None = None
    assessment_id: uuid.UUID | None = None
    variant: Variant
    station_code: str | None = None
    meta: VersionMeta
    live: PaperContentOut | None
    draft: PaperContentOut | None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    created_by: uuid.UUID | None = None


class PaperCreate(BaseModel):
    shop_id: uuid.UUID
    training_id: uuid.UUID | None = None
    assessment_id: uuid.UUID | None = None
    variant: Variant
    station_code: str | None = Field(default=None, max_length=32)
    copy_from_paper_id: uuid.UUID | None = None

    @model_validator(mode="after")
    def _one_owner(self) -> PaperCreate:
        if (self.training_id is None) == (self.assessment_id is None):
            raise ValueError("give exactly one of training_id or assessment_id")
        return self


class RestoreInput(BaseModel):
    version: int = Field(ge=1)
    minor: int | None = Field(default=None, ge=0)


class VersionEntry(BaseModel):
    version: int
    minor: int
    at: datetime
    by: str
    note: str
    kind: Literal["approved", "sequence", "direct"]
    request_id: uuid.UUID | None = None


class PaperSubmissionInput(BaseModel):
    paper_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    note: str = Field(default="", max_length=2000)


class ChangeResult(BaseModel):
    status: Literal["done", "pending"]
    approval_request_id: uuid.UUID | None = None
    resource_id: uuid.UUID | None = None


class MediaFile(BaseModel):
    """An uploaded question / option picture or sound clip (issues 25-27)."""

    kind: Literal["image", "audio"]
    url: str
    content_type: str
    size: int


class PageMeta(BaseModel):
    next_cursor: str | None
    has_more: bool


class PaperPage(BaseModel):
    data: list[PaperDocument]
    page: PageMeta


class VersionPage(BaseModel):
    data: list[VersionEntry]
    page: PageMeta


class PaperOverviewRow(BaseModel):
    # Shortcut: the spec requires training_id; assessment rows (assessments=true) have none, so it is
    # nullable here and assessment_id is added. Upgrade the spec when the UI is wired.
    training_id: uuid.UUID | None
    assessment_id: uuid.UUID | None = None
    paper_id: uuid.UUID | None = None
    paper_key: str
    label: str = ""
    owner_cap: str | None = None
    status: str
    station_code: str | None = None
    variant: Variant = "first"
    questions: int = 0
    version: int = 0
    blocking: int = 0
    copy_from_paper_id: uuid.UUID | None = None


class OverviewPage(BaseModel):
    data: list[PaperOverviewRow]
    page: PageMeta
