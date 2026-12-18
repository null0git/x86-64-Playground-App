import { Diagnostic } from './types';

export interface ExpandedLine {
  text: string;
  sourceLine: number; // 1-based original line in user editor
}

export interface PreprocessResult {
  lines: ExpandedLine[];
  expandedText: string;
  macroCount: number;
  repExpansions: number;
  diagnostics: Diagnostic[];
}

interface MacroDef {
  name: string;
  minArgs: number;
  maxArgs: number;
  body: string[];
  definedLine: number;
}

const MAX_EXPANDED_LINES = 8000;
const MAX_MACRO_DEPTH = 16;

function splitMacroArgs(raw: string): string[] {
  const args: string[] = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  let braces = 0;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '\\' && (inSingle || inDouble) && i + 1 < raw.length) {
      cur += ch + raw[++i];
      continue;
    }
    if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (!inSingle && !inDouble) {
      if (ch === '{') {
        braces++;
        if (braces === 1) continue;
      } else if (ch === '}') {
        braces = Math.max(0, braces - 1);
        if (braces === 0) continue;
      } else if (ch === ',' && braces === 0) {
        args.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim().length > 0 || args.length > 0) args.push(cur.trim());
  return args;
}

function stripInlineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\' && (inSingle || inDouble)) {
      i++;
      continue;
    }
    if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (!inSingle && !inDouble && ch === ';') {
      return line.slice(0, i);
    }
  }
  return line;
}

function evalPreprocExpr(expr: string, defines: Map<string, string>): number | null {
  let substituted = expr.trim();
  // Replace defined identifiers
  defines.forEach((val, key) => {
    const re = new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g');
    substituted = substituted.replace(re, val);
  });
  // Safe arithmetic evaluator for +, -, *, /, %, parentheses, hex/dec literals
  if (!/^[0-9a-fA-FxX+\-*/%()\s]+$/.test(substituted)) return null;
  try {
    const normalized = substituted.replace(/0x[0-9a-fA-F]+/g, (h) => String(parseInt(h, 16)));
    // Recursive descent minimal parser (no eval/Function)
    let pos = 0;
    const skip = () => {
      while (pos < normalized.length && /\s/.test(normalized[pos])) pos++;
    };
    const parseFactor = (): number => {
      skip();
      if (normalized[pos] === '+') {
        pos++;
        return parseFactor();
      }
      if (normalized[pos] === '-') {
        pos++;
        return -parseFactor();
      }
      if (normalized[pos] === '(') {
        pos++;
        const v = parseExpr();
        skip();
        if (normalized[pos] === ')') pos++;
        return v;
      }
      const m = normalized.slice(pos).match(/^\d+/);
      if (!m) return NaN;
      pos += m[0].length;
      return parseInt(m[0], 10);
    };
    const parseTerm = (): number => {
      let left = parseFactor();
      while (true) {
        skip();
        const op = normalized[pos];
        if (op !== '*' && op !== '/' && op !== '%') break;
        pos++;
        const right = parseFactor();
        if (op === '*') left *= right;
        else if (op === '/') left = right === 0 ? NaN : Math.trunc(left / right);
        else left = right === 0 ? NaN : left % right;
      }
      return left;
    };
    const parseExpr = (): number => {
      let left = parseTerm();
      while (true) {
        skip();
        const op = normalized[pos];
        if (op !== '+' && op !== '-') break;
        pos++;
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    };
    const result = parseExpr();
    return Number.isFinite(result) ? Math.trunc(result) : null;
  } catch {
    return null;
  }
}

function substituteDefines(line: string, defines: Map<string, string>): string {
  if (defines.size === 0) return line;
  // Avoid substituting inside string literals
  let out = '';
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === ';') {
      out += line.slice(i);
      break;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === q) {
          j++;
          break;
        }
        j++;
      }
      out += line.slice(i, j);
      i = j;
      continue;
    }
    if (/[_a-zA-Z]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[_a-zA-Z0-9]/.test(line[j])) j++;
      const word = line.slice(i, j);
      out += defines.has(word) ? defines.get(word)! : word;
      i = j;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function substituteMacroParams(
  line: string,
  args: string[],
  localScopeId: number,
): string {
  let result = line.replace(/%%([_a-zA-Z][_a-zA-Z0-9]*)/g, (_, name) => `..@m${localScopeId}_${name}`);
  result = result.replace(/%0\b/g, String(args.length));
  result = result.replace(/%(\d+)/g, (full, idxStr) => {
    const idx = parseInt(idxStr, 10);
    if (idx >= 1 && idx <= args.length) return args[idx - 1];
    return full;
  });
  return result;
}

/**
 * Expands NASM-style preprocessor directives:
 *   %include "file.asm"
 *   %define NAME VALUE
 *   %assign NAME EXPR
 *   %undef NAME
 *   %ifdef / %ifndef / %else / %endif
 *   %macro NAME [min[-max]] ... %endmacro  (with %1..%N, %0, %%local labels)
 *   %rep COUNT ... %endrep  (with %exitrep)
 */
export function preprocessAssembly(
  source: string,
  includes?: Record<string, string>,
): PreprocessResult {
  const diagnostics: Diagnostic[] = [];
  const macros = new Map<string, MacroDef>();
  const defines = new Map<string, string>();
  const out: ExpandedLine[] = [];
  const includeStack = new Set<string>();
  let localCounter = 0;
  let repExpansions = 0;

  const resolveInclude = (rawName: string): { key: string; content: string } | null => {
    if (!includes) return null;
    const norm = rawName.trim().replace(/^\.\//, '');
    if (includes[norm] !== undefined) return { key: norm, content: includes[norm] };
    const lower = norm.toLowerCase();
    for (const [k, v] of Object.entries(includes)) {
      if (k.trim().replace(/^\.\//, '').toLowerCase() === lower) {
        return { key: k, content: v };
      }
    }
    return null;
  };

  const processBlock = (
    rawLines: { text: string; sourceLine: number }[],
    depth: number,
    inRep = false,
  ): boolean => {
    if (depth > MAX_MACRO_DEPTH) {
      diagnostics.push({
        line: rawLines[0]?.sourceLine ?? 1,
        severity: 'error',
        message: `Macro/%rep expansion exceeded max nesting depth (${MAX_MACRO_DEPTH}).`,
      });
      return false;
    }

    const condStack: { parentActive: boolean; active: boolean; matched: boolean }[] = [];
    const isActive = () => condStack.every((c) => c.active);

    for (let i = 0; i < rawLines.length; i++) {
      if (out.length >= MAX_EXPANDED_LINES) {
        diagnostics.push({
          line: rawLines[i].sourceLine,
          severity: 'error',
          message: `Preprocessed output exceeded ${MAX_EXPANDED_LINES} lines.`,
        });
        return false;
      }

      const { text: origText, sourceLine } = rawLines[i];
      const trimmed = stripInlineComment(origText).trim();

      // Conditionals: %ifdef / %ifndef / %else / %endif
      const ifdefMatch = trimmed.match(/^%(ifdef|ifndef)\s+([_a-zA-Z][_a-zA-Z0-9]*)/i);
      if (ifdefMatch) {
        const neg = ifdefMatch[1].toLowerCase() === 'ifndef';
        const sym = ifdefMatch[2];
        const parentActive = isActive();
        const cond = neg ? !defines.has(sym) && !macros.has(sym) : defines.has(sym) || macros.has(sym);
        condStack.push({ parentActive, active: parentActive && cond, matched: cond });
        continue;
      }
      if (/^%else\b/i.test(trimmed)) {
        const top = condStack[condStack.length - 1];
        if (!top) {
          diagnostics.push({ line: sourceLine, severity: 'error', message: '%else without matching %ifdef/%ifndef.' });
        } else {
          top.active = top.parentActive && !top.matched;
          top.matched = true;
        }
        continue;
      }
      if (/^%endif\b/i.test(trimmed)) {
        if (condStack.length === 0) {
          diagnostics.push({ line: sourceLine, severity: 'error', message: '%endif without matching %ifdef/%ifndef.' });
        } else {
          condStack.pop();
        }
        continue;
      }

      if (!isActive()) continue;

      // %exitrep
      if (/^%exitrep\b/i.test(trimmed)) {
        if (inRep) return true; // signal early exit from %rep loop
        diagnostics.push({ line: sourceLine, severity: 'warning', message: '%exitrep used outside %rep block.' });
        continue;
      }

      // %include "file.asm" / .include "file.s"
      const incMatch = trimmed.match(/^(?:%include|\.include)\s+["']([^"']+)["']/i);
      if (incMatch) {
        const found = resolveInclude(incMatch[1]);
        if (!found) {
          diagnostics.push({
            line: sourceLine,
            severity: 'error',
            message: `Included file "${incMatch[1]}" not found in workspace tabs.`,
          });
          continue;
        }
        const keyLower = found.key.toLowerCase();
        if (includeStack.has(keyLower)) {
          diagnostics.push({
            line: sourceLine,
            severity: 'error',
            message: `Circular %include detected: "${found.key}".`,
          });
          continue;
        }
        includeStack.add(keyLower);
        const incLines = found.content.split(/\r?\n/).map((text) => ({
          text,
          sourceLine,
        }));
        processBlock(incLines, depth + 1, false);
        includeStack.delete(keyLower);
        continue;
      }

      // %define NAME [VALUE]
      const defMatch = trimmed.match(/^%define\s+([_a-zA-Z][_a-zA-Z0-9]*)(?:\s+(.*))?$/i);
      if (defMatch) {
        defines.set(defMatch[1], (defMatch[2] ?? '1').trim());
        continue;
      }

      // %assign NAME EXPR
      const assignMatch = trimmed.match(/^%assign\s+([_a-zA-Z][_a-zA-Z0-9]*)\s+(.+)$/i);
      if (assignMatch) {
        const val = evalPreprocExpr(assignMatch[2], defines);
        if (val !== null) defines.set(assignMatch[1], String(val));
        else {
          diagnostics.push({ line: sourceLine, severity: 'error', message: `Invalid %assign expression: ${assignMatch[2]}` });
        }
        continue;
      }

      // %undef NAME
      const undefMatch = trimmed.match(/^%undef\s+([_a-zA-Z][_a-zA-Z0-9]*)/i);
      if (undefMatch) {
        defines.delete(undefMatch[1]);
        continue;
      }

      // %macro NAME min[-max]
      const macroMatch = trimmed.match(/^%macro\s+([_a-zA-Z][_a-zA-Z0-9]*)\s+(\d+)(?:-(\d+|\*))?/i);
      if (macroMatch) {
        const name = macroMatch[1].toLowerCase();
        const minArgs = parseInt(macroMatch[2], 10);
        const maxArgs = macroMatch[3] === '*' ? 99 : macroMatch[3] ? parseInt(macroMatch[3], 10) : minArgs;
        const body: string[] = [];
        let foundEnd = false;
        let nesting = 1;
        while (i + 1 < rawLines.length) {
          i++;
          const bLine = rawLines[i].text;
          const bTrim = stripInlineComment(bLine).trim();
          if (/^%macro\b/i.test(bTrim)) nesting++;
          else if (/^%endmacro\b/i.test(bTrim)) {
            nesting--;
            if (nesting === 0) {
              foundEnd = true;
              break;
            }
          }
          body.push(bLine);
        }
        if (!foundEnd) {
          diagnostics.push({ line: sourceLine, severity: 'error', message: `Unclosed %macro "${macroMatch[1]}" (missing %endmacro).` });
        } else {
          macros.set(name, { name, minArgs, maxArgs, body, definedLine: sourceLine });
        }
        continue;
      }

      // %rep COUNT
      const repMatch = trimmed.match(/^%rep\s+(.+)$/i);
      if (repMatch) {
        const count = evalPreprocExpr(repMatch[1], defines);
        const bodyLines: { text: string; sourceLine: number }[] = [];
        let nesting = 1;
        let foundEnd = false;
        while (i + 1 < rawLines.length) {
          i++;
          const rLine = rawLines[i];
          const rTrim = stripInlineComment(rLine.text).trim();
          if (/^%rep\b/i.test(rTrim)) nesting++;
          else if (/^%endrep\b/i.test(rTrim)) {
            nesting--;
            if (nesting === 0) {
              foundEnd = true;
              break;
            }
          }
          bodyLines.push(rLine);
        }
        if (!foundEnd) {
          diagnostics.push({ line: sourceLine, severity: 'error', message: 'Unclosed %rep block (missing %endrep).' });
          continue;
        }
        if (count === null || count < 0) {
          diagnostics.push({ line: sourceLine, severity: 'error', message: `Invalid %rep count: ${repMatch[1]}` });
          continue;
        }
        const safeCount = Math.min(count, 1000);
        if (count > 1000) {
          diagnostics.push({ line: sourceLine, severity: 'warning', message: `%rep count ${count} clamped to 1000 iterations.` });
        }
        for (let r = 0; r < safeCount; r++) {
          repExpansions++;
          const exitEarly = processBlock(bodyLines, depth + 1, true);
          if (exitEarly) break;
        }
        continue;
      }

      // Macro invocation: optional label prefix + macroName [args]
      let labelPrefix = '';
      let stmt = trimmed;
      const lblMatch = stmt.match(/^([._a-zA-Z][._a-zA-Z0-9]*\s*:)\s*(.*)$/);
      if (lblMatch) {
        labelPrefix = lblMatch[1] + ' ';
        stmt = lblMatch[2].trim();
      }

      const callMatch = stmt.match(/^([_a-zA-Z][_a-zA-Z0-9]*)(?:\s+(.*))?$/);
      if (callMatch && macros.has(callMatch[1].toLowerCase())) {
        const def = macros.get(callMatch[1].toLowerCase())!;
        const rawArgs = (callMatch[2] ?? '').trim();
        const args = rawArgs ? splitMacroArgs(rawArgs) : [];
        if (args.length < def.minArgs || args.length > def.maxArgs) {
          diagnostics.push({
            line: sourceLine,
            severity: 'error',
            message: `Macro "${callMatch[1]}" expects ${def.minArgs}${def.maxArgs !== def.minArgs ? `–${def.maxArgs}` : ''} argument(s), got ${args.length}.`,
          });
          continue;
        }
        if (labelPrefix) {
          out.push({ text: labelPrefix.trim(), sourceLine });
        }
        const scopeId = ++localCounter;
        const expandedBody = def.body.map((b) => ({
          text: substituteMacroParams(substituteDefines(b, defines), args, scopeId),
          sourceLine,
        }));
        processBlock(expandedBody, depth + 1, false);
        continue;
      }

      // %macro with missing/invalid syntax
      if (/^%macro\b/i.test(trimmed) && !/^%macro\s+([_a-zA-Z][_a-zA-Z0-9]*)\s+(\d+)(?:-(\d+|\*))?/i.test(trimmed)) {
        diagnostics.push({
          line: sourceLine,
          severity: 'error',
          message: `Invalid %macro syntax: "${trimmed}". Expected: %macro name argCount`,
        });
        continue;
      }

      // Stray %endmacro / %endrep
      if (/^%endmacro\b/i.test(trimmed)) {
        diagnostics.push({
          line: sourceLine,
          severity: 'error',
          message: '%endmacro without matching %macro.',
        });
        continue;
      }
      if (/^%endrep\b/i.test(trimmed)) {
        diagnostics.push({
          line: sourceLine,
          severity: 'error',
          message: '%endrep without matching %rep.',
        });
        continue;
      }

      // Unknown % preprocessor directive
      if (/^%[a-zA-Z_][a-zA-Z0-9_]*/.test(trimmed)) {
        const dir = trimmed.match(/^(%[a-zA-Z_][a-zA-Z0-9_]*)/)![1];
        diagnostics.push({
          line: sourceLine,
          severity: 'error',
          message: `Unknown preprocessor directive "${dir}".`,
        });
        continue;
      }

      // Regular line (apply %define substitutions)
      out.push({
        text: substituteDefines(origText, defines),
        sourceLine,
      });
    }

    if (condStack.length > 0) {
      diagnostics.push({
        line: rawLines[rawLines.length - 1]?.sourceLine ?? 1,
        severity: 'error',
        message: 'Unclosed %ifdef/%ifndef directive (missing %endif).',
      });
    }

    return false;
  };

  const inputLines = source.split(/\r?\n/).map((text, idx) => ({
    text,
    sourceLine: idx + 1,
  }));

  processBlock(inputLines, 0, false);

  return {
    lines: out,
    expandedText: out.map((l) => l.text).join('\n'),
    macroCount: macros.size,
    repExpansions,
    diagnostics,
  };
}
