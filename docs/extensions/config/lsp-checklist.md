# LSP coverage checklist

Source: the 12 `*-lsp` SAMPLE plugins (verified config-only: an
`lspServers` entry + README, no code). OpenCode has built-in LSP servers for
all of them, so there is nothing to build — enable built-ins and make sure
each server's prerequisite binary/dependency exists. Note: the upstream LSP
docs page fetched for this checklist is labelled V1; re-verify server names
against the V2 config schema (`https://opencode.ai/config.json`) when enabling.

| SAMPLE source | Built-in server | Extensions | Prerequisite on your machine |
|---|---|---|---|
| `clangd-lsp` | clangd | .c .h .cpp .cc .cxx .hpp .hxx .C .H | auto-installs for C/C++ projects |
| `csharp-lsp` | csharp | .cs .csx | .NET SDK |
| `gopls-lsp` | gopls | .go | `go` command |
| `jdtls-lsp` | jdtls | .java | Java SDK 21+ |
| `kotlin-lsp` | kotlin-ls | .kt .kts | auto-installs for Kotlin |
| `lua-lsp` | lua-ls | .lua | auto-installs for Lua |
| `php-lsp` | php intelephense | .php | auto-installs for PHP (premium features need a license key file) |
| `pyright-lsp` | pyright | .py .pyi | `pyright` dependency installed in project |
| `ruby-lsp` | ruby-lsp (rubocop) | .rb .rake .gemspec .ru | `ruby` + `gem` |
| `rust-analyzer-lsp` | rust | .rs | `rust-analyzer` command |
| `swift-lsp` | sourcekit-lsp | .swift .objc .objcpp | `swift` (Xcode on macOS) |
| `typescript-lsp` | typescript | .ts .tsx .js .jsx .mts .cts | `typescript` dependency in project |

## Enabling

LSP is disabled by default. `lsp.example.jsonc` next to this file shows the
two shapes:

- `"lsp": true` — all built-ins.
- `"lsp": {}` — built-ins with per-server overrides (custom `command`,
  `extensions`, `env`, `initialization`, or `"disabled": true`).

Trade-off (from the docs): language servers can drift out of sync, use
significant memory, and slow agent loops. For many projects, documenting the
typecheck/lint CLI in `AGENTS.md` beats enabling LSP. Enable per-project
where diagnostics-as-feedback actually helps.
