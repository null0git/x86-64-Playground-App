export function bytesToHexString(bytes: Uint8Array, escaped = false): string {
  return Array.from(bytes)
    .map((b) => {
      const hex = b.toString(16).padStart(2, '0');
      return escaped ? `\\x${hex}` : hex;
    })
    .join(escaped ? '' : ' ');
}

export function bytesToCArray(bytes: Uint8Array, name = 'shellcode'): string {
  const rows: string[] = [];
  for (let i = 0; i < bytes.length; i += 12) {
    const slice = Array.from(bytes.slice(i, i + 12))
      .map((b) => `0x${b.toString(16).padStart(2, '0')}`)
      .join(', ');
    rows.push(`  ${slice}`);
  }
  return `unsigned char ${name}[${bytes.length}] = {\n${rows.join(',\n')}\n};`;
}

export function bytesToPythonBytes(bytes: Uint8Array, name = 'shellcode'): string {
  const lines: string[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const chunk = bytesToHexString(bytes.slice(i, i + 16), true);
    lines.push(`    b"${chunk}"`);
  }
  return `${name} = (\n${lines.join('\n')}\n)`;
}
