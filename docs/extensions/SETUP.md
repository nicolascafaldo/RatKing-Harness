# Setup — installing the built pieces into OpenCode

Replace `$WS` below with this workspace's absolute path
(`/home/anon/.opencode_mcps/cleanroom_claude_plugins` on the build machine).
Nothing below is enabled automatically; you choose what goes live.

## 1. Skills (24)

```sh
mkdir -p ~/.config/opencode/skills
cp -r .opencode/skills/*/ ~/.config/opencode/skills/
```

Project-local instead? Copy into `<project>/.opencode/skills/`.
Each `standalone-tools/<tool>/` folder also has a root `SKILL.md`, so a tool
folder can be copied into skills the same way (`cp -r standalone-tools/usage-report ~/.config/opencode/skills/usage-report`).

## 2. Mode system (recommended first)

Copy `AGENTS.md` to your global instructions location
(`~/.config/opencode/AGENTS.md`) or a project's root, keeping a copy of
`MODES.md` reachable from there. The `mode-router` skill (section 1 above)
does the asking; AGENTS.md makes the rule unconditional.

## 3. Local MCP servers (built here)

Merge entries like these into `opencode.jsonc` under `mcp.servers`
(or `opencode mcp add <name> --global -- <command…>`):

```jsonc
{
  "mcp": { "servers": {
    "usage-report":        { "type": "local", "command": ["node",   "$WS/standalone-tools/usage-report/mcp-server.mjs"] },
    "code-safety-scan":    { "type": "local", "command": ["python3","$WS/standalone-tools/code-safety-scan/mcp_server.py"] },
    "guardrails":          { "type": "local", "command": ["python3","$WS/standalone-tools/guardrails/mcp_server.py"] },
    "manufacturing":       { "type": "local", "command": ["python3","$WS/standalone-tools/manufacturing-computes/mcp_server.py"] },
    "legacy-modernization":{ "type": "local", "command": ["python3","$WS/standalone-tools/legacy-modernization/mcp_server.py"] },
    "security-audit":      { "type": "local", "command": ["python3","$WS/standalone-tools/security-audit/mcp_server.py"] },
    "skill-development":   { "type": "local", "command": ["python3","$WS/standalone-tools/skill-development/mcp_server.py"] },
    "plugin-validators":   { "type": "local", "command": ["python3","$WS/standalone-tools/plugin-validators/mcp_server.py"] },
    "device-onboarding":   { "type": "local", "command": ["python3","$WS/standalone-tools/device-onboarding/mcp_server.py"] },
    "private-mcp-tunnel":  { "type": "local", "command": ["python3","$WS/standalone-tools/private-mcp-tunnel/mcp_server.py"] }
  } }
}
```

Only enable the servers you’ll actually use — every connected MCP costs
context. Check with `opencode mcp list`.

## 4. Vendor MCPs

`mcp-servers/<name>/server.json` holds a merge-ready snippet per server
(github = PAT env var, gitlab = OAuth via `/mcps`, firebase = local npx,
onshape = Labs subscription first). Merge the `mcp.servers.<name>` object.

## 5. Plugins

Copy a `plugin/` folder into `.opencode/plugins/<name>/` (project) or add
its path under `plugins` in config:

- `guardrails` — load-tested. Rules: put `*.md` rules in `.opencode/guardrails/`
  (samples in the tool's `examples/`), or set `options.rulesDir` / `options.enginePath`.
- `code-safety-scan` — load-tested. Post-edit warnings; set `options.scanPath` if relocated.
- `output-explainer`, `output-learning` — context-hook style injectors (syntax-checked; explainer load-tested without errors).

## 6. LSP

See `config/lsp-checklist.md`: `"lsp": true` covers all 12 SAMPLE languages
where prerequisites (SDKs/binaries) exist.
