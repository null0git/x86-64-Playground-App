import { BASE_MNEMONICS } from './assembler';
import { AssemblerDialect } from './types';

export type InstructionSupport = 'emulated' | 'native-only' | 'directive' | 'unknown';

export interface MnemonicSupportInfo {
  mnemonic: string;
  status: InstructionSupport;
  note: string;
}

const VALID_CONDS = new Set([
  'e', 'z', 'ne', 'nz', 'l', 'nge', 'le', 'ng', 'g', 'nle', 'ge', 'nl',
  'b', 'c', 'nae', 'be', 'na', 'a', 'nbe', 'ae', 'nc', 'nb',
  's', 'ns', 'o', 'no', 'p', 'pe', 'np', 'po',
]);

// Common real-world x86-64 instructions that require a native assembler/CPU (not executed by the built-in emulator).
const NATIVE_ONLY_MNEMONICS = new Set([
  'adc', 'sbb', 'bt', 'bts', 'btr', 'btc', 'bsf', 'bsr',
  'cbw', 'cwde', 'cwd', 'cbtw', 'cwtl', 'cltq', 'cqto',
  'sahf', 'lahf', 'xlat', 'xadd', 'enter', 'endbr64',
  'cpuid', 'rdtsc', 'rdtscp', 'rdrand', 'rdseed', 'xgetbv',
  'mfence', 'lfence', 'sfence', 'pause', 'ud2', 'sysret', 'iretq',
  'wrmsr', 'rdmsr', 'lgdt', 'lidt', 'ltr', 'sgdt', 'sidt',
  'invlpg', 'wbinvd', 'clflush', 'prefetcht0',
  'crc32', 'aesenc', 'aesenclast', 'aesdec', 'aesdeclast', 'aeskeygenassist',
  'paddb', 'paddw', 'paddq', 'psubb', 'psubw', 'psubq',
  'pmaddwd', 'pmulld', 'pcmpgtb', 'pcmpgtw', 'pcmpgtd',
  'pshufb', 'pshufd', 'punpcklbw', 'punpcklwd', 'punpckldq',
  'vfmadd213ps', 'vfmadd231ps', 'vpbroadcastd', 'vgatherdps',
  'andn', 'blsi', 'blsr', 'blsmsk', 'bzhi', 'pext', 'pdep',
  'rorx', 'sarx', 'shlx', 'shrx', 'adox', 'adcx', 'mulx',
  'fld', 'fst', 'fstp', 'fadd', 'fsub', 'fmul', 'fdiv',
]);

const DIRECTIVE_WORDS = new Set([
  'section', 'segment', 'global', 'extern', 'equ', 'db', 'dw', 'dd', 'dq',
  'resb', 'resw', 'resd', 'resq', 'times', 'org', 'bits', 'format', 'entry',
  'align', 'default', 'use16', 'use32', 'use64', 'end', 'proc', 'endp',
  '.section', '.text', '.data', '.bss', '.rodata', '.globl', '.global',
  '.extern', '.equ', '.byte', '.word', '.long', '.quad', '.ascii', '.asciz',
  '.string', '.skip', '.space', '.zero', '.align', '.intel_syntax', '.att_syntax',
  '.include',
]);

const PREFIX_WORDS = new Set(['rep', 'repe', 'repz', 'repne', 'repnz', 'lock']);

const ATT_SIZED_STEMS = new Set([
  'mov', 'add', 'sub', 'xor', 'or', 'and', 'cmp', 'test', 'lea',
  'push', 'pop', 'inc', 'dec', 'neg', 'not', 'imul', 'mul', 'idiv', 'div',
  'shl', 'shr', 'sar', 'sal', 'rol', 'ror', 'rcl', 'rcr', 'tzcnt', 'lzcnt', 'popcnt', 'xchg',
]);

export function getMnemonicSupport(rawMnemonic: string, dialect: AssemblerDialect = 'nasm'): MnemonicSupportInfo {
  const m = rawMnemonic.trim().toLowerCase();
  if (!m) return { mnemonic: m, status: 'unknown', note: '' };
  if (DIRECTIVE_WORDS.has(m) || m.startsWith('%')) {
    return { mnemonic: m, status: 'directive', note: 'Assembler / preprocessor directive' };
  }

  let normalized = m;
  if (dialect === 'gas-att' && m.length > 2) {
    const suffix = m.slice(-1);
    const stem = m.slice(0, -1);
    if ((suffix === 'b' || suffix === 'w' || suffix === 'l' || suffix === 'q') && ATT_SIZED_STEMS.has(stem)) {
      normalized = stem;
    }
  }

  if (
    BASE_MNEMONICS.has(normalized) ||
    (normalized.startsWith('j') && VALID_CONDS.has(normalized.slice(1))) ||
    (normalized.startsWith('cmov') && VALID_CONDS.has(normalized.slice(4))) ||
    (normalized.startsWith('set') && VALID_CONDS.has(normalized.slice(3)))
  ) {
    return {
      mnemonic: normalized,
      status: 'emulated',
      note: 'Supported in built-in x86-64 emulator & encoder',
    };
  }

  if (NATIVE_ONLY_MNEMONICS.has(normalized)) {
    return {
      mnemonic: normalized,
      status: 'native-only',
      note: 'Native-only instruction — assemble with NASM/GAS or attach GDB',
    };
  }

  return {
    mnemonic: normalized,
    status: 'unknown',
    note: 'Not in emulator instruction set',
  };
}

/**
 * Extracts the mnemonic token from a source line (ignoring labels, comments, and rep/lock prefixes).
 */
export function extractLineMnemonic(line: string, dialect: AssemblerDialect = 'nasm'): string | null {
  const isGas = dialect === 'gas-att' || dialect === 'gas-intel';
  let clean = line;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '\\' && (inSingle || inDouble)) {
      i++;
      continue;
    }
    if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (!inSingle && !inDouble && (ch === ';' || (isGas && ch === '#') || (ch === '/' && clean[i + 1] === '/'))) {
      clean = clean.slice(0, i);
      break;
    }
  }
  clean = clean.trim();
  if (!clean || clean.startsWith('%') || clean.startsWith('[')) return null;

  // Strip leading label:
  const lbl = clean.match(/^([._@a-zA-Z][._@a-zA-Z0-9]*)\s*:\s*(.*)$/);
  if (lbl) clean = lbl[2].trim();
  if (!clean) return null;

  // Skip NASM data lines: name db/dw/dd/dq/equ ...
  if (/^[._a-zA-Z][._a-zA-Z0-9]*\s+(?:equ|db|dw|dd|dq|resb|resw|resd|resq)\b/i.test(clean)) {
    return null;
  }

  const tokens = clean.split(/\s+/);
  let idx = 0;
  while (idx < tokens.length && PREFIX_WORDS.has(tokens[idx].toLowerCase())) {
    idx++;
  }
  const tok = tokens[idx];
  if (!tok || tok.startsWith('.') || tok.startsWith('%')) return null;
  if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(tok)) return null;
  return tok.toLowerCase();
}
