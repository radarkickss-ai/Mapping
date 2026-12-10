import itertools
import math
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient  # noqa: E402

from main import app  # noqa: E402
from solver import Problem, arc_cost, solve  # noqa: E402


def make_problem(n: int, seed: int = 1, **kw) -> Problem:
    rnd = random.Random(seed)
    pts = [(rnd.random() * 10000, rnd.random() * 10000) for _ in range(n + 1)]
    dist = [[0 if i == j else math.dist(a, b) * (1 if i < j else 1.25) for j, b in enumerate(pts)] for i, a in enumerate(pts)]
    return Problem(
        durations=[[d / 8 for d in row] for row in dist],
        distances=dist,
        n=n,
        serviceSec=[60] * (n + 1),
        windows=[None] * (n + 1),
        mode=kw.pop("mode", "fastest"),
        timeLimitMs=kw.pop("timeLimitMs", 500),
        **kw,
    )


def path_cost(p: Problem, order: list[int]) -> float:
    prev, total = 0, 0.0
    for node in order:
        total += arc_cost(p, prev, node)
        prev = node
    return total


def test_optimum_small():
    p = make_problem(7, seed=3)
    best = min(path_cost(p, list(o)) for o in itertools.permutations(range(1, 8)))
    r = solve(p)
    assert sorted(r["order"]) == list(range(1, 8))
    assert path_cost(p, r["order"]) <= best * 1.001


def test_hundred_stops_visits_all():
    p = make_problem(100, seed=5, timeLimitMs=2000)
    r = solve(p)
    assert sorted(r["order"]) == list(range(1, 101))


def test_fixed_prefix():
    p = make_problem(20, seed=9, fixedPrefix=[17, 3, 8])
    assert solve(p)["order"][:3] == [17, 3, 8]


def test_time_windows():
    p = make_problem(12, seed=5)
    p.windows[12] = [0, 900]
    p.windows[1] = [3600, 7200]
    order = solve(p)["order"]
    assert order.index(12) < order.index(1)


def test_http_and_validation():
    client = TestClient(app)
    p = make_problem(5)
    res = client.post("/solve", json=p.model_dump())
    assert res.status_code == 200 and sorted(res.json()["order"]) == [1, 2, 3, 4, 5]
    bad = p.model_dump()
    bad["n"] = 9
    assert client.post("/solve", json=bad).status_code == 422
    assert client.get("/health").json() == {"ok": True}


def test_breaks_with_time_windows():
    p = make_problem(15, seed=7, timeLimitMs=1000)
    p.windows[3] = [0, 7200]
    r = solve(Problem(**{**p.model_dump(), "breaks": [{"afterSec": 1800, "durationSec": 1800}]}))
    assert sorted(r["order"]) == list(range(1, 16))
    assert r["status"] == "ok"


def test_breaks_without_windows():
    p = make_problem(10, seed=2)
    r = solve(Problem(**{**p.model_dump(), "breaks": [{"afterSec": 600, "durationSec": 900}]}))
    assert sorted(r["order"]) == list(range(1, 11))
