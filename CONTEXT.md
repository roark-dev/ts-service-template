# Task Service Template

The example "tasks" vertical slice this template ships with, plus the
edge-facing terms the architecture uses. Forks replace the task terms with
their real domain; the edge terms carry over unchanged.

## Language

### Task slice (example domain — replace in forks)

**Task**:
The example domain entity: a unit of work with a title and a status that moves
through the transition graph.
_Avoid_: job, item, todo

**Transition graph**:
The closed set of legal status moves — pending → in_progress or canceled,
in_progress → done or canceled; done and canceled are terminal and allow no
exits.
_Avoid_: state machine, workflow

**Stale task**:
A pending task created longer ago than the staleness window, making it
eligible for auto-cancellation by the worker.
_Avoid_: expired task, abandoned task

### HTTP edge

**Wire contract**:
Everything a client can observe at the HTTP edge, declared as schemas:
request shapes, query parameters, response shapes, and the error taxonomy.
The domain model is never the wire format — a shape crosses the edge only by
being declared here.
_Avoid_: API shape, DTO layer, response types

**Error registry**:
The single, exhaustive mapping from typed errors to wire error responses. An
error class absent from the registry is a bug, not a fallback case.
_Avoid_: error handler chain, error mapping
