# Missions, Cargo, Contracts & Challenges (Shipped)

This placeholder directory is superseded by the shipped headless and UI modules:

- **Headless simulation (`@shipsim/sim-core`)**:
  - `packages/sim-core/src/sim/cargo/` — 5 bulk commodities (`Commodities.ts`) and continuous 60 Hz transfer system (`CargoTransferSystem.ts`).
  - `packages/sim-core/src/sim/contracts/` — contract types, seeded intra-/multi-lake generator, and settlement manager (`ContractTypes.ts`, `ContractGenerator.ts`, `ContractManager.ts`).
  - `packages/sim-core/src/sim/challenges/` — deterministic scenario evaluator, 1,000-pt scoring, and Base64URL `ShareCodec.ts`.
  - `packages/sim-core/src/sim/locks/` — Soo Locks, Chicago Harbor Lock, and Welland Canal 8-lock / 11-chamber staircase.
- **Client UI (`@shipsim/client`)**:
  - `packages/client/src/ui/ContractsModal.ts`, `packages/client/src/ui/ChallengeHud.ts`, `packages/client/src/ui/ReportCardModal.ts`, `packages/client/src/ui/LockHud.ts`, and `packages/client/src/ui/DockingHud.ts`.

See [`docs/ROADMAP.md`](../../../../docs/ROADMAP.md) for full details.
