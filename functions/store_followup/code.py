#input_type_name: StoreFollowupInput
#output_type_name: StoreFollowupResult
#function_name: store_followup

from pydantic import BaseModel
from lemma_sdk import FunctionContext, Pod


class StoreFollowupInput(BaseModel):
    meeting_id: str
    draft_message: str


class StoreFollowupResult(BaseModel):
    followup_id: str


async def store_followup(ctx: FunctionContext, data: StoreFollowupInput) -> StoreFollowupResult:
    pod = Pod.from_env()
    record = pod.table("follow_ups").create({
        "meeting_id": data.meeting_id,
        "draft_message": data.draft_message,
        "channel_type": "slack",
    })
    return StoreFollowupResult(followup_id=str(record["id"]))
