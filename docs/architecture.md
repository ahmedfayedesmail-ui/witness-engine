# Architecture

```text
Repository ─┐
            ├─> Discovery ─> Behavior Graph ─> Exploration Planner
Staging URL ┘                                  │
                                               ▼
                                        Real Browser Runtime
                                               │
                      ┌────────────────────────┼────────────────────┐
                      ▼                        ▼                    ▼
                    DOM                    Network               Runtime
                      │                        │                    │
                      └──────────────┬─────────┴────────────────────┘
                                     ▼
                              Evidence Timeline
                                     │
                      ┌──────────────┴──────────────┐
                      ▼                             ▼
              Contradiction Engine           Finding Engine
                      │                             │
                      └──────────────┬──────────────┘
                                     ▼
                              Reproduction Pack
                                     │
                                     ▼
                              Human Review / CI
```

The core must remain deterministic around evidence capture. AI is an optional planning/interpretation layer, not the source of truth.
