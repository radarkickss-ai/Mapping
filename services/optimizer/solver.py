"""
SwiftRoute AI — OR-Tools optimalisatieservice.

Lost het enkel-voertuig routeprobleem op met Google OR-Tools (Vehicle Routing Problem):
  * kostenmatrix per modus (snelste / kortste / slimste) — identiek aan packages/core/src/optimizer/solver.ts
  * tijdvensters als zachte bovengrens (vertraging wordt zwaar bestraft) en harde ondergrens (wachten mag)
  * servicetijd per stop
  * vaste prefix (route-locking): huidige bestemming + handmatig vastgezette stops
  * open route (geen eindpunt) of vast eindpunt
  * pauzes (break-intervallen in de tijdsdimensie)
"""
from __future__ import annotations

from typing import Literal, Optional

from ortools.constraint_solver import pywrapcp, routing_enums_pb2
from pydantic import BaseModel, Field, field_validator

LATE_PENALTY = 50  # per seconde te laat
SMART_DISTANCE_WEIGHT = 0.03
SCALE = 10  # kosten ×10 naar integers zonder precisieverlies


class Break(BaseModel):
    afterSec: float
    durationSec: float


class Problem(BaseModel):
    durations: list[list[float]]
    distances: list[list[float]]
    n: int = Field(ge=0, le=500)
    hasEnd: bool = False
    serviceSec: list[float]
    windows: list[Optional[list[float]]]
    breaks: list[Break] = []
    mode: Literal["fastest", "shortest", "smart"] = "smart"
    fixedPrefix: list[int] = []
    timeLimitMs: int = Field(default=3000, ge=100, le=30000)

    @field_validator("durations", "distances")
    @classmethod
    def square(cls, m: list[list[float]]) -> list[list[float]]:
        if any(len(r) != len(m) for r in m):
            raise ValueError("matrix moet vierkant zijn")
        return m

    def size(self) -> int:
        return self.n + 1 + (1 if self.hasEnd else 0)


def arc_cost(p: Problem, i: int, j: int) -> float:
    dur, dist = p.durations[i][j], p.distances[i][j]
    if p.mode == "fastest":
        return dur + dist * 1e-4
    if p.mode == "shortest":
        return dist + dur * 1e-3
    return dur + dist * SMART_DISTANCE_WEIGHT


def solve(p: Problem) -> dict:
    size = p.size()
    if len(p.durations) != size or len(p.distances) != size:
        raise ValueError(f"matrixgrootte {len(p.durations)} past niet bij n={p.n}, hasEnd={p.hasEnd}")
    if p.n == 0:
        return {"order": [], "objective": 0, "status": "trivial"}

    # Knoop-indexering in OR-Tools: 0..size-1 zijn de echte knopen; bij een open route voegen we een
    # virtuele eindknoop toe met kosten 0 vanaf elke stop.
    virtual_end = not p.hasEnd
    total = size + (1 if virtual_end else 0)
    end_node = p.n + 1 if p.hasEnd else size
    manager = pywrapcp.RoutingIndexManager(total, 1, [0], [end_node])
    routing = pywrapcp.RoutingModel(manager)

    def real(i: int) -> Optional[int]:
        return None if (virtual_end and i == size) else i

    def cost_cb(fi: int, ti: int) -> int:
        a, b = real(manager.IndexToNode(fi)), real(manager.IndexToNode(ti))
        if a is None or b is None:
            return 0
        return int(round(arc_cost(p, a, b) * SCALE))

    cost_idx = routing.RegisterTransitCallback(cost_cb)
    routing.SetArcCostEvaluatorOfAllVehicles(cost_idx)

    has_windows = any(w is not None for w in p.windows)
    breaks = [b for b in p.breaks if b.durationSec > 0]
    if has_windows or breaks:
        def time_cb(fi: int, ti: int) -> int:
            a, b = real(manager.IndexToNode(fi)), real(manager.IndexToNode(ti))
            if a is None or b is None:
                return 0
            return int(round(p.durations[a][b] + (p.serviceSec[a] if a < len(p.serviceSec) else 0)))

        t_idx = routing.RegisterTransitCallback(time_cb)
        horizon = 24 * 3600 * 2
        routing.AddDimension(t_idx, 4 * 3600, horizon, True, "Time")  # wachten max 4 uur per stop
        time = routing.GetDimensionOrDie("Time")
        for node in range(1, p.n + 1):
            w = p.windows[node] if node < len(p.windows) else None
            if not w:
                continue
            idx = manager.NodeToIndex(node)
            lo = max(0, int(w[0]))
            time.CumulVar(idx).SetMin(lo)
            time.SetCumulVarSoftUpperBound(idx, max(lo, int(w[1])), LATE_PENALTY * SCALE)
        if p.mode != "shortest" and has_windows:
            time.SetSpanCostCoefficientForAllVehicles(SCALE)  # wachten telt mee
        if breaks:
            # Pauze na `afterSec` werktijd; tijdens servicetijd aan de deur kan geen pauze vallen.
            solver = routing.solver()
            intervals = [
                solver.FixedDurationIntervalVar(max(0, int(b.afterSec)), horizon, int(b.durationSec), False, f"pauze_{i}")
                for i, b in enumerate(breaks)
            ]
            visit_transit = [0] * routing.Size()
            for idx in range(routing.Size()):
                node = real(manager.IndexToNode(idx))
                if node is not None and node < len(p.serviceSec):
                    visit_transit[idx] = int(p.serviceSec[node])
            time.SetBreakIntervalsOfVehicle(intervals, 0, visit_transit)

    # Route-locking: de vaste prefix ligt in volgorde vast.
    prefix = [x for x in p.fixedPrefix if 1 <= x <= p.n]
    chain = [0] + prefix
    for a, b in zip(chain, chain[1:]):
        routing.NextVar(manager.NodeToIndex(a)).SetValues([manager.NodeToIndex(b)])

    params = pywrapcp.DefaultRoutingSearchParameters()
    params.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    params.local_search_metaheuristic = routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    params.time_limit.FromMilliseconds(p.timeLimitMs)

    sol = routing.SolveWithParameters(params)
    if sol is None:
        raise RuntimeError("OR-Tools vond geen oplossing")
    order: list[int] = []
    idx = routing.Start(0)
    while not routing.IsEnd(idx):
        node = manager.IndexToNode(idx)
        if 1 <= node <= p.n:
            order.append(node)
        idx = sol.Value(routing.NextVar(idx))
    return {"order": order, "objective": sol.ObjectiveValue() / SCALE, "status": "ok"}
