# Universal Device Engine — Phase 1.1 Hardening Report

Base: `cf387f9` (Phase 1). Scope: hardening only; no new device classes, no UI redesign, packages not edited.

## 1. Mechanical attachment & collision

**Bug fixed.** A device attached to a robot flange was drawn at the right place, but its collider stayed where the device was first built (static pose cached once). Colliders of attached objects are now *moving* bodies, re-posed every check from the live parent chain (`worldMatrix` never caches an attached chain). Multi-level chains work; a parent/attachment cycle is detected, logged and resolved to identity instead of recursing.

- `ObjectDetectorDevice` now has real colliders (one box per mesh part, pose = world · part · mesh pose · box centre).
- Mounted contacts (device ↔ the flange it is mounted on) are explicitly allowed; contacts with anything else are checked while the parent moves.
- Visual mesh, collider, TCP, detection frame and connection points all come from the same matrix.

Tests (`attachment.test.ts`, 11, private packages): device follows flange in Joint Jog / MoveJ / MoveL; collider centre equals visual centre; 2-level attachment; collision with a table while the parent moves; cycle guard.

## 2. CR3 kinematics & planner

- MoveL is **pre-planned**: IK at every ≤2 mm / ≤1° sample before any motion; continuity from the previous sample; equivalent angles unwrapped inside joint limits; run time only interpolates the plan (no IK while moving).
- Whole trajectory validated first. Refused (robot does not move, message says why and where): unreachable sample, singularity (σmin < 5e-3), branch jump (> 5° joint step even after ×2/×4 refinement), joint limit. Errors are in `lastError`, in the `startAction` result, and in the UI (`probot-motion-error`).
- **Home and joint limits unchanged.** CR3 Home (all zeros) is a wrist singularity (J4 ∥ J6, the guide's own definition), so MoveL from Home is refused with a clear message; MoveJ from Home works. Advanced singularity handling is out of scope.

Tests: `planner.test.ts` (9, synthetic, public), `cr3Planner.test.ts` (7, private): from Home, near-singular poses, no half-executed motion, continuity.

## 3. Specs vs official documents (packages NOT edited)

Sources actually read: **Dobot MG400 Hardware Guide V2.3 (2024-12-09)**; **Dobot CR3 Hardware User Guide V1.3 (2021-07-07, Chinese edition, controller CC162)**; **OMRON E3Z catalogue CSM_E3Z_DS_E_14_1** (RS Online copy). Pinned in `specConformance.test.ts` (9 tests).

| Item | Official | Package | Verdict |
|---|---|---|---|
| MG400 J1 | ±160° | ±179.909° | **differs** (19.9° wider) |
| MG400 J2 / J3 | −25…85° / −25…105° | −8.02…79.64° / 0…79.64° | **differs**; URDF joint↔controller-joint convention unverified |
| MG400 J4 | ±360° (older docs: ±180°) | ±179.909° | **differs** |
| MG400 flange | φ40 H7, 14 mm, P.C.D φ30 4×M3 | φ40 × 14 plate | agrees |
| MG400 flange-face height | Fig 5.1: 346 mm (posture not stated) | 352.25 mm at q=0 | 6.25 mm unexplained; horizontal reach agrees ≤1 mm |
| MG400 I/O | base 16 DI + 16 DO; tool DI_1 DI_2 DO_1 DO_2, PNP, 500 mA/ch | same 36 ports | agrees |
| CR3 limits | J1,2,4,5,6 ±360°; J3 ±155° | ±359.82°; ±154.92° | agrees (narrower, never wider) |
| CR3 tool I/O | DI 2, DO 2 | DI1 DI2 DO1 DO2 | agrees |
| CR3 controller I/O | CC162: DI1–16 plus I/O17–32 (DI17–32 **or** DO1–16, multiplexed); 2 AI, 2 AO | 16 DI + 16 DO | counts match; multiplexing / DI17–32 / analog not modelled |
| E3Z-LS61 range | BGS min 20–40 mm … max 20–200 mm, red LED 660 nm, response ≤ 1 ms | zone 200 mm from the front face, no case below 20 mm | **dead zone 0–20 mm not modelled** |
| E3Z-LS61 spot size, Light/Dark-ON wiring | not read (datasheet figures not extracted) | — | **unverified** |

### Changes required (for the contract and packages, to be applied together, after the owner confirms)
1. MG400: J1 → ±160°, J4 → ±360° (or the confirmed value), confirm J2/J3 mapping to the controller joints, then update limits in the package, `validation.json` expected IK/limit cases and any taught point outside the new range.
2. MG400: explain or correct the 6.25 mm flange-face height.
3. E3Z-LS61: add a minimum sensing distance (≈20 mm) to `behavior`, plus a validation case below it; confirm the spot size and the NPN output polarity against the datasheet page for the model.
4. CR3: if multiplexed I/O matters, extend the controller port schema (contract change); otherwise document the limitation.
5. Record source and version in each package manifest.

## 4. Runtime / integration

- Trace times are now **relative to Run** (t = 0 at the start of a Run, restarts on every new Run); signals already ON at Run start (e.g. the sensor) are recorded at t = 0.
- `runtime.test.ts`: 3 consecutive MG400↔CR3 cycles (all DOs back to OFF, both controllers `completed`, no collision, trace does not pile up); Pause freezes both robots and Resume completes the cycle; Stop mid-motion leaves the robot where it is and a re-run goes through the whole cycle.
- Run vs skipped is explicit: the file ends with a status test that reports either "private packages present — tests really ran" or "SKIPPED".

## 5. Deployment (checked, nothing changed)

`https://sim.bkfasi.online` serves 200 behind Cloudflare, Let's Encrypt certificate valid 2026-12-02 → 2027-03-02. `http://` also serves 200 (no redirect); GitHub Pages reports `https_enforced: false`. A 301/308 redirect belongs in Cloudflare ("Always Use HTTPS") or GitHub Pages ("Enforce HTTPS"). Both are hosting changes and **await approval**. Private CAD packages and evidence stay git-ignored and are not in the build.

## 6. Results

| Check | Result |
|---|---|
| `pnpm -r typecheck` | clean |
| Unit tests | 368 passed, 5 skipped (bench/endurance opt-in + the status marker); all private-package tests ran |
| Production build | OK |
| Browser E2E (Playwright, Edge) | 38 / 38 (the one failure found on the first run — sensor edge before Run — was fixed and re-verified) |

## 7. Remaining limits
- Specs in §3 marked "differs"/"unverified" are not corrected here by design.
- Multiplexed CC162 I/O and analog I/O not modelled.
- Advanced singularity passing is not implemented (refusal only).
- E2E for "Home MoveL message" and attachment-follow are covered at engine level only.

## 8. Compatibility with Phase 1
Package format, contract 1.0.0/1.1.0, project files and the public API are unchanged. `RobotSolver.ik` gained optional `nearSingular`; `jointLimits()` is optional.
