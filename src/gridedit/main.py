"""uvicorn entry point (console script: gridedit)."""
from __future__ import annotations

import uvicorn


def main() -> None:
    uvicorn.run("gridedit.api:app", host="127.0.0.1", port=8010, log_level="info")


if __name__ == "__main__":
    main()
