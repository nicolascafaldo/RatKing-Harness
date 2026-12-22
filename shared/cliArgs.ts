/**
 * Shell-free, quote-aware CLI argument tokenizer and formatter.
 * Supports single quotes, double quotes, backslash escapes, and multiline flag blocks
 * without ever invoking a shell.
 */
export function tokenizeCliArgs(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;
  let escaping = false;
  let hasToken = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (escaping) {
      current += ch;
      escaping = false;
      hasToken = true;
      continue;
    }

    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else if (ch === '\\' && i + 1 < input.length && ['"', '\\', '$', '`'].includes(input[i + 1])) {
        escaping = true;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }

    // Outside quotes
    if (ch === '\\' && i + 1 < input.length) {
      // Allow line continuation backslash-newline
      if (input[i + 1] === '\n') {
        i += 1;
        continue;
      }
      if (input[i + 1] === '\r' && input[i + 2] === '\n') {
        i += 2;
        continue;
      }
      escaping = true;
      hasToken = true;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }

    current += ch;
    hasToken = true;
  }

  if (hasToken) {
    tokens.push(current);
  }

  return tokens;
}

export function formatCliToken(token: string): string {
  if (token === '') return '""';
  if (/^[a-zA-Z0-9_./:=+,-]+$/.test(token)) {
    return token;
  }
  // Prefer single quotes when token contains double quotes (e.g. JSON in --chat-template-kwargs)
  if (token.includes('"') && !token.includes("'")) {
    return `'${token}'`;
  }
  return `"${token.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function formatCliArgv(argv: string[]): string {
  return argv.map(formatCliToken).join(' ');
}

/**
 * Checks whether an extraArgs token list explicitly provides any of the given flag names
 * (matching both `--flag val` and `--flag=val`).
 */
export function hasExplicitFlag(extraArgs: string[], flagNames: string[]): boolean {
  for (const raw of extraArgs) {
    const token = raw.trim();
    for (const name of flagNames) {
      if (token === name || token.startsWith(`${name}=`)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Strips only --host and --port from extraArgs so the proxy retains control over its
 * internal loopback binding, while passing through every single other llama.cpp flag untouched.
 */
export function filterProxyManagedFlags(extraArgs: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < extraArgs.length; i++) {
    const tok = extraArgs[i].trim();
    if (!tok) continue;
    if (tok === '--host' || tok === '--port') {
      i += 1; // skip value
      continue;
    }
    if (tok.startsWith('--host=') || tok.startsWith('--port=')) {
      continue;
    }
    out.push(tok);
  }
  return out;
}
