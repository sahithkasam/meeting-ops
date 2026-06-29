#input_type_name: StoreItemsInput
#output_type_name: StoreItemsResult
#function_name: store_items

import json
import re
from pydantic import BaseModel
from lemma_sdk import FunctionContext, Pod


class StoreItemsInput(BaseModel):
    meeting_id: str
    items_json: str


class StoreItemsResult(BaseModel):
    count: int


def _parse_items(raw: str) -> list[dict]:
    # Strip markdown code fences if present
    text = raw.strip()
    text = re.sub(r"^```(?:json)?\s*", "", text)
    text = re.sub(r"\s*```$", "", text)
    text = text.strip()
    # Find JSON array anywhere in the text
    match = re.search(r"\[.*\]", text, re.DOTALL)
    if match:
        text = match.group(0)
    return json.loads(text)


async def store_items(ctx: FunctionContext, data: StoreItemsInput) -> StoreItemsResult:
    pod = Pod.from_env()
    items = _parse_items(data.items_json)
    count = 0
    for item in items:
        pod.table("action_items").create({
            "meeting_id": data.meeting_id,
            "task": str(item.get("task", "")),
            "owner": str(item.get("owner", "Unassigned")),
            "deadline": str(item.get("deadline", "Not specified")),
            "priority": str(item.get("priority", "medium")),
            "status": "open",
        })
        count += 1
    # Mark meeting as processed
    pod.table("meetings").update(data.meeting_id, {"status": "processed"})
    return StoreItemsResult(count=count)
