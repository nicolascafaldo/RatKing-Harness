# Modes — how work in sensitive spaces is routed

Three modes. A task that touches security/safety, firmware/devices, or
git/Cloud Run/CAD belongs to one of them, and the agent must **ask the user
which mode applies before acting** (see `extensions/plugins/mode-router/SKILL.md`,
summarised in `AGENTS.md`). Tasks outside those spaces are General work and
need no mode question.

## 1. Assurance — security & safety, read-only

For: security audits, safety reviews, vulnerability scanning, code/PR review,
firmware *analysis* (pull, read, hash, disassemble — never write), design
review, compliance checks.

Rules:
- Read-only. No file edits, no device writes, no deploys, no PR comments
  unless the user explicitly adds them.
- Evidence first: findings cite file/line, hash, tool output, or measurement.
- Unknown = labelled unknown. Never present inferred numbers (costs, savings,
  safety margins) as measured ones.
- Prefer deterministic tools (scanners, linters, hashers) over model judgement
  where they exist; say which was used.

## 2. Cleanroom — firmware, flashing, cleanroom reimplementation

For: pulling/dumping firmware, flashing or reprogramming devices (incl. car
ECUs), cleanroom reimplementation from observed behaviour/interface specs.

Rules:
- Explicit user confirmation of the exact target device, firmware image, and
  operation before anything writes to hardware. "Flash it" is not enough —
  confirm *what*, *which device*, *which image (hash)*.
- Backup before overwrite: capture and hash the current firmware/state first;
  verify the backup is readable before proceeding.
- Bench safety first: stable power, device secured, vehicle-specific hazards
  considered (a safety ECU is never flashed casually; when in doubt, stop and
  ask). No unattended flashing — a human watches the process.
- Read-back verification after every write; report hash-for-hash result.
- Cleanroom means: implement from behaviour, specs, and public interfaces —
  do not copy proprietary code/text verbatim. Name source material honestly
  in notes.

## 3. Utilities — git, cloud, CAD

For: git work (branches, commits, PRs), Cloud Run and other cloud operations,
CAD work in Onshape (and CAD-adjacent manufacturing workflows).

Rules:
- Routine, reversible operations may proceed directly (status, diff, branch,
  log, model read, Cloud Run describe/list).
- State-changing or hard-to-reverse operations (push, merge, PR create/close,
  deploy, delete, CAD publish/version transitions, sharing changes) need a
  one-line confirmation of exactly what will happen.
- Secrets never printed or committed; use env vars / secret managers.
- CAD: confirm document, workspace/branch, and whether the change is a new
  version or a versioned publish before modifying shared models.

## Routing summary

| The task involves… | Mode |
|---|---|
| Auditing, scanning, reviewing, verifying safety/security | Assurance |
| Firmware pulling, flashing, device programming, cleanroom rebuilds | Cleanroom |
| Git ops, Cloud Run/cloud ops, Onshape/CAD operations | Utilities |
| Ordinary coding, writing, reporting, maths, design | General (no question) |

If a task straddles modes (e.g. "review this firmware, then flash the fixed
build"), finish the Assurance part, then re-ask before entering Cleanroom.
