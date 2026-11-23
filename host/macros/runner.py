"""Macro execution with hard limits and live status messages."""
import asyncio
from host.actions.executor import ActionError

MAX_SECONDS = 60


class MacroRunner:
    def __init__(self, executor):
        self.executor = executor

    async def run(self, macro, owner: str, notify) -> None:
        total = len(macro.steps)
        base = {"type": "macro_status", "macro_id": macro.id, "total": total}
        await notify({**base, "state": "running", "step": 0})
        step_no = 0
        try:
            async with asyncio.timeout(MAX_SECONDS):
                for step_no, step in enumerate(macro.steps, 1):
                    if step.type == "delay":
                        await asyncio.sleep(step.ms / 1000)
                    elif step.type == "page":
                        await notify({"type": "navigate", "target": step.target})
                    else:
                        await self.executor.execute(step, owner, in_macro=True)
                    await notify({**base, "state": "running", "step": step_no})
            await notify({**base, "state": "done", "step": total})
        except asyncio.CancelledError:
            await notify({**base, "state": "cancelled", "step": step_no})
            raise
        except ActionError as e:
            await notify({**base, "state": "error", "step": step_no, "message": e.message})
        except TimeoutError:
            await notify({**base, "state": "error", "step": step_no,
                          "message": f"Macro stopped after {MAX_SECONDS}s limit"})
