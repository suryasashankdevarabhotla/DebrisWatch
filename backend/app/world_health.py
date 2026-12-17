from typing import Literal

from pydantic import AwareDatetime, BaseModel, Field, FiniteFloat, model_validator


class Sample(BaseModel):
    observed: AwareDatetime
    value: FiniteFloat


class Measurement(BaseModel):
    name: str
    unit: str
    value: FiniteFloat
    lower: FiniteFloat | None = None
    upper: FiniteFloat | None = None
    history: list[Sample] = Field(default_factory=list, max_length=180)
    recovery_per_minute: FiniteFloat | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def validate_limits(self):
        if self.lower is not None and self.upper is not None and self.upper < self.lower:
            raise ValueError("Invalid limit range")
        return self


class HealthReport(BaseModel):
    norad_id: int = Field(gt=0)
    source: str = Field(min_length=1)
    observed: AwareDatetime
    expires: AwareDatetime
    issue: str | None = None
    cause: str | None = None
    damage_status: Literal["unknown", "none", "suspected", "confirmed"] = "unknown"
    damage_details: str | None = None
    incident_id: str | None = None
    recommended_action: str | None = None
    estimated_damage_inr: FiniteFloat | None = Field(default=None, ge=0)
    parameters: list[Measurement] = Field(default_factory=list)

    @model_validator(mode="after")
    def check_time(self):
        if self.expires <= self.observed:
            raise ValueError("Expiry must follow the observation")
        return self


class HealthFeed(BaseModel):
    reports: list[HealthReport]
