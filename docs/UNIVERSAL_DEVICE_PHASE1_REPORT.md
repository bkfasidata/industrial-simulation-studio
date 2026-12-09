# Universal Device Engine — Phase 1 report

Scope: internal acceptance of the Universal Device Engine with the supplied contract (ISS Package 1.0.0 / 1.1.0), the DOBOT MG400 and CR3 packages and the OMRON E3Z-LS61 sensor package.
Nothing here controls a real robot, and nothing here is an industrial-accuracy claim.

## 1. Architecture, before and after

| Area | Before | After |
|---|---|---|
| Devices | Built-in device kinds (hard-coded MG400 solver, cylinder, conveyor, …) | Built-in kinds are unchanged; in addition any **device package** is imported, validated and instantiated generically |
| Kinematics | One MG400 solver | `KinematicTree` / `PackageSolver` (`@iss/kinematics-engine`, `universal.ts`): `coupled-tree-v1` (position-yaw, mimic joints, chained) and `serial-chain-v1` (pose6). The legacy MG400 solver is kept as an independent cross-check |
| Controllers | One interpreter | One **Virtual Controller per robot instance**, each with its own Blockly workspace, interpreter, ports and state, all on one shared clock |
| I/O | Global signals | Signals addressed by controller and port id (`<controllerId>.<portId>`), propagated one tick later |
| Sensors | Simple sensor object | `ObjectDetectorDevice` (`object-detector-v1`) with setup dialog and Test Sensor |
| Space | Grid scene | CAD-like light, floor, shadow, grid toggle, drag from library, exact input, Smart Snap, mechanical attachment by frame |

New / changed packages: `@iss/device-package` (importer/validator), `@iss/kinematics-engine`, `@iss/simulation-engine` (`packageDevices.ts`, `demo.ts`, `workcell.ts`), `@iss/motion-engine` (motion error reporting), `apps/web` (library, views, controller panel, robot panel, sensor setup, attach panel).

## 2. Universal Device Importer

The importer never executes code from a package. It checks, in order: ZIP structure and safe paths (no absolute paths, no `..`, no duplicate names), schema version (1.0.0 / 1.1.0; a 1.1.0 feature inside a package that declares 1.0.0 is refused), JSON schemas, SHA-256 of every file against the manifest, every file reference (GLB, controller, validation), declared capabilities, and the units/axes convention (mm/deg, Z-up, quaternion XYZW). Import is atomic: a refused package leaves the library untouched. Capabilities that are not implemented (`scara`, `tool`, `actuator`, `transport`) are refused with a reason instead of being half-supported.

| Package | Contract | Result |
|---|---|---|
| `DOBOT_MG400.issrobot` | 1.1.0 (one mesh-less link) | accepted; 36 controller ports read from the package, integrated controller |
| `DOBOT_CR3.issrobot` | 1.0.0 | accepted; external controller box (`models/controller.glb`, 220 mm wide) |
| `OMRON_E3Z_LS61_2M.isssensor` | sensor | accepted |
| 8 contract fixtures | 1.0.0 | regression suite passes |
| Negative packages (tampered hash, bad path, downgraded version, unsupported capability, …) | | all refused with a reason; browser E2E checks that nothing is stored |

A provenance warning is shown for the three private packages (fixture flag is false and redistribution rights are not verified).

## 3. Universal kinematics

* MG400: `coupled-tree-v1`, 4 active, 5 mimic and 1 fixed joint; multi-level mimic is resolved (`j3_1 = j3_2 = −j2_2 = −j2`, `j4_1 = −j4_2 = −j3`); dependent joints are limit-checked; FK agrees with the legacy MG400 solver.
* CR3: `serial-chain-v1`, 6 joints, pose6; FK→IK→FK on 25 poses; wrist singularity is flagged; orientation interpolation is shortest-path (slerp).
* **22 reference FK/IK cases** (11 per robot = 6 FK + 5 IK, from each package's `validation.json`), run by the application engine, not by the Python validator: all pass; FK < 0.1 mm, IK lands < 0.01 mm / 0.01°. A further fixture (6R external) passes its 12 cases, including 1 unreachable.
* Jog: joint jog, Cartesian jog (Base / World / User / Tool frame), step and speed; MoveJ; MoveL as a true straight TCP line with IK continuity (a branch jump of more than 30° is refused); Home; teaching points; Tool and User frame; trajectory preview (stops at the first unreachable sample).
* Measured in the browser: MoveL deviation from the straight line is 0.0000 mm (MG400) and 0.0000–0.0001 mm (CR3) over 400+ samples; the end point is within 0.5 mm of the target.
* Unreachable target: the robot does not move and the message says why, for example *"Điểm nằm ngoài vùng làm việc (sai số tốt nhất 4550.12 mm / 1.28°)"* or *"Nghiệm IK nằm ngoài giới hạn khớp"*. Joint limits and MG400 link lengths were not widened or changed.

## 4. Controllers, Blockly, I/O

* Each robot instance has a controller with its own ports, program (Blockly workspace) and state. Adding a second MG400 gives it a new controller, new ports and an empty workspace; the first is untouched (E2E).
* Blockly options (robot, signal, point) are restricted to the active controller.
* Run / Pause / Resume / Stop work per controller or for all. A `Wait DI` that never comes blocks only its own controller. Stop rule: the robot stays where it is and outputs keep their value.
* Virtual I/O: sensor → MG400 `DI1`; MG400 `DO1` → CR3 `DI1`; CR3 `DO1` → MG400 `DI2`.

## 5. OMRON E3Z-LS61 sensor

`object-detector-v1` with a setup dialog: controller, DI port, range (refused above the supported 200 mm with a clear message), Light-ON / Dark-ON, detection zone; Test Sensor can force "no object" or follow the scene. The 5 `behaviorCases` of the package's `validation.json` pass on the real runtime. The detection zone follows the sensor when it is moved or attached to a robot flange.

## 6. Mandatory demo

MG400 + CR3 + sensor + workpiece + table. Opening it from the library builds the scene and both controllers. Result of the last run in the browser: both controllers `completed`, 56 trace rows, 0 collisions during the run. Key trace (simulation time):

```
10.59  sensor output ON → MG400 DI1 ON
12.37  both controllers start; MG400 and CR3 go home concurrently
13.28  MG400 MoveJ done → MoveL 13.28 → 13.66
13.66  MG400 DO1 ON → CR3 DI1 ON      (CR3 was waiting, MG400 waits for DI2)
15.65  CR3 MoveJ done → MoveL 15.65 → 16.03
16.04  CR3 DO1 ON → MG400 DI2 ON → both controllers completed
```

Save → reload → run again gives the same result. Screenshots, the full trace and the tampered package used in the negative test are kept in `docs/evidence-private/` (git-ignored, see limit 7).

## 7. Tests and results

| Check | Result |
|---|---|
| `pnpm -r typecheck` | clean |
| `vitest run` (all packages) | 25 files passed, 3 skipped; 328 tests passed, 4 skipped (skips are the suites that need the private packages or fixtures, they skip themselves on a machine without them) |
| Engine acceptance on real packages (16 tests: demo, concurrency, Wait DI isolation, two MG400, Pause/Stop, sensor cases, attachment) | pass |
| Playwright on the production build, all 5 older specs + the new one | **38 of 38 passed** (9.5 min), final run after the last edit |
| `pnpm build` (`tsc` + `vite build`) | succeeds |

The new browser spec `universal.spec.ts` has 6 tests: import and refusal, demo with save/reload, robots (jog, MoveJ/MoveL, unreachable), sensor, controllers, attachment and snap. All 6 pass.

Issues found and fixed during the final pass (all real):

1. **CR3 MoveL did nothing and said nothing.** Home has joint 5 = 0, a wrist singularity; the IK lost the branch a few steps into the line and the motion stopped with an error that was only stored in the command record. Fix: `MotionController.lastError` is now set whenever a motion stops on an error and the robot panel shows it. The browser test now starts Cartesian tests from a regular posture (the demo's own P1) and asserts that no motion error appears.
2. Test helper waited forever on a message element that does not exist when a command succeeds. Fixed in the test.
3. Two older specs failed after the viewport change: the **2048 px shadow map** made headless software rendering too slow for H3 (exactly 10 frames per second, threshold > 10) → shadow map reduced to 1024; **P3-4** reloaded 1.5 s after an import while autosave ticks every 3 s → the test now waits until the project is saved (`dirty === false`). Both pass.

The 38/38 result above is the full run made after these fixes. Before them the same run had 2 failures (H3, P3-4), described in item 3.

## 8. Honest limits

* **The controller I/O mapping of the supplied packages is not verified against the vendor documentation.** Ports are taken as declared in the packages.
* MG400: the declared flange offset is z = −85 mm while the manual suggests about 80 mm (uncalibrated); J1 is ±179.9° in the package against ±160° in the manual. Both are used as supplied.
* CR3 controller box is illustrative geometry; the E3Z-LS61 model is simplified (cone/range detection, no optics, no response time, no ambient light).
* No claim of industrial accuracy; MoveL accuracy is the numerical accuracy of this IK against this model, not of a real robot.
* The wrist singularity of the CR3 at its home pose is not handled by the planner; a line through or near it is refused with an error.
* Mechanical attachment: the object follows its parent frame live, but the static collider of an attached object does not follow (documented limit).
* Capabilities `scara`, `tool`, `actuator`, `transport` are refused, not simulated. No cylinder/conveyor/gripper libraries were added (out of scope).
* Trace time is not zeroed at Run (the first row is at the simulation time of the run, e.g. 10.59 s).
* No real-robot connection of any kind exists in this code.

## 9. Distribution

The DOBOT kit and the OMRON package are **evaluation-only**: their CAD redistribution rights are unverified. They are git-ignored (`contracts/DOBOT_Robot_Kit/`, `contracts/OMRON_E3Z_LS61_2M.isssensor`), so are the evidence screenshots (`docs/evidence-private/`), and the public site at https://sim.bkfasi.online has not been redeployed with them. The tests that need them skip themselves when the files are absent, so public CI stays green.
