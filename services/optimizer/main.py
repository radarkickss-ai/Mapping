"""HTTP-API voor de OR-Tools-solver. Start: uvicorn main:app --host 0.0.0.0 --port 8080"""
import os

from fastapi import Depends, FastAPI, Header, HTTPException

from solver import Problem, solve

app = FastAPI(title="SwiftRoute AI Optimizer", version="0.1.0")
TOKEN = os.environ.get("OPTIMIZER_SERVICE_TOKEN")


def auth(authorization: str | None = Header(default=None)) -> None:
    if TOKEN and authorization != f"Bearer {TOKEN}":
        raise HTTPException(status_code=401, detail="Niet geautoriseerd")


@app.get("/health")
def health() -> dict:
    return {"ok": True}


@app.post("/solve", dependencies=[Depends(auth)])
def solve_endpoint(problem: Problem) -> dict:
    try:
        return solve(problem)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    except RuntimeError as e:
        raise HTTPException(status_code=500, detail=str(e)) from e
