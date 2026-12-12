from pydantic import AwareDatetime, BaseModel, Field, FiniteFloat, model_validator


class Measurement(BaseModel):
    name: str
    unit: str
    value: FiniteFloat
    lower: FiniteFloat | None = None
    upper: FiniteFloat | None = None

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
    estimated_damage_inr: FiniteFloat | None = Field(default=None, ge=0)
    parameters: list[Measurement] = Field(default_factory=list)


class HealthFeed(BaseModel):
    reports: list[HealthReport]
