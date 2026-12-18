import { CompiledProgram, ElfInfo, ElfProgramHeader, ElfSectionInfo } from './types';

const PT_NAMES: Record<number, string> = {
  0: 'NULL',
  1: 'LOAD',
  2: 'DYNAMIC',
  3: 'INTERP',
  4: 'NOTE',
  6: 'PHDR',
  7: 'TLS',
  0x6474e550: 'GNU_EH_FRAME',
  0x6474e551: 'GNU_STACK',
  0x6474e552: 'GNU_RELRO',
};

const SHT_NAMES: Record<number, string> = {
  0: 'NULL',
  1: 'PROGBITS',
  2: 'SYMTAB',
  3: 'STRTAB',
  4: 'RELA',
  5: 'HASH',
  6: 'DYNAMIC',
  7: 'NOTE',
  8: 'NOBITS',
  9: 'REL',
  11: 'DYNSYM',
};

const ET_NAMES: Record<number, string> = {
  0: 'ET_NONE',
  1: 'ET_REL (Relocatable)',
  2: 'ET_EXEC (Executable)',
  3: 'ET_DYN (Shared / PIE)',
  4: 'ET_CORE (Core)',
};

const EM_NAMES: Record<number, string> = {
  3: 'x86 (32-bit)',
  40: 'ARM (32-bit)',
  62: 'AMD x86-64',
  183: 'AArch64 (ARM64)',
  243: 'RISC-V',
};

function readCStr(bytes: Uint8Array, offset: number): string {
  if (offset < 0 || offset >= bytes.length) return '';
  let end = offset;
  while (end < bytes.length && bytes[end] !== 0 && end - offset < 128) end++;
  return new TextDecoder('ascii').decode(bytes.subarray(offset, end));
}

export function parseElf64(fileName: string, rawBytes: Uint8Array): ElfInfo {
  const base: ElfInfo = {
    fileName,
    fileSize: rawBytes.length,
    isValid: false,
    elfClass: 'Unknown',
    endianness: 'Unknown',
    osAbi: 'Unknown',
    elfType: 'Unknown',
    machine: 'Unknown',
    entryPoint: 0n,
    programHeaders: [],
    sections: [],
    rawBytes,
  };

  if (rawBytes.length < 64) {
    return { ...base, error: 'File is smaller than a 64-byte ELF64 header.' };
  }

  if (
    rawBytes[0] !== 0x7f ||
    rawBytes[1] !== 0x45 ||
    rawBytes[2] !== 0x4c ||
    rawBytes[3] !== 0x46
  ) {
    return { ...base, error: 'Missing ELF magic bytes (7F 45 4C 46).' };
  }

  const eiClass = rawBytes[4];
  const eiData = rawBytes[5];
  const eiOsAbi = rawBytes[7];
  const littleEndian = eiData !== 2;

  base.elfClass = eiClass === 2 ? 'ELF64' : eiClass === 1 ? 'ELF32' : `Unknown (${eiClass})`;
  base.endianness = littleEndian ? 'Little-Endian' : 'Big-Endian';
  base.osAbi =
    eiOsAbi === 0 ? 'System V' : eiOsAbi === 3 ? 'GNU/Linux' : `ABI ${eiOsAbi}`;

  if (eiClass !== 2) {
    return {
      ...base,
      error: 'Only 64-bit ELF (ELF64) executables are supported by this inspector.',
    };
  }

  const view = new DataView(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
  const eType = view.getUint16(16, littleEndian);
  const eMachine = view.getUint16(18, littleEndian);
  const eEntry = view.getBigUint64(24, littleEndian);
  const ePhoff = Number(view.getBigUint64(32, littleEndian));
  const eShoff = Number(view.getBigUint64(40, littleEndian));
  const ePhentsize = view.getUint16(54, littleEndian);
  const ePhnum = view.getUint16(56, littleEndian);
  const eShentsize = view.getUint16(58, littleEndian);
  const eShnum = view.getUint16(60, littleEndian);
  const eShstrndx = view.getUint16(62, littleEndian);

  base.elfType = ET_NAMES[eType] || `Type ${eType}`;
  base.machine = EM_NAMES[eMachine] || `Machine ${eMachine}`;
  base.entryPoint = eEntry;

  const programHeaders: ElfProgramHeader[] = [];
  if (ePhoff > 0 && ePhentsize >= 56) {
    for (let i = 0; i < Math.min(ePhnum, 64); i++) {
      const off = ePhoff + i * ePhentsize;
      if (off + 56 > rawBytes.length) break;
      const pType = view.getUint32(off, littleEndian);
      const pFlags = view.getUint32(off + 4, littleEndian);
      const pOffset = Number(view.getBigUint64(off + 8, littleEndian));
      const pVaddr = view.getBigUint64(off + 16, littleEndian);
      const pPaddr = view.getBigUint64(off + 24, littleEndian);
      const pFilesz = Number(view.getBigUint64(off + 32, littleEndian));
      const pMemsz = Number(view.getBigUint64(off + 40, littleEndian));
      const pAlign = Number(view.getBigUint64(off + 48, littleEndian));

      const flagStr = `${pFlags & 4 ? 'R' : '-'}${pFlags & 2 ? 'W' : '-'}${pFlags & 1 ? 'X' : '-'}`;
      programHeaders.push({
        type: pType,
        typeName: PT_NAMES[pType] || `0x${pType.toString(16)}`,
        flags: flagStr,
        offset: pOffset,
        vaddr: pVaddr,
        paddr: pPaddr,
        filesz: pFilesz,
        memsz: pMemsz,
        align: pAlign,
      });
    }
  }

  let shstrOffset = 0;
  if (eShoff > 0 && eShstrndx < eShnum && eShentsize >= 64) {
    const shstrHdrOff = eShoff + eShstrndx * eShentsize;
    if (shstrHdrOff + 32 <= rawBytes.length) {
      shstrOffset = Number(view.getBigUint64(shstrHdrOff + 24, littleEndian));
    }
  }

  const sections: ElfSectionInfo[] = [];
  if (eShoff > 0 && eShentsize >= 64) {
    for (let i = 0; i < Math.min(eShnum, 64); i++) {
      const off = eShoff + i * eShentsize;
      if (off + 64 > rawBytes.length) break;
      const shName = view.getUint32(off, littleEndian);
      const shType = view.getUint32(off + 4, littleEndian);
      const shFlags = Number(view.getBigUint64(off + 8, littleEndian));
      const shAddr = view.getBigUint64(off + 16, littleEndian);
      const shOffset = Number(view.getBigUint64(off + 24, littleEndian));
      const shSize = Number(view.getBigUint64(off + 32, littleEndian));
      sections.push({
        name: shstrOffset ? readCStr(rawBytes, shstrOffset + shName) || `(sec ${i})` : `sec_${i}`,
        type: shType,
        typeName: SHT_NAMES[shType] || `0x${shType.toString(16)}`,
        addr: shAddr,
        offset: shOffset,
        size: shSize,
        flags: shFlags,
      });
    }
  }

  return {
    ...base,
    isValid: true,
    programHeaders,
    sections,
  };
}

/**
 * Generates a valid static Linux x86-64 ELF64 executable binary from a compiled program.
 */
export function buildElf64Binary(program: CompiledProgram): Uint8Array {
  const textAlign = 0x1000;
  const textOffset = textAlign;
  const textBytes = program.textBytes;
  const dataBytes = program.dataBytes;
  const dataGap = Math.max(0, Number(program.dataBase - program.textBase) - textBytes.length);
  const totalPayload = textBytes.length + dataGap + dataBytes.length;
  const fileSize = textOffset + totalPayload;
  const out = new Uint8Array(Math.max(fileSize, textOffset + 64));
  const view = new DataView(out.buffer);

  // ELF64 Header (64 bytes)
  out[0] = 0x7f;
  out[1] = 0x45; // E
  out[2] = 0x4c; // L
  out[3] = 0x46; // F
  out[4] = 2; // ELFCLASS64
  out[5] = 1; // ELFDATA2LSB
  out[6] = 1; // EV_CURRENT
  out[7] = 0; // ELFOSABI_NONE (System V)
  view.setUint16(16, 2, true); // ET_EXEC
  view.setUint16(18, 62, true); // EM_X86_64
  view.setUint32(20, 1, true); // EV_CURRENT
  view.setBigUint64(24, program.entryPoint, true); // e_entry
  view.setBigUint64(32, 64n, true); // e_phoff
  view.setBigUint64(40, 0n, true); // e_shoff
  view.setUint32(48, 0, true); // e_flags
  view.setUint16(52, 64, true); // e_ehsize
  view.setUint16(54, 56, true); // e_phentsize
  view.setUint16(56, 1, true); // e_phnum
  view.setUint16(58, 64, true); // e_shentsize
  view.setUint16(60, 0, true); // e_shnum
  view.setUint16(62, 0, true); // e_shstrndx

  // PT_LOAD Program Header (56 bytes at offset 64)
  const ph = 64;
  view.setUint32(ph + 0, 1, true); // PT_LOAD
  view.setUint32(ph + 4, 7, true); // PF_R | PF_W | PF_X
  view.setBigUint64(ph + 8, BigInt(textOffset), true); // p_offset
  view.setBigUint64(ph + 16, program.textBase, true); // p_vaddr
  view.setBigUint64(ph + 24, program.textBase, true); // p_paddr
  view.setBigUint64(ph + 32, BigInt(totalPayload), true); // p_filesz
  view.setBigUint64(ph + 40, BigInt(totalPayload + program.bssSize), true); // p_memsz
  view.setBigUint64(ph + 48, BigInt(textAlign), true); // p_align

  // Copy .text and .data
  out.set(textBytes, textOffset);
  if (dataBytes.length > 0) {
    out.set(dataBytes, textOffset + textBytes.length + dataGap);
  }

  return out;
}
