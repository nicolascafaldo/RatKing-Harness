import fs from 'node:fs';
import path from 'node:path';
import type {
  GgufFindingSeverity,
  GgufInspectionRegion,
  GgufSecurityFinding,
  GgufSecurityReport,
  GgufSecurityVerdict,
} from '../shared/types.ts';

// GGUF Magic & Spec Constants
const GGUF_MAGIC = Buffer.from([0x47, 0x47, 0x55, 0x46]); // "GGUF"
const DEFAULT_ALIGNMENT = 32;

// Strict safety bounds to prevent malicious GGUF headers from causing DoS / OOM
const HEAD_READ_WINDOW = 4 * 1024 * 1024; // 4 MiB head window for header + KV + tensor table
const TAIL_READ_WINDOW = 256 * 1024; // 256 KiB tail window
const TRAILING_SLICE_MAX = 512 * 1024; // up to 512 KiB inspected from expected tensor EOF
const SLACK_GAP_READ_MAX = 64 * 1024; // up to 64 KiB inspected per suspicious inter-tensor gap
const MAX_KV_COUNT = 65_536;
const MAX_TENSOR_COUNT = 65_536;
const MAX_STRING_BYTES = 2 * 1024 * 1024;
const MAX_ARRAY_ELEMENTS_WALK = 250_000;
const SUSPICIOUS_METADATA_BYTES = 256 * 1024;

// GGUF Metadata Value Types (per ggml/llama.cpp specification)
const GGUF_TYPE_UINT8 = 0;
const GGUF_TYPE_INT8 = 1;
const GGUF_TYPE_UINT16 = 2;
const GGUF_TYPE_INT16 = 3;
const GGUF_TYPE_UINT32 = 4;
const GGUF_TYPE_INT32 = 5;
const GGUF_TYPE_FLOAT32 = 6;
const GGUF_TYPE_BOOL = 7;
const GGUF_TYPE_STRING = 8;
const GGUF_TYPE_ARRAY = 9;
const GGUF_TYPE_UINT64 = 10;
const GGUF_TYPE_INT64 = 11;
const GGUF_TYPE_FLOAT64 = 12;

const SCALAR_SIZES: Record<number, number> = {
  [GGUF_TYPE_UINT8]: 1,
  [GGUF_TYPE_INT8]: 1,
  [GGUF_TYPE_UINT16]: 2,
  [GGUF_TYPE_INT16]: 2,
  [GGUF_TYPE_UINT32]: 4,
  [GGUF_TYPE_INT32]: 4,
  [GGUF_TYPE_FLOAT32]: 4,
  [GGUF_TYPE_BOOL]: 1,
  [GGUF_TYPE_UINT64]: 8,
  [GGUF_TYPE_INT64]: 8,
  [GGUF_TYPE_FLOAT64]: 8,
};

// GGML Tensor Quantization Block Table (blockSize elements -> typeSize bytes)
const GGML_TYPE_INFO: Record<number, { name: string; blockSize: number; typeSize: number }> = {
  0: { name: 'F32', blockSize: 1, typeSize: 4 },
  1: { name: 'F16', blockSize: 1, typeSize: 2 },
  2: { name: 'Q4_0', blockSize: 32, typeSize: 18 },
  3: { name: 'Q4_1', blockSize: 32, typeSize: 20 },
  6: { name: 'Q5_0', blockSize: 32, typeSize: 22 },
  7: { name: 'Q5_1', blockSize: 32, typeSize: 24 },
  8: { name: 'Q8_0', blockSize: 32, typeSize: 34 },
  9: { name: 'Q8_1', blockSize: 32, typeSize: 36 },
  10: { name: 'Q2_K', blockSize: 256, typeSize: 84 },
  11: { name: 'Q3_K', blockSize: 256, typeSize: 110 },
  12: { name: 'Q4_K', blockSize: 256, typeSize: 144 },
  13: { name: 'Q5_K', blockSize: 256, typeSize: 176 },
  14: { name: 'Q6_K', blockSize: 256, typeSize: 210 },
  15: { name: 'Q8_K', blockSize: 256, typeSize: 292 },
  16: { name: 'IQ2_XXS', blockSize: 256, typeSize: 66 },
  17: { name: 'IQ2_XS', blockSize: 256, typeSize: 74 },
  18: { name: 'IQ3_XXS', blockSize: 256, typeSize: 98 },
  19: { name: 'IQ1_S', blockSize: 256, typeSize: 50 },
  20: { name: 'IQ4_NL', blockSize: 32, typeSize: 18 },
  21: { name: 'IQ3_S', blockSize: 256, typeSize: 110 },
  22: { name: 'IQ2_S', blockSize: 256, typeSize: 82 },
  23: { name: 'IQ4_XS', blockSize: 256, typeSize: 136 },
  24: { name: 'I8', blockSize: 1, typeSize: 1 },
  25: { name: 'I16', blockSize: 1, typeSize: 2 },
  26: { name: 'I32', blockSize: 1, typeSize: 4 },
  27: { name: 'I64', blockSize: 1, typeSize: 8 },
  28: { name: 'F64', blockSize: 1, typeSize: 8 },
  29: { name: 'IQ1_M', blockSize: 256, typeSize: 56 },
  30: { name: 'BF16', blockSize: 1, typeSize: 2 },
  34: { name: 'TQ1_0', blockSize: 256, typeSize: 54 },
  35: { name: 'TQ2_0', blockSize: 256, typeSize: 66 },
  39: { name: 'MXFP4', blockSize: 32, typeSize: 17 },
};

// High-confidence Jinja2 / Python SSTI & RCE gadgets inside chat_template or metadata
const JINJA_SSTI_PATTERNS: { name: string; regex: RegExp; severity: GgufFindingSeverity }[] = [
  {
    name: 'Python dunder traversal (__class__ / __mro__ / __subclasses__)',
    regex: /__(?:class|mro|subclasses|bases|globals|builtins|import|init|dict|code)__/i,
    severity: 'critical',
  },
  {
    name: 'Jinja2 RCE helper gadget (cycler/joiner/lipsum/namespace)',
    regex: /\b(?:cycler|joiner|lipsum|namespace)\s*\.\s*__(?:init|globals)__/i,
    severity: 'critical',
  },
  {
    name: 'OS command execution gadget (os.system / os.popen / subprocess)',
    regex: /\b(?:os\s*\.\s*(?:system|popen|exec\w*)|subprocess\s*\.\s*(?:Popen|run|call|check_output)|importlib)\b/i,
    severity: 'critical',
  },
  {
    name: 'Dynamic code execution call (eval / exec / __import__)',
    regex: /\b(?:__import__|eval|exec|compile)\s*\(/i,
    severity: 'critical',
  },
  {
    name: 'Shell invocation inside template/metadata',
    regex: /(?:\/bin\/(?:ba)?sh\b|cmd\.exe\b|powershell(?:\.exe)?\b[^\n]{0,40}-(?:enc|encodedcommand|c|command)\b)/i,
    severity: 'critical',
  },
  {
    name: 'Piped remote shell download (curl/wget | sh)',
    regex: /\b(?:curl|wget)\s+[^\n]{4,120}\|\s*(?:ba)?sh\b/i,
    severity: 'critical',
  },
];

// High-confidence script/execution ASCII patterns in raw binary regions (head/tail/gaps)
const BINARY_EXEC_TEXT_PATTERNS: { id: string; title: string; regex: RegExp }[] = [
  {
    id: 'shebang-script',
    title: 'Embedded executable script shebang',
    regex: /#!\s*\/(?:usr\/bin\/env\s+[a-zA-Z0-9._-]+|bin\/(?:ba|da|z|a)?sh|usr\/bin\/(?:python3?|perl|ruby|node))\b/,
  },
  {
    id: 'pickle-rce',
    title: 'Python Pickle code-execution opcode sequence',
    regex: /(?:c(?:posix|nt|os)\n(?:system|popen)\b|csubprocess\nPopen\b|c(?:builtins|__builtin__)\n(?:eval|exec)\b)/,
  },
  {
    id: 'shell-pipe-download',
    title: 'Remote script download-and-execute shell command',
    regex: /\b(?:curl|wget)\s+https?:\/\/[^\s]{4,140}\|\s*(?:ba)?sh\b/i,
  },
  {
    id: 'reverse-shell',
    title: 'Interactive shell or reverse-shell command payload',
    regex: /(?:bash\s+-i\s+>&\s*\/dev\/tcp\/|\bnc(?:at)?\s+-[a-z]*e\s+\/bin\/(?:ba)?sh\b|\bpython3?\s+-c\s+["']import\s+(?:os|socket|subprocess))/i,
  },
  {
    id: 'powershell-exec',
    title: 'PowerShell execution payload',
    regex: /\bpowershell(?:\.exe)?\s+[^\n]{0,40}(?:-enc|-encodedcommand|Invoke-Expression|IEX\s*\()/i,
  },
  {
    id: 'html-script-polyglot',
    title: 'Embedded HTML/JavaScript <script> payload',
    regex: /<script(?:\s+[^>]*)?>[\s\S]{8,240}<\/script>/i,
  },
];

const reportCache = new Map<string, { mtimeMs: number; size: number; report: GgufSecurityReport }>();
const contextLengthCache = new Map<
  string,
  { mtimeMs: number; size: number; architecture: string | null; contextLength: number | null }
>();

function formatHexPreview(buf: Buffer, maxBytes = 32): string {
  const slice = buf.subarray(0, Math.min(maxBytes, buf.length));
  return Array.from(slice)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(' ');
}

function alignUp(offset: number, alignment: number): number {
  if (alignment <= 1) return offset;
  const rem = offset % alignment;
  return rem === 0 ? offset : offset + (alignment - rem);
}

function sanitizeEvidence(raw: string, maxLen = 140): string {
  return raw
    .replace(/[^\x20-\x7e]/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function countNonZeroBytes(buf: Buffer): number {
  let count = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] !== 0) count++;
  }
  return count;
}

function readSliceFromFd(fd: number, offset: number, length: number): Buffer {
  if (length <= 0 || offset < 0) return Buffer.alloc(0);
  const buf = Buffer.alloc(length);
  let totalRead = 0;
  while (totalRead < length) {
    const n = fs.readSync(fd, buf, totalRead, length - totalRead, offset + totalRead);
    if (n <= 0) break;
    totalRead += n;
  }
  return totalRead === length ? buf : buf.subarray(0, totalRead);
}

interface ParsedTensorInfo {
  name: string;
  nDims: number;
  dims: number[];
  ggmlType: number;
  offset: number;
  byteSize: number | null;
}

/**
 * Scans a raw binary buffer slice for structured executable/archive/polyglot signatures
 * while avoiding false positives on high-entropy quantized tensor weights.
 */
function scanBinarySliceForThreats(
  buf: Buffer,
  baseOffset: number,
  region: GgufInspectionRegion,
  totalFileSize: number,
  isUnaccountedRegion: boolean
): GgufSecurityFinding[] {
  const findings: GgufSecurityFinding[] = [];
  const seen = new Set<string>();

  const pushUnique = (f: GgufSecurityFinding) => {
    const key = `${f.id}:${f.region}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push(f);
  };

  // 1. Validated ELF binary header (\x7fELF + valid EI_CLASS, EI_DATA, EI_VERSION)
  let pos = 0;
  while (pos < buf.length - 16) {
    const idx = buf.indexOf(Buffer.from([0x7f, 0x45, 0x4c, 0x46]), pos);
    if (idx === -1) break;
    const eiClass = buf[idx + 4];
    const eiData = buf[idx + 5];
    const eiVersion = buf[idx + 6];
    const eiOsAbi = buf[idx + 7];
    if ((eiClass === 1 || eiClass === 2) && (eiData === 1 || eiData === 2) && eiVersion === 1 && eiOsAbi <= 18) {
      pushUnique({
        id: 'elf-binary',
        region,
        severity: 'critical',
        title: 'Embedded Linux ELF executable detected',
        detail: `Valid ${eiClass === 2 ? '64-bit' : '32-bit'} ELF binary header found in ${region} region.`,
        offset: baseOffset + idx,
        length: 16,
        evidence: formatHexPreview(buf.subarray(idx, idx + 16), 16),
      });
      break;
    }
    pos = idx + 4;
  }

  // 2. Validated Windows PE/MZ executable (MZ ... e_lfanew -> PE\0\0)
  pos = 0;
  while (pos < buf.length - 64) {
    const idx = buf.indexOf(Buffer.from([0x4d, 0x5a]), pos);
    if (idx === -1) break;
    if (idx + 64 <= buf.length) {
      const peOffset = buf.readUInt32LE(idx + 60);
      if (peOffset >= 0x40 && peOffset <= 0x1000 && idx + peOffset + 4 <= buf.length) {
        if (
          buf[idx + peOffset] === 0x50 &&
          buf[idx + peOffset + 1] === 0x45 &&
          buf[idx + peOffset + 2] === 0x00 &&
          buf[idx + peOffset + 3] === 0x00
        ) {
          pushUnique({
            id: 'pe-executable',
            region,
            severity: 'critical',
            title: 'Embedded Windows PE executable detected',
            detail: `Valid DOS MZ + PE\\0\\0 executable structure found in ${region} region.`,
            offset: baseOffset + idx,
            length: peOffset + 4,
            evidence: formatHexPreview(buf.subarray(idx, idx + 16), 16),
          });
          break;
        }
      }
    }
    pos = idx + 2;
  }

  // 3. Validated Mach-O executable magic (at offset 0 of region or unaccounted region)
  if (isUnaccountedRegion || region === 'head') {
    const machoMagics = [
      Buffer.from([0xfe, 0xed, 0xfa, 0xce]),
      Buffer.from([0xfe, 0xed, 0xfa, 0xcf]),
      Buffer.from([0xce, 0xfa, 0xed, 0xfe]),
      Buffer.from([0xcf, 0xfa, 0xed, 0xfe]),
    ];
    for (const magic of machoMagics) {
      const idx = buf.indexOf(magic);
      if (idx !== -1 && idx + 28 <= buf.length) {
        const fileType = buf.readUInt32LE(idx + 12);
        // Mach-O MH_EXECUTE(2), MH_DYLIB(6), MH_BUNDLE(8)
        if (fileType >= 1 && fileType <= 12) {
          pushUnique({
            id: 'macho-binary',
            region,
            severity: 'critical',
            title: 'Embedded macOS Mach-O executable detected',
            detail: `Mach-O binary header found in ${region} region.`,
            offset: baseOffset + idx,
            length: 16,
            evidence: formatHexPreview(buf.subarray(idx, idx + 16), 16),
          });
          break;
        }
      }
    }
  }

  // 4. Validated ZIP End-of-Central-Directory (PK\x05\x06) — Python zipapp / JAR / APK tail polyglot
  // Check backwards from end of buffer where ZIP EOCD must live
  const eocdSearchStart = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= eocdSearchStart; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      const commentLen = buf.readUInt16LE(i + 20);
      const cdSize = buf.readUInt32LE(i + 12);
      const entriesTotal = buf.readUInt16LE(i + 10);
      const exactEofMatch = baseOffset + i + 22 + commentLen === totalFileSize;
      if (exactEofMatch && entriesTotal > 0 && cdSize > 0) {
        pushUnique({
          id: 'zip-eocd-polyglot',
          region,
          severity: 'critical',
          title: 'Appended ZIP / Python zipapp polyglot archive detected at tail',
          detail: `Valid ZIP End-of-Central-Directory record (${entriesTotal} archive entries) terminates at EOF — a classic polyglot vector executed by python3 or Java harnesses.`,
          offset: baseOffset + i,
          length: 22 + commentLen,
          evidence: formatHexPreview(buf.subarray(i, Math.min(buf.length, i + 22)), 22),
        });
        break;
      }
    }
  }

  // 5. Validated ZIP Local File Header (PK\x03\x04) with plausible filename
  pos = 0;
  while (pos < buf.length - 30) {
    const idx = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), pos);
    if (idx === -1) break;
    const version = buf.readUInt16LE(idx + 4);
    const method = buf.readUInt16LE(idx + 8);
    const nameLen = buf.readUInt16LE(idx + 26);
    if (
      version <= 63 &&
      (method === 0 || method === 8) &&
      nameLen >= 1 &&
      nameLen <= 255 &&
      idx + 30 + nameLen <= buf.length
    ) {
      const nameBytes = buf.subarray(idx + 30, idx + 30 + nameLen);
      const printableName = nameBytes.every((b) => b >= 0x20 && b <= 0x7e);
      if (printableName) {
        const entryName = nameBytes.toString('ascii');
        pushUnique({
          id: 'zip-local-header',
          region,
          severity: 'critical',
          title: 'Embedded ZIP archive entry detected',
          detail: `ZIP local file header for "${sanitizeEvidence(entryName, 80)}" found in ${region} region.`,
          offset: baseOffset + idx,
          length: 30 + nameLen,
          evidence: sanitizeEvidence(entryName, 80),
        });
        break;
      }
    }
    pos = idx + 4;
  }

  // 6. WebAssembly module (\x00asm\x01\x00\x00\x00)
  const wasmIdx = buf.indexOf(Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]));
  if (wasmIdx !== -1) {
    pushUnique({
      id: 'wasm-module',
      region,
      severity: 'critical',
      title: 'Embedded WebAssembly binary module detected',
      detail: `Valid WASM v1 binary header found in ${region} region.`,
      offset: baseOffset + wasmIdx,
      length: 8,
      evidence: formatHexPreview(buf.subarray(wasmIdx, wasmIdx + 8), 8),
    });
  }

  // 7. Embedded compressed archives inside unaccounted regions (tail / padding / prepended head)
  if (isUnaccountedRegion) {
    const archiveSigs: { id: string; title: string; bytes: number[] }[] = [
      { id: 'gzip-archive', title: 'Appended GZIP compressed payload', bytes: [0x1f, 0x8b, 0x08] },
      { id: 'zstd-archive', title: 'Appended Zstandard compressed payload', bytes: [0x28, 0xb5, 0x2f, 0xfd] },
      { id: 'xz-archive', title: 'Appended XZ compressed archive', bytes: [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00] },
      { id: '7z-archive', title: 'Appended 7-Zip archive', bytes: [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c] },
      { id: 'tar-ustar', title: 'Appended POSIX TAR archive', bytes: [0x75, 0x73, 0x74, 0x61, 0x72, 0x00] },
    ];
    for (const sig of archiveSigs) {
      const idx = buf.indexOf(Buffer.from(sig.bytes));
      if (idx !== -1) {
        pushUnique({
          id: sig.id,
          region,
          severity: 'critical',
          title: sig.title,
          detail: `Hidden archive signature found inside unaccounted ${region} bytes ignored by llama.cpp.`,
          offset: baseOffset + idx,
          length: sig.bytes.length,
          evidence: formatHexPreview(buf.subarray(idx, Math.min(buf.length, idx + 16)), 16),
        });
      }
    }
  }

  // 8. High-confidence ASCII script / shell / Pickle RCE patterns
  const latin1 = buf.toString('latin1');
  for (const pat of BINARY_EXEC_TEXT_PATTERNS) {
    const match = pat.regex.exec(latin1);
    if (match) {
      pushUnique({
        id: pat.id,
        region,
        severity: 'critical',
        title: pat.title,
        detail: `Suspicious executable script or command sequence detected in ${region} region.`,
        offset: baseOffset + match.index,
        length: match[0].length,
        evidence: sanitizeEvidence(match[0]),
      });
    }
  }

  return findings;
}

function scanMetadataString(
  key: string,
  value: string,
  offset: number,
  findings: GgufSecurityFinding[]
): void {
  const isChatTemplate = key.toLowerCase().includes('chat_template');

  for (const pat of JINJA_SSTI_PATTERNS) {
    const m = pat.regex.exec(value);
    if (m) {
      findings.push({
        id: `metadata-${isChatTemplate ? 'ssti' : 'exec'}-${findings.length}`,
        region: 'metadata',
        severity: pat.severity,
        title: isChatTemplate
          ? `Malicious Jinja2 / chat_template code-execution pattern (${pat.name})`
          : `Suspicious code-execution pattern in metadata key "${key}"`,
        detail: isChatTemplate
          ? `The "${key}" Jinja template contains a known template-injection or command-execution gadget that can execute code in harnesses evaluating chat templates.`
          : `Metadata key "${key}" contains a code-execution pattern (${pat.name}).`,
        offset,
        length: m[0].length,
        evidence: sanitizeEvidence(m[0]),
      });
    }
  }

  // Check for embedded script/shebang/HTML inside metadata strings
  if (value.length >= 12) {
    for (const pat of BINARY_EXEC_TEXT_PATTERNS) {
      const m = pat.regex.exec(value);
      if (m) {
        findings.push({
          id: `metadata-script-${pat.id}-${findings.length}`,
          region: 'metadata',
          severity: 'critical',
          title: `${pat.title} inside metadata "${key}"`,
          detail: `GGUF metadata string "${key}" carries an embedded executable script payload.`,
          offset,
          length: m[0].length,
          evidence: sanitizeEvidence(m[0]),
        });
      }
    }
  }
}

class BoundedReader {
  private buf: Buffer;
  public offset = 0;

  constructor(buf: Buffer) {
    this.buf = buf;
  }

  public remaining(): number {
    return this.buf.length - this.offset;
  }

  public ensure(n: number): boolean {
    return n >= 0 && this.offset + n <= this.buf.length;
  }

  public readUInt32(): number | null {
    if (!this.ensure(4)) return null;
    const v = this.buf.readUInt32LE(this.offset);
    this.offset += 4;
    return v;
  }

  public readUInt64AsSafeNumber(): number | null {
    if (!this.ensure(8)) return null;
    const big = this.buf.readBigUInt64LE(this.offset);
    this.offset += 8;
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
      return Number.MAX_SAFE_INTEGER;
    }
    return Number(big);
  }

  public readString(maxCap = MAX_STRING_BYTES): { value: string | null; byteLength: number; startOffset: number } | null {
    const startOffset = this.offset;
    const len = this.readUInt64AsSafeNumber();
    if (len === null) return null;
    if (len > maxCap || !this.ensure(len)) {
      return { value: null, byteLength: len, startOffset };
    }
    const str = this.buf.subarray(this.offset, this.offset + len).toString('utf8');
    this.offset += len;
    return { value: str, byteLength: len, startOffset };
  }

  public skip(n: number): boolean {
    if (!this.ensure(n)) return false;
    this.offset += n;
    return true;
  }

  public readScalarNumber(valueType: number): number | null {
    switch (valueType) {
      case GGUF_TYPE_UINT8:
        if (!this.ensure(1)) return null;
        return this.buf.readUInt8(this.offset++);
      case GGUF_TYPE_INT8:
        if (!this.ensure(1)) return null;
        return this.buf.readInt8(this.offset++);
      case GGUF_TYPE_UINT16: {
        if (!this.ensure(2)) return null;
        const v = this.buf.readUInt16LE(this.offset);
        this.offset += 2;
        return v;
      }
      case GGUF_TYPE_INT16: {
        if (!this.ensure(2)) return null;
        const v = this.buf.readInt16LE(this.offset);
        this.offset += 2;
        return v;
      }
      case GGUF_TYPE_UINT32:
        return this.readUInt32();
      case GGUF_TYPE_INT32: {
        if (!this.ensure(4)) return null;
        const v = this.buf.readInt32LE(this.offset);
        this.offset += 4;
        return v;
      }
      case GGUF_TYPE_UINT64:
        return this.readUInt64AsSafeNumber();
      default: {
        const size = SCALAR_SIZES[valueType];
        if (!size || !this.skip(size)) return null;
        return 0;
      }
    }
  }
}

function skipOrInspectMetadataValue(
  reader: BoundedReader,
  key: string,
  valueType: number,
  findings: GgufSecurityFinding[],
  onCaptured: (val: string | number) => void
): boolean {
  if (valueType in SCALAR_SIZES) {
    const num = reader.readScalarNumber(valueType);
    if (num === null) return false;
    onCaptured(num);
    return true;
  }

  if (valueType === GGUF_TYPE_STRING) {
    const strRes = reader.readString(MAX_STRING_BYTES);
    if (!strRes) return false;
    if (strRes.value === null) {
      if (strRes.byteLength > MAX_STRING_BYTES) {
        findings.push({
          id: `oversized-kv-${key}`,
          region: 'metadata',
          severity: 'critical',
          title: `Oversized metadata string in "${key}"`,
          detail: `Metadata string declares ${strRes.byteLength.toLocaleString()} bytes, exceeding safe inspection limit and indicating a possible hidden payload or parser overflow trap.`,
          offset: strRes.startOffset,
          length: strRes.byteLength,
        });
      }
      return false;
    }

    const isExpectedLarge =
      key.startsWith('tokenizer.') || key.includes('merges') || key.includes('tokens');
    if (!isExpectedLarge && strRes.byteLength > SUSPICIOUS_METADATA_BYTES) {
      findings.push({
        id: `suspicious-large-kv-${key}`,
        region: 'metadata',
        severity: 'warning',
        title: `Unusually large custom metadata blob in "${key}"`,
        detail: `Non-tokenizer key "${key}" contains ${strRes.byteLength.toLocaleString()} bytes that llama.cpp ignores during inference.`,
        offset: strRes.startOffset,
        length: strRes.byteLength,
      });
    }

    scanMetadataString(key, strRes.value, strRes.startOffset, findings);
    onCaptured(strRes.value);
    return true;
  }

  if (valueType === GGUF_TYPE_ARRAY) {
    const elemType = reader.readUInt32();
    const elemCount = reader.readUInt64AsSafeNumber();
    if (elemType === null || elemCount === null) return false;

    if (elemType in SCALAR_SIZES) {
      const byteSpan = elemCount * SCALAR_SIZES[elemType];
      if (!Number.isFinite(byteSpan) || byteSpan < 0 || !reader.skip(byteSpan)) {
        return false;
      }
      return true;
    }

    if (elemType === GGUF_TYPE_STRING) {
      if (elemCount > MAX_ARRAY_ELEMENTS_WALK) {
        return false;
      }
      for (let i = 0; i < elemCount; i++) {
        const sLen = reader.readUInt64AsSafeNumber();
        if (sLen === null || sLen > MAX_STRING_BYTES || !reader.skip(sLen)) {
          return false;
        }
      }
      return true;
    }

    // Nested arrays (rare in GGUF)
    if (elemType === GGUF_TYPE_ARRAY) {
      if (elemCount > 10_000) return false;
      for (let i = 0; i < elemCount; i++) {
        if (!skipOrInspectMetadataValue(reader, key, elemType, findings, () => undefined)) {
          return false;
        }
      }
      return true;
    }

    return false;
  }

  return false;
}

function computeVerdict(findings: GgufSecurityFinding[]): GgufSecurityVerdict {
  if (findings.some((f) => f.severity === 'critical')) return 'blocked';
  if (findings.some((f) => f.severity === 'warning')) return 'warning';
  return 'clean';
}

export interface InspectGgufBuffersInput {
  filename: string;
  filePath: string;
  fileSizeBytes: number;
  headBuf: Buffer;
  tailBuf: Buffer;
  tailOffset: number;
  trailingSliceBuf?: Buffer;
  trailingSliceOffset?: number;
  readArbitrarySlice?: (offset: number, length: number) => Buffer;
}

/**
 * Pure passive forensic analyzer for GGUF head, metadata, padding/slack gaps, tensor EOF math, and tail.
 * Works identically on disk files (via positional fd reads) and browser-sliced uploads.
 */
export function inspectGgufBuffers(input: InspectGgufBuffersInput): GgufSecurityReport {
  const started = Date.now();
  const findings: GgufSecurityFinding[] = [];
  const { filename, filePath, fileSizeBytes, headBuf, tailBuf, tailOffset } = input;

  const magicValid = headBuf.length >= 4 && headBuf.subarray(0, 4).equals(GGUF_MAGIC);
  const magicHex = formatHexPreview(headBuf, 4);
  const headPreviewHex = formatHexPreview(headBuf, 24);
  const tailPreviewHex = formatHexPreview(
    tailBuf.subarray(Math.max(0, tailBuf.length - 24)),
    24
  );

  let ggufVersion: number | null = null;
  let architecture: string | null = null;
  let contextLength: number | null = null;
  let tensorCount: number | null = null;
  let metadataKvCount: number | null = null;
  let alignment = DEFAULT_ALIGNMENT;
  let headerEndOffset: number | null = null;
  let tensorDataStartOffset: number | null = null;
  let expectedTensorEndOffset: number | null = null;
  let trailingBytes: number | null = null;
  let trailingNonZeroBytes: number | null = null;
  let chatTemplatePresent = false;

  // =========================================================================
  // 1. HEAD INSPECTION (Byte 0 magic, polyglot prefix, header bounds)
  // =========================================================================
  if (fileSizeBytes < 24 || headBuf.length < 24) {
    findings.push({
      id: 'truncated-header',
      region: 'head',
      severity: 'critical',
      title: 'File too small to be a valid GGUF model',
      detail: `File is only ${fileSizeBytes} bytes; a valid GGUF header requires at least 24 bytes.`,
      offset: 0,
      length: fileSizeBytes,
    });
  } else if (!magicValid) {
    // Check if GGUF magic was shifted deeper inside the head (prepended polyglot wrapper!)
    const shiftedIdx = headBuf.indexOf(GGUF_MAGIC, 1);
    if (shiftedIdx !== -1 && shiftedIdx <= 65_536) {
      findings.push({
        id: 'prepended-polyglot-head',
        region: 'head',
        severity: 'critical',
        title: 'Prepended polyglot payload before shifted GGUF header',
        detail: `GGUF magic does not start at byte 0; ${shiftedIdx} foreign bytes precede "GGUF" at offset 0x${shiftedIdx.toString(16)}.`,
        offset: 0,
        length: shiftedIdx,
        evidence: formatHexPreview(headBuf.subarray(0, Math.min(32, shiftedIdx)), 32),
      });
      findings.push(
        ...scanBinarySliceForThreats(
          headBuf.subarray(0, shiftedIdx),
          0,
          'head',
          fileSizeBytes,
          true
        )
      );
    } else {
      findings.push({
        id: 'invalid-gguf-magic',
        region: 'head',
        severity: 'critical',
        title: 'Invalid GGUF head magic bytes',
        detail: `Expected "GGUF" (47 47 55 46) at byte 0, found "${magicHex}". File may be disguised executable, archive, or corrupted weight.`,
        offset: 0,
        length: 4,
        evidence: magicHex,
      });
      findings.push(
        ...scanBinarySliceForThreats(
          headBuf.subarray(0, Math.min(headBuf.length, 65_536)),
          0,
          'head',
          fileSizeBytes,
          true
        )
      );
    }
  } else {
    // Valid "GGUF" at offset 0 -> parse header, metadata KVs, tensor info table, alignment padding
    const reader = new BoundedReader(headBuf);
    reader.offset = 4; // skip "GGUF"
    ggufVersion = reader.readUInt32();
    tensorCount = reader.readUInt64AsSafeNumber();
    metadataKvCount = reader.readUInt64AsSafeNumber();

    if (ggufVersion === null || ggufVersion < 1 || ggufVersion > 3) {
      findings.push({
        id: 'invalid-gguf-version',
        region: 'head',
        severity: 'critical',
        title: `Unsupported or malformed GGUF version (${ggufVersion ?? 'null'})`,
        detail: 'Genuine GGUF files use version 1, 2, or 3. Invalid version fields can indicate crafted parser-exploitation headers.',
        offset: 4,
        length: 4,
      });
    }

    if (
      tensorCount === null ||
      metadataKvCount === null ||
      tensorCount > MAX_TENSOR_COUNT ||
      metadataKvCount > MAX_KV_COUNT
    ) {
      findings.push({
        id: 'header-count-overflow',
        region: 'head',
        severity: 'critical',
        title: 'Excessive GGUF header tensor or metadata count',
        detail: `Header declares tensor_count=${tensorCount} and metadata_kv_count=${metadataKvCount}, exceeding safe bounds and matching known parser heap-overflow/OOM patterns.`,
        offset: 8,
        length: 16,
      });
    } else {
      // Walk all Metadata KV pairs
      let headerWalkComplete = true;
      for (let i = 0; i < metadataKvCount; i++) {
        const keyRes = reader.readString(4096);
        if (!keyRes || keyRes.value === null) {
          headerWalkComplete = false;
          break;
        }
        const key = keyRes.value;
        const valueType = reader.readUInt32();
        if (valueType === null) {
          headerWalkComplete = false;
          break;
        }

        if (key.toLowerCase().includes('chat_template')) {
          chatTemplatePresent = true;
        }

        const ok = skipOrInspectMetadataValue(reader, key, valueType, findings, (captured) => {
          if (key === 'general.alignment' && typeof captured === 'number') {
            if (captured >= 1 && captured <= 65_536 && (captured & (captured - 1)) === 0) {
              alignment = captured;
            } else {
              findings.push({
                id: 'invalid-alignment',
                region: 'metadata',
                severity: 'warning',
                title: `Unusual general.alignment value (${captured})`,
                detail: 'GGUF general.alignment should be a power of 2 (typically 32).',
              });
            }
          }
          if (key === 'general.architecture' && typeof captured === 'string') {
            architecture = captured;
          }
          if (
            (key === 'context_length' || key.endsWith('.context_length')) &&
            typeof captured === 'number' &&
            Number.isFinite(captured) &&
            captured >= 256 &&
            captured <= 16_777_216
          ) {
            contextLength = Math.round(captured);
          }
        });

        if (!ok) {
          headerWalkComplete = false;
          break;
        }
      }

      // Walk Tensor Info table to calculate exact expected tensor EOF & slack gaps
      const parsedTensors: ParsedTensorInfo[] = [];
      let allTensorTypesKnown = true;

      if (headerWalkComplete) {
        for (let t = 0; t < tensorCount; t++) {
          const nameRes = reader.readString(512);
          if (!nameRes || nameRes.value === null) {
            headerWalkComplete = false;
            break;
          }
          const nDims = reader.readUInt32();
          if (nDims === null || nDims > 16) {
            headerWalkComplete = false;
            findings.push({
              id: 'invalid-tensor-dims',
              region: 'tensors',
              severity: 'critical',
              title: `Malformed tensor dimension count (${nDims})`,
              detail: `Tensor "${sanitizeEvidence(nameRes.value, 60)}" declares invalid n_dimensions=${nDims}.`,
            });
            break;
          }
          const dims: number[] = [];
          let elemCount = 1;
          for (let d = 0; d < nDims; d++) {
            const dim = reader.readUInt64AsSafeNumber();
            if (dim === null) {
              headerWalkComplete = false;
              break;
            }
            dims.push(dim);
            elemCount *= dim;
          }
          if (!headerWalkComplete) break;

          const ggmlType = reader.readUInt32();
          const tensorOffset = reader.readUInt64AsSafeNumber();
          if (ggmlType === null || tensorOffset === null) {
            headerWalkComplete = false;
            break;
          }

          const typeInfo = GGML_TYPE_INFO[ggmlType];
          let byteSize: number | null = null;
          if (typeInfo) {
            byteSize = Math.ceil(elemCount / typeInfo.blockSize) * typeInfo.typeSize;
          } else {
            allTensorTypesKnown = false;
          }

          parsedTensors.push({
            name: nameRes.value,
            nDims,
            dims,
            ggmlType,
            offset: tensorOffset,
            byteSize,
          });
        }
      }

      if (headerWalkComplete) {
        headerEndOffset = reader.offset;
        tensorDataStartOffset = alignUp(headerEndOffset, alignment);

        // =====================================================================
        // 2. ALIGNMENT PADDING GAP INSPECTION (between header end & tensor data)
        // =====================================================================
        if (
          tensorDataStartOffset > headerEndOffset &&
          tensorDataStartOffset <= headBuf.length
        ) {
          const padSlice = headBuf.subarray(headerEndOffset, tensorDataStartOffset);
          const nonZeroPad = countNonZeroBytes(padSlice);
          if (nonZeroPad > 0) {
            const padThreats = scanBinarySliceForThreats(
              padSlice,
              headerEndOffset,
              'padding',
              fileSizeBytes,
              true
            );
            findings.push(...padThreats);
            if (padThreats.length === 0) {
              findings.push({
                id: 'nonzero-header-padding',
                region: 'padding',
                severity: 'warning',
                title: 'Non-zero bytes in GGUF header alignment padding',
                detail: `${nonZeroPad} non-zero byte(s) found inside the ${padSlice.length}-byte alignment gap between tensor headers and tensor data (offset 0x${headerEndOffset.toString(16)}).`,
                offset: headerEndOffset,
                length: padSlice.length,
                evidence: formatHexPreview(padSlice, 24),
              });
            }
          }
        }

        // =====================================================================
        // 3. TENSOR BOUNDS, SLACK GAPS & EXACT EXPECTED EOF MATH
        // =====================================================================
        if (parsedTensors.length === 0) {
          expectedTensorEndOffset = tensorDataStartOffset;
        } else if (allTensorTypesKnown) {
          const sorted = [...parsedTensors].sort((a, b) => a.offset - b.offset);
          let maxEnd = tensorDataStartOffset;
          let prevEnd = tensorDataStartOffset;

          for (const tensor of sorted) {
            const absStart = tensorDataStartOffset + tensor.offset;
            const rawSize = tensor.byteSize ?? 0;
            const absEndRaw = absStart + rawSize;
            const absEndAligned = tensorDataStartOffset + alignUp(tensor.offset + rawSize, alignment);

            if (absEndRaw > fileSizeBytes) {
              findings.push({
                id: `tensor-oob-${tensor.name}`,
                region: 'tensors',
                severity: 'warning',
                title: 'Tensor extends beyond file size',
                detail: `Tensor "${sanitizeEvidence(tensor.name, 60)}" ends at byte ${absEndRaw.toLocaleString()}, exceeding file size ${fileSizeBytes.toLocaleString()} (file may be truncated or incomplete).`,
                offset: absStart,
                length: rawSize,
              });
            }

            // Detect large unreferenced inter-tensor slack gap ignored by llama.cpp
            const gapBytes = absStart - prevEnd;
            if (gapBytes > Math.max(alignment, 4096)) {
              let gapBuf: Buffer | null = null;
              if (input.readArbitrarySlice) {
                gapBuf = input.readArbitrarySlice(prevEnd, Math.min(gapBytes, SLACK_GAP_READ_MAX));
              } else if (prevEnd + Math.min(gapBytes, SLACK_GAP_READ_MAX) <= headBuf.length) {
                gapBuf = headBuf.subarray(prevEnd, prevEnd + Math.min(gapBytes, SLACK_GAP_READ_MAX));
              }
              const gapNonZero = gapBuf ? countNonZeroBytes(gapBuf) : 0;
              if (gapBuf && gapNonZero > 0) {
                const gapThreats = scanBinarySliceForThreats(
                  gapBuf,
                  prevEnd,
                  'padding',
                  fileSizeBytes,
                  true
                );
                findings.push(...gapThreats);
                if (gapThreats.length === 0) {
                  findings.push({
                    id: `slack-gap-${prevEnd}`,
                    region: 'padding',
                    severity: 'critical',
                    title: 'Hidden non-zero slack gap between tensors',
                    detail: `${gapBytes.toLocaleString()} unreferenced bytes (${gapNonZero.toLocaleString()} non-zero in sample) hidden between adjacent tensors at offset 0x${prevEnd.toString(16)}, skipped by llama.cpp.`,
                    offset: prevEnd,
                    length: gapBytes,
                    evidence: formatHexPreview(gapBuf, 24),
                  });
                }
              }
            }

            if (absEndAligned > prevEnd) prevEnd = absEndAligned;
            if (absEndRaw > maxEnd) maxEnd = absEndRaw;
          }

          // Final tensor end can either be exact raw end or aligned end (within one alignment boundary)
          expectedTensorEndOffset = Math.min(fileSizeBytes, alignUp(maxEnd, alignment));
          if (maxEnd <= fileSizeBytes && fileSizeBytes - maxEnd > alignment) {
            expectedTensorEndOffset = maxEnd;
          }
        } else {
          findings.push({
            id: 'unknown-ggml-type',
            region: 'tensors',
            severity: 'info',
            title: 'Unrecognized quantization type in tensor table',
            detail: 'At least one tensor uses a newer GGML quantization ID; head, metadata, and 256 KB tail signature scans still completed.',
          });
        }
      } else {
        findings.push({
          id: 'header-exceeds-window',
          region: 'structure',
          severity: 'info',
          title: 'GGUF header exceeded 4 MiB fast-inspection window',
          detail: 'Magic, header bounds, metadata prefix, and 256 KB tail signature scans completed.',
        });
      }
    }
  }

  // =========================================================================
  // 4. TAIL & TRAILING PAYLOAD INSPECTION (Where llama.cpp Stops Reading!)
  // =========================================================================
  if (expectedTensorEndOffset !== null && fileSizeBytes > expectedTensorEndOffset) {
    trailingBytes = fileSizeBytes - expectedTensorEndOffset;

    if (trailingBytes > alignment) {
      // Inspect bytes right after expectedTensorEndOffset!
      let trailingBuf: Buffer | null = null;
      const inspectLen = Math.min(trailingBytes, TRAILING_SLICE_MAX);

      if (
        input.trailingSliceBuf &&
        input.trailingSliceOffset === expectedTensorEndOffset
      ) {
        trailingBuf = input.trailingSliceBuf;
      } else if (input.readArbitrarySlice) {
        trailingBuf = input.readArbitrarySlice(expectedTensorEndOffset, inspectLen);
      } else if (expectedTensorEndOffset >= tailOffset) {
        const rel = expectedTensorEndOffset - tailOffset;
        trailingBuf = tailBuf.subarray(rel, Math.min(tailBuf.length, rel + inspectLen));
      } else if (expectedTensorEndOffset + inspectLen <= headBuf.length) {
        trailingBuf = headBuf.subarray(expectedTensorEndOffset, expectedTensorEndOffset + inspectLen);
      }

      if (trailingBuf && trailingBuf.length > 0) {
        trailingNonZeroBytes = countNonZeroBytes(trailingBuf);
        const trailingThreats = scanBinarySliceForThreats(
          trailingBuf,
          expectedTensorEndOffset,
          'tail',
          fileSizeBytes,
          true
        );
        findings.push(...trailingThreats);

        if (trailingNonZeroBytes > 0 && trailingThreats.length === 0) {
          findings.push({
            id: 'unaccounted-trailing-payload',
            region: 'tail',
            severity: trailingBytes >= 4096 ? 'critical' : 'warning',
            title:
              trailingBytes >= 4096
                ? 'Unaccounted non-zero payload appended past GGUF tensor EOF'
                : 'Unexpected non-zero trailing bytes past GGUF tensor EOF',
            detail: `${trailingBytes.toLocaleString()} extra byte(s) (${trailingNonZeroBytes.toLocaleString()} non-zero in inspected slice) sit past the final tensor at offset 0x${expectedTensorEndOffset.toString(16)}. llama.cpp ignores these bytes.`,
            offset: expectedTensorEndOffset,
            length: trailingBytes,
            evidence: formatHexPreview(trailingBuf, 24),
          });
        } else if (trailingNonZeroBytes === 0 && trailingBytes > 4096) {
          findings.push({
            id: 'large-zero-trailing-pad',
            region: 'tail',
            severity: 'info',
            title: 'Zero-filled padding after final tensor',
            detail: `${trailingBytes.toLocaleString()} zero-filled padding bytes appear after the last tensor.`,
            offset: expectedTensorEndOffset,
            length: trailingBytes,
          });
        }
      }
    } else {
      trailingBytes = 0;
      trailingNonZeroBytes = 0;
    }
  } else if (expectedTensorEndOffset !== null) {
    trailingBytes = 0;
    trailingNonZeroBytes = 0;
  }

  // Always run structured threat scan on the final 256 KB tail window (catches ZIP EOCD, ELF, PE, scripts, Pickle)
  const tailHasUnaccountedBytes = trailingBytes !== null && trailingBytes > alignment;
  const tailFindings = scanBinarySliceForThreats(
    tailBuf,
    tailOffset,
    'tail',
    fileSizeBytes,
    tailHasUnaccountedBytes
  );
  for (const tf of tailFindings) {
    if (!findings.some((existing) => existing.id === tf.id && existing.region === tf.region)) {
      findings.push(tf);
    }
  }

  const verdict = computeVerdict(findings);

  return {
    filename,
    filePath,
    fileSizeBytes,
    scannedAt: Date.now(),
    scanDurationMs: Math.max(1, Date.now() - started),
    verdict,
    magicHex,
    magicValid,
    ggufVersion,
    architecture,
    contextLength,
    tensorCount,
    metadataKvCount,
    alignment,
    headerEndOffset,
    tensorDataStartOffset,
    expectedTensorEndOffset,
    trailingBytes,
    trailingNonZeroBytes,
    headInspectedBytes: headBuf.length,
    tailInspectedBytes: tailBuf.length,
    headPreviewHex,
    tailPreviewHex,
    chatTemplatePresent,
    findings,
  };
}

/**
 * Scans a local .gguf file on disk using zero-copy positional reads (fast even on 70B+ models).
 * Results are cached by (absolutePath, mtimeMs, size) unless force=true.
 */
export function scanGgufFile(
  filePath: string,
  options?: { force?: boolean; displayPath?: string }
): GgufSecurityReport {
  const absPath = path.resolve(filePath);
  const stat = fs.statSync(absPath);

  if (!options?.force) {
    const cached = reportCache.get(absPath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.report;
    }
  }

  const fd = fs.openSync(absPath, 'r');
  try {
    const fileSize = stat.size;
    const headLen = Math.min(fileSize, HEAD_READ_WINDOW);
    const headBuf = readSliceFromFd(fd, 0, headLen);

    const tailLen = Math.min(fileSize, TAIL_READ_WINDOW);
    const tailOffset = Math.max(0, fileSize - tailLen);
    const tailBuf =
      tailOffset === 0 && tailLen === headBuf.length
        ? headBuf
        : readSliceFromFd(fd, tailOffset, tailLen);

    const report = inspectGgufBuffers({
      filename: path.basename(absPath),
      filePath: options?.displayPath || absPath,
      fileSizeBytes: fileSize,
      headBuf,
      tailBuf,
      tailOffset,
      readArbitrarySlice: (offset, length) => {
        const clampedOffset = Math.max(0, Math.min(fileSize, offset));
        const clampedLen = Math.max(0, Math.min(fileSize - clampedOffset, length));
        return readSliceFromFd(fd, clampedOffset, clampedLen);
      },
    });

    reportCache.set(absPath, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      report,
    });
    return report;
  } finally {
    fs.closeSync(fd);
  }
}

export function getCachedGgufScan(filePath: string): GgufSecurityReport | null {
  try {
    const absPath = path.resolve(filePath);
    const cached = reportCache.get(absPath);
    if (!cached) return null;
    const stat = fs.statSync(absPath);
    if (cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.report;
    }
    return null;
  } catch {
    return null;
  }
}

export function clearGgufScanCache(filePath?: string): void {
  if (filePath) {
    const abs = path.resolve(filePath);
    reportCache.delete(abs);
    contextLengthCache.delete(abs);
  } else {
    reportCache.clear();
    contextLengthCache.clear();
  }
}

/**
 * Fast, cached reader that extracts `general.architecture` and `<arch>.context_length`
 * directly from a local GGUF file header without requiring full security scanning.
 */
export function readGgufBaseContextLength(
  filePath: string
): { architecture: string | null; contextLength: number | null } | null {
  try {
    const absPath = path.resolve(filePath);
    if (!fs.existsSync(absPath)) return null;
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size < 24) return null;

    const cached = contextLengthCache.get(absPath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return { architecture: cached.architecture, contextLength: cached.contextLength };
    }

    const scanCached = reportCache.get(absPath);
    if (scanCached && scanCached.mtimeMs === stat.mtimeMs && scanCached.size === stat.size) {
      const hit = {
        architecture: scanCached.report.architecture,
        contextLength: scanCached.report.contextLength ?? null,
      };
      contextLengthCache.set(absPath, { mtimeMs: stat.mtimeMs, size: stat.size, ...hit });
      return hit;
    }

    const fd = fs.openSync(absPath, 'r');
    try {
      const headLen = Math.min(stat.size, HEAD_READ_WINDOW);
      const headBuf = readSliceFromFd(fd, 0, headLen);
      if (headBuf.length < 24 || !headBuf.subarray(0, 4).equals(GGUF_MAGIC)) {
        return null;
      }

      const reader = new BoundedReader(headBuf);
      reader.offset = 4;
      const version = reader.readUInt32();
      const tensorCount = reader.readUInt64AsSafeNumber();
      const kvCount = reader.readUInt64AsSafeNumber();
      if (
        version === null ||
        version < 1 ||
        version > 3 ||
        tensorCount === null ||
        kvCount === null ||
        kvCount > MAX_KV_COUNT
      ) {
        return null;
      }

      let architecture: string | null = null;
      let contextLength: number | null = null;
      const dummyFindings: GgufSecurityFinding[] = [];

      for (let i = 0; i < kvCount; i++) {
        const keyRes = reader.readString(4096);
        if (!keyRes || keyRes.value === null) break;
        const key = keyRes.value;
        const valueType = reader.readUInt32();
        if (valueType === null) break;

        const ok = skipOrInspectMetadataValue(reader, key, valueType, dummyFindings, (captured) => {
          if (key === 'general.architecture' && typeof captured === 'string') {
            architecture = captured;
          } else if (
            (key === 'context_length' || key.endsWith('.context_length')) &&
            typeof captured === 'number' &&
            Number.isFinite(captured) &&
            captured >= 256 &&
            captured <= 16_777_216
          ) {
            contextLength = Math.round(captured);
          }
        });
        if (!ok) break;
        if (architecture && contextLength !== null) break;
      }

      contextLengthCache.set(absPath, {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        architecture,
        contextLength,
      });
      return { architecture, contextLength };
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

export interface GgufCapabilityHints {
  architecture: string | null;
  modelName: string | null;
  chatTemplate: string | null;
  hasVisionEncoder: boolean;
}

const capabilityHintsCache = new Map<
  string,
  { mtimeMs: number; size: number; hints: GgufCapabilityHints }
>();

/**
 * Fast, cached reader that extracts architecture, model name, chat_template,
 * and vision encoder flags from a local GGUF file header for capability auto-detection.
 */
export function readGgufCapabilityHints(filePath: string): GgufCapabilityHints | null {
  try {
    const absPath = path.resolve(filePath);
    if (!fs.existsSync(absPath)) return null;
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size < 24) return null;

    const cached = capabilityHintsCache.get(absPath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.hints;
    }

    const fd = fs.openSync(absPath, 'r');
    try {
      const headLen = Math.min(stat.size, HEAD_READ_WINDOW);
      const headBuf = readSliceFromFd(fd, 0, headLen);
      if (headBuf.length < 24 || !headBuf.subarray(0, 4).equals(GGUF_MAGIC)) {
        return null;
      }

      const reader = new BoundedReader(headBuf);
      reader.offset = 4;
      const version = reader.readUInt32();
      const tensorCount = reader.readUInt64AsSafeNumber();
      const kvCount = reader.readUInt64AsSafeNumber();
      if (
        version === null ||
        version < 1 ||
        version > 3 ||
        tensorCount === null ||
        kvCount === null ||
        kvCount > MAX_KV_COUNT
      ) {
        return null;
      }

      let architecture: string | null = null;
      let modelName: string | null = null;
      let chatTemplate: string | null = null;
      let hasVisionEncoder = false;
      const dummyFindings: GgufSecurityFinding[] = [];

      for (let i = 0; i < kvCount; i++) {
        const keyRes = reader.readString(4096);
        if (!keyRes || keyRes.value === null) break;
        const key = keyRes.value;
        const valueType = reader.readUInt32();
        if (valueType === null) break;

        if (key === 'clip.has_vision_encoder' || key.includes('.vision.')) {
          hasVisionEncoder = true;
        }

        const ok = skipOrInspectMetadataValue(reader, key, valueType, dummyFindings, (captured) => {
          if (key === 'general.architecture' && typeof captured === 'string') {
            architecture = captured;
          } else if (key === 'general.name' && typeof captured === 'string') {
            modelName = captured;
          } else if (key === 'tokenizer.chat_template' && typeof captured === 'string') {
            chatTemplate = captured;
          } else if (key === 'clip.has_vision_encoder' && Boolean(captured)) {
            hasVisionEncoder = true;
          }
        });
        if (!ok) break;
        if (architecture && modelName && chatTemplate !== null && hasVisionEncoder) break;
      }

      const hints: GgufCapabilityHints = {
        architecture,
        modelName,
        chatTemplate,
        hasVisionEncoder,
      };
      capabilityHintsCache.set(absPath, {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        hints,
      });
      return hints;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

export interface GgufArchitectureMetadata {
  architecture: string | null;
  modelName: string | null;
  sizeLabel: string | null;
  contextLength: number | null;
  blockCount: number | null;
  embeddingLength: number | null;
  headCount: number | null;
  headCountKv: number | null;
  /** Sum of KV heads across all transformer layers (exact for both uniform and hybrid per-layer arrays). */
  totalKvHeadsAcrossLayers: number | null;
  /** Number of layers that maintain a KV cache (differs from blockCount on hybrid SSM/attention models). */
  kvLayerCount: number | null;
  keyLength: number | null;
  valueLength: number | null;
  kvLoraRank: number | null;
  ropeDimensionCount: number | null;
  slidingWindow: number | null;
}

const archMetadataCache = new Map<
  string,
  { mtimeMs: number; size: number; meta: GgufArchitectureMetadata }
>();

/**
 * Parses GGUF header metadata to extract exact transformer geometry needed for
 * llama.cpp KV-cache and partial layer offload (-ngl) calculations.
 */
export function readGgufArchitectureMetadata(filePath: string): GgufArchitectureMetadata | null {
  try {
    const absPath = path.resolve(filePath);
    if (!fs.existsSync(absPath)) return null;
    const stat = fs.statSync(absPath);
    if (!stat.isFile() || stat.size < 24) return null;

    const cached = archMetadataCache.get(absPath);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.meta;
    }

    const fd = fs.openSync(absPath, 'r');
    try {
      const headLen = Math.min(stat.size, HEAD_READ_WINDOW);
      const headBuf = readSliceFromFd(fd, 0, headLen);
      if (headBuf.length < 24 || !headBuf.subarray(0, 4).equals(GGUF_MAGIC)) {
        return null;
      }

      const reader = new BoundedReader(headBuf);
      reader.offset = 4;
      const version = reader.readUInt32();
      const tensorCount = reader.readUInt64AsSafeNumber();
      const kvCount = reader.readUInt64AsSafeNumber();
      if (
        version === null ||
        version < 1 ||
        version > 3 ||
        tensorCount === null ||
        kvCount === null ||
        kvCount > MAX_KV_COUNT
      ) {
        return null;
      }

      let architecture: string | null = null;
      let modelName: string | null = null;
      let sizeLabel: string | null = null;
      let contextLength: number | null = null;
      let blockCount: number | null = null;
      let embeddingLength: number | null = null;
      let headCount: number | null = null;
      let headCountKvScalar: number | null = null;
      let headCountKvArray: number[] | null = null;
      let keyLength: number | null = null;
      let valueLength: number | null = null;
      let kvLoraRank: number | null = null;
      let ropeDimensionCount: number | null = null;
      let slidingWindow: number | null = null;
      const dummyFindings: GgufSecurityFinding[] = [];

      for (let i = 0; i < kvCount; i++) {
        const keyRes = reader.readString(4096);
        if (!keyRes || keyRes.value === null) break;
        const key = keyRes.value;
        const valueType = reader.readUInt32();
        if (valueType === null) break;

        // Handle per-layer scalar arrays for hybrid models (e.g. Gemma3, Nemotron-H, Qwen3-Next)
        if (
          valueType === GGUF_TYPE_ARRAY &&
          (key.endsWith('.attention.head_count_kv') || key.endsWith('.attention.head_count'))
        ) {
          const elemType = reader.readUInt32();
          const elemCount = reader.readUInt64AsSafeNumber();
          if (elemType === null || elemCount === null) break;
          if (elemType in SCALAR_SIZES && elemCount > 0 && elemCount <= 512) {
            const values: number[] = [];
            let failed = false;
            for (let j = 0; j < elemCount; j++) {
              const v = reader.readScalarNumber(elemType);
              if (v === null) {
                failed = true;
                break;
              }
              values.push(v);
            }
            if (failed) break;
            if (key.endsWith('.attention.head_count_kv')) {
              headCountKvArray = values;
            } else if (key.endsWith('.attention.head_count')) {
              const nonZero = values.filter((v) => v > 0);
              if (nonZero.length > 0) {
                headCount = Math.max(...nonZero);
              }
            }
            continue;
          }
          // Fallback: skip unexpected array payload
          if (elemType in SCALAR_SIZES) {
            const byteSpan = elemCount * SCALAR_SIZES[elemType];
            if (!Number.isFinite(byteSpan) || byteSpan < 0 || !reader.skip(byteSpan)) break;
            continue;
          }
          break;
        }

        const ok = skipOrInspectMetadataValue(reader, key, valueType, dummyFindings, (captured) => {
          if (key === 'general.architecture' && typeof captured === 'string') {
            architecture = captured;
          } else if (key === 'general.name' && typeof captured === 'string') {
            modelName = captured;
          } else if (key === 'general.size_label' && typeof captured === 'string') {
            sizeLabel = captured;
          } else if (typeof captured === 'number' && Number.isFinite(captured) && captured > 0) {
            // Skip vision-encoder keys (e.g. clip.vision.block_count) so they never shadow LLM dims
            if (key.includes('.vision.') || key.startsWith('clip.')) return;
            if (key.endsWith('.context_length')) {
              contextLength = Math.round(captured);
            } else if (key.endsWith('.block_count')) {
              blockCount = Math.round(captured);
            } else if (key.endsWith('.embedding_length')) {
              embeddingLength = Math.round(captured);
            } else if (key.endsWith('.attention.head_count')) {
              headCount = Math.round(captured);
            } else if (key.endsWith('.attention.head_count_kv')) {
              headCountKvScalar = Math.round(captured);
            } else if (key.endsWith('.attention.key_length')) {
              keyLength = Math.round(captured);
            } else if (key.endsWith('.attention.value_length')) {
              valueLength = Math.round(captured);
            } else if (key.endsWith('.attention.kv_lora_rank')) {
              kvLoraRank = Math.round(captured);
            } else if (key.endsWith('.rope.dimension_count')) {
              ropeDimensionCount = Math.round(captured);
            } else if (key.endsWith('.attention.sliding_window')) {
              slidingWindow = Math.round(captured);
            }
          }
        });
        if (!ok) break;
      }

      // Derive missing head_dim / KV head counts per llama.cpp conventions
      const resolvedKeyLength =
        keyLength ??
        (embeddingLength && headCount && headCount > 0
          ? Math.round(embeddingLength / headCount)
          : null);
      const resolvedValueLength = valueLength ?? resolvedKeyLength;

      let resolvedHeadCountKv: number | null = headCountKvScalar;
      let totalKvHeadsAcrossLayers: number | null = null;
      let kvLayerCount: number | null = blockCount;

      if (headCountKvArray && headCountKvArray.length > 0) {
        const sum = headCountKvArray.reduce((acc, v) => acc + Math.max(0, v), 0);
        const activeLayers = headCountKvArray.filter((v) => v > 0).length;
        totalKvHeadsAcrossLayers = sum;
        kvLayerCount = activeLayers;
        resolvedHeadCountKv =
          activeLayers > 0 ? Number((sum / activeLayers).toFixed(2)) : 0;
        if (!blockCount) {
          blockCount = headCountKvArray.length;
        }
      } else {
        // If head_count_kv is omitted, MHA defaults head_count_kv = head_count
        const effectiveKvHeads = headCountKvScalar ?? headCount;
        resolvedHeadCountKv = effectiveKvHeads;
        if (blockCount && effectiveKvHeads && effectiveKvHeads > 0) {
          totalKvHeadsAcrossLayers = blockCount * effectiveKvHeads;
          kvLayerCount = blockCount;
        }
      }

      const meta: GgufArchitectureMetadata = {
        architecture,
        modelName,
        sizeLabel,
        contextLength,
        blockCount,
        embeddingLength,
        headCount,
        headCountKv: resolvedHeadCountKv,
        totalKvHeadsAcrossLayers,
        kvLayerCount,
        keyLength: resolvedKeyLength,
        valueLength: resolvedValueLength,
        kvLoraRank,
        ropeDimensionCount,
        slidingWindow,
      };
      archMetadataCache.set(absPath, {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        meta,
      });
      return meta;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

