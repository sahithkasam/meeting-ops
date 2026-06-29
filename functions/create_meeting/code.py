#input_type_name: CreateMeetingInput
#output_type_name: CreateMeetingResult
#function_name: create_meeting

from pydantic import BaseModel
from lemma_sdk import FunctionContext, Pod


class CreateMeetingInput(BaseModel):
    meeting_title: str
    participants: str = ""
    transcript: str


class CreateMeetingResult(BaseModel):
    meeting_id: str


async def create_meeting(ctx: FunctionContext, data: CreateMeetingInput) -> CreateMeetingResult:
    pod = Pod.from_env()
    record = pod.table("meetings").create({
        "title": data.meeting_title,
        "participants": data.participants,
        "transcript": data.transcript,
        "status": "pending",
    })
    return CreateMeetingResult(meeting_id=str(record["id"]))
