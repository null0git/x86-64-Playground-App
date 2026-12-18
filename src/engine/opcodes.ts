export interface OpcodeDoc {
  title: string;
  syntax: string;
  summary: string;
  flags: string;
  encoding: string;
}

const OPCODE_DOCS: Record<string, OpcodeDoc> = {
  mov: { title: 'Move', syntax: 'mov dst, src', summary: 'Copies integer value from src to dst. 32-bit writes zero-extend to 64 bits.', flags: 'None', encoding: '88/89/8A/8B, B0–BF, C6/C7' },
  movabs: { title: 'Move Immediate 64-bit', syntax: 'movabs r64, imm64', summary: 'Loads a full 64-bit immediate into a general-purpose register.', flags: 'None', encoding: 'REX.W B8+rd id/iq' },
  movzx: { title: 'Move Zero-Extend', syntax: 'movzx dst, src', summary: 'Copies smaller unsigned value and zero-extends into a wider register.', flags: 'None', encoding: '0F B6 / 0F B7' },
  movsx: { title: 'Move Sign-Extend', syntax: 'movsx dst, src', summary: 'Copies smaller signed value and sign-extends into a wider register.', flags: 'None', encoding: '0F BE / 0F BF' },
  movsxd: { title: 'Move Sign-Extend Dword', syntax: 'movsxd r64, r/m32', summary: 'Sign-extends a 32-bit value to 64 bits.', flags: 'None', encoding: 'REX.W 63 /r' },
  lea: { title: 'Load Effective Address', syntax: 'lea dst, [expr]', summary: 'Computes the effective memory address without dereferencing memory.', flags: 'None', encoding: '8D /r' },
  xchg: { title: 'Exchange', syntax: 'xchg dst, src', summary: 'Swaps values between two registers or a register and memory.', flags: 'None', encoding: '86/87, 90+rd' },
  push: { title: 'Push onto Stack', syntax: 'push src', summary: 'Decrements RSP by 8 and writes the 64-bit operand to [RSP].', flags: 'None', encoding: '50+rd / FF /6' },
  pop: { title: 'Pop from Stack', syntax: 'pop dst', summary: 'Reads a 64-bit value from [RSP] into dst and increments RSP by 8.', flags: 'None', encoding: '58+rd / 8F /0' },
  pushfq: { title: 'Push RFLAGS', syntax: 'pushfq', summary: 'Pushes the 64-bit RFLAGS register onto the stack.', flags: 'None', encoding: '9C' },
  popfq: { title: 'Pop RFLAGS', syntax: 'popfq', summary: 'Pops the top 64-bit stack value into RFLAGS.', flags: 'All status flags', encoding: '9D' },
  add: { title: 'Integer Add', syntax: 'add dst, src', summary: 'Adds src to dst and stores the sum in dst.', flags: 'OF SF ZF AF CF PF', encoding: '00–05 / 80–83 /0' },
  sub: { title: 'Integer Subtract', syntax: 'sub dst, src', summary: 'Subtracts src from dst and stores the difference in dst.', flags: 'OF SF ZF AF CF PF', encoding: '28–2D / 80–83 /5' },
  cmp: { title: 'Compare', syntax: 'cmp a, b', summary: 'Computes a − b to update flags without modifying either operand.', flags: 'OF SF ZF AF CF PF', encoding: '38–3D / 80–83 /7' },
  inc: { title: 'Increment by 1', syntax: 'inc dst', summary: 'Adds 1 to dst without modifying the Carry Flag (CF).', flags: 'OF SF ZF AF PF (CF unchanged)', encoding: 'FE/FF /0' },
  dec: { title: 'Decrement by 1', syntax: 'dec dst', summary: 'Subtracts 1 from dst without modifying the Carry Flag (CF).', flags: 'OF SF ZF AF PF (CF unchanged)', encoding: 'FE/FF /1' },
  neg: { title: 'Two\'s Complement Negate', syntax: 'neg dst', summary: 'Replaces dst with (0 − dst). Sets CF if dst was non-zero.', flags: 'OF SF ZF AF CF PF', encoding: 'F6/F7 /3' },
  not: { title: 'Bitwise NOT', syntax: 'not dst', summary: 'Inverts every bit of dst (one\'s complement).', flags: 'None', encoding: 'F6/F7 /2' },
  and: { title: 'Bitwise AND', syntax: 'and dst, src', summary: 'Computes bitwise AND; clears CF and OF.', flags: 'SF ZF PF (CF=OF=0)', encoding: '20–25 / 80–83 /4' },
  or: { title: 'Bitwise OR', syntax: 'or dst, src', summary: 'Computes bitwise OR; clears CF and OF.', flags: 'SF ZF PF (CF=OF=0)', encoding: '08–0D / 80–83 /1' },
  xor: { title: 'Bitwise XOR', syntax: 'xor dst, src', summary: 'Computes bitwise exclusive OR; xor reg, reg zeroes a register.', flags: 'SF ZF PF (CF=OF=0)', encoding: '30–35 / 80–83 /6' },
  test: { title: 'Logical Compare', syntax: 'test a, b', summary: 'Computes a & b to update flags without storing the result.', flags: 'SF ZF PF (CF=OF=0)', encoding: '84/85 / F6/F7 /0' },
  shl: { title: 'Shift Logical Left', syntax: 'shl dst, count', summary: 'Shifts bits left, filling vacated LSBs with 0.', flags: 'CF SF ZF PF', encoding: 'C0/C1/D2/D3 /4' },
  sal: { title: 'Shift Arithmetic Left', syntax: 'sal dst, count', summary: 'Alias for SHL; shifts bits left and fills LSBs with 0.', flags: 'CF SF ZF PF', encoding: 'C0/C1/D2/D3 /4' },
  shr: { title: 'Shift Logical Right', syntax: 'shr dst, count', summary: 'Shifts bits right logically, filling MSBs with 0.', flags: 'CF SF ZF PF', encoding: 'C0/C1/D2/D3 /5' },
  sar: { title: 'Shift Arithmetic Right', syntax: 'sar dst, count', summary: 'Shifts bits right preserving the sign bit.', flags: 'CF SF ZF PF', encoding: 'C0/C1/D2/D3 /7' },
  mul: { title: 'Unsigned Multiply', syntax: 'mul src', summary: 'Multiplies RAX × src into 128-bit RDX:RAX.', flags: 'CF OF', encoding: 'F7 /4' },
  imul: { title: 'Signed Multiply', syntax: 'imul dst, src', summary: 'Signed multiplication storing truncated product in dst.', flags: 'CF OF', encoding: '0F AF /r' },
  div: { title: 'Unsigned Divide', syntax: 'div src', summary: 'Divides RDX:RAX by src; quotient → RAX, remainder → RDX.', flags: 'Undefined', encoding: 'F7 /6' },
  idiv: { title: 'Signed Divide', syntax: 'idiv src', summary: 'Signed divide of RDX:RAX by src; quotient → RAX, remainder → RDX.', flags: 'Undefined', encoding: 'F7 /7' },
  cdq: { title: 'Sign-Extend EAX → EDX:EAX', syntax: 'cdq', summary: 'Copies sign bit of EAX into every bit of EDX.', flags: 'None', encoding: '99' },
  cqo: { title: 'Sign-Extend RAX → RDX:RAX', syntax: 'cqo', summary: 'Copies sign bit of RAX into every bit of RDX.', flags: 'None', encoding: '48 99' },
  cdqe: { title: 'Sign-Extend EAX → RAX', syntax: 'cdqe', summary: 'Sign-extends 32-bit EAX into 64-bit RAX.', flags: 'None', encoding: '48 98' },
  jmp: { title: 'Unconditional Jump', syntax: 'jmp target', summary: 'Transfers execution immediately to target address.', flags: 'None', encoding: 'EB cb / E9 cd' },
  call: { title: 'Call Procedure', syntax: 'call target', summary: 'Pushes return RIP onto stack and jumps to target procedure.', flags: 'None', encoding: 'E8 cd / FF /2' },
  ret: { title: 'Return from Procedure', syntax: 'ret', summary: 'Pops return RIP from stack and resumes execution there.', flags: 'None', encoding: 'C3' },
  leave: { title: 'High-Level Procedure Exit', syntax: 'leave', summary: 'Equivalent to mov rsp, rbp followed by pop rbp.', flags: 'None', encoding: 'C9' },
  loop: { title: 'Loop with RCX Counter', syntax: 'loop target', summary: 'Decrements RCX and jumps to target if RCX ≠ 0.', flags: 'None', encoding: 'E2 cb' },
  syscall: { title: 'System Call (Linux x86-64)', syntax: 'syscall', summary: 'Invokes kernel syscall #RAX with args RDI, RSI, RDX, R10, R8, R9.', flags: 'RCX/R11 clobbered', encoding: '0F 05' },
  int: { title: 'Software Interrupt', syntax: 'int imm8', summary: 'Triggers interrupt vector (0x80 for legacy 32-bit Linux syscall).', flags: 'None', encoding: 'CD ib' },
  int3: { title: 'Breakpoint Trap', syntax: 'int3', summary: 'Pauses execution in the debugger immediately.', flags: 'None', encoding: 'CC' },
  nop: { title: 'No Operation', syntax: 'nop', summary: 'Advances RIP with no architectural side effects.', flags: 'None', encoding: '90' },
  hlt: { title: 'Halt', syntax: 'hlt', summary: 'Suspends execution (pauses emulator).', flags: 'None', encoding: 'F4' },
  cld: { title: 'Clear Direction Flag', syntax: 'cld', summary: 'Sets DF = 0 so string operations advance upward (+).', flags: 'DF = 0', encoding: 'FC' },
  std: { title: 'Set Direction Flag', syntax: 'std', summary: 'Sets DF = 1 so string operations step downward (−).', flags: 'DF = 1', encoding: 'FD' },
  movsb: { title: 'Move String Byte', syntax: '[rep] movsb', summary: 'Copies byte from [RSI] to [RDI] and advances RSI/RDI by ±1.', flags: 'None', encoding: 'A4 / F3 A4' },
  movsw: { title: 'Move String Word', syntax: '[rep] movsw', summary: 'Copies 2 bytes from [RSI] to [RDI] and advances by ±2.', flags: 'None', encoding: '66 A5' },
  movsq: { title: 'Move String Qword', syntax: '[rep] movsq', summary: 'Copies 8 bytes from [RSI] to [RDI] and advances by ±8.', flags: 'None', encoding: '48 A5' },
  stosb: { title: 'Store String Byte', syntax: '[rep] stosb', summary: 'Stores AL into [RDI] and advances RDI by ±1.', flags: 'None', encoding: 'AA / F3 AA' },
  stosw: { title: 'Store String Word', syntax: '[rep] stosw', summary: 'Stores AX into [RDI] and advances RDI by ±2.', flags: 'None', encoding: '66 AB' },
  stosd: { title: 'Store String Dword', syntax: '[rep] stosd', summary: 'Stores EAX into [RDI] and advances RDI by ±4.', flags: 'None', encoding: 'AB' },
  stosq: { title: 'Store String Qword', syntax: '[rep] stosq', summary: 'Stores RAX into [RDI] and advances RDI by ±8.', flags: 'None', encoding: '48 AB' },
  cmpsb: { title: 'Compare String Byte', syntax: '[repe|repne] cmpsb', summary: 'Compares byte at [RSI] with [RDI], updates flags, advances RSI/RDI.', flags: 'OF SF ZF AF CF PF', encoding: 'A6 / F3 A6' },
  scasb: { title: 'Scan String Byte', syntax: '[repe|repne] scasb', summary: 'Compares AL with byte at [RDI], updates flags, advances RDI.', flags: 'OF SF ZF AF CF PF', encoding: 'AE / F3 AE' },
  bswap: { title: 'Byte Swap', syntax: 'bswap r32/r64', summary: 'Reverses byte order (little-endian ↔ big-endian).', flags: 'None', encoding: '0F C8+rd' },
  popcnt: { title: 'Population Count', syntax: 'popcnt dst, src', summary: 'Counts number of set (1) bits in src and writes count to dst.', flags: 'ZF (others cleared)', encoding: 'F3 0F B8 /r' },
  cmpxchg: { title: 'Compare and Exchange', syntax: 'cmpxchg dst, src', summary: 'If accumulator == dst, sets dst = src (ZF=1); else acc = dst (ZF=0).', flags: 'OF SF ZF AF CF PF', encoding: '0F B0/B1 /r' },
  movaps: { title: 'Move Aligned Packed Singles', syntax: 'movaps xmm, xmm/m128', summary: 'Copies 128-bit vector (4 × float32) between XMM registers or memory.', flags: 'None', encoding: '0F 28/29 /r' },
  movups: { title: 'Move Unaligned Packed Singles', syntax: 'movups xmm, xmm/m128', summary: 'Unaligned copy of 128-bit vector (4 × float32).', flags: 'None', encoding: '0F 10/11 /r' },
  movdqa: { title: 'Move Aligned Double Quadword', syntax: 'movdqa xmm, xmm/m128', summary: 'Copies 128-bit integer vector between XMM registers or memory.', flags: 'None', encoding: '66 0F 6F/7F /r' },
  movdqu: { title: 'Move Unaligned Double Quadword', syntax: 'movdqu xmm, xmm/m128', summary: 'Unaligned 128-bit integer vector copy.', flags: 'None', encoding: 'F3 0F 6F/7F /r' },
  movq: { title: 'Move Quadword (XMM)', syntax: 'movq dst, src', summary: 'Copies lower 64 bits between XMM and GP register or memory.', flags: 'None', encoding: '66 0F 6E/7E /r' },
  addps: { title: 'Add Packed Singles (4×f32)', syntax: 'addps xmm1, xmm2/m128', summary: 'Adds 4 parallel IEEE-754 single-precision floats lane by lane.', flags: 'None', encoding: '0F 58 /r' },
  subps: { title: 'Sub Packed Singles (4×f32)', syntax: 'subps xmm1, xmm2/m128', summary: 'Subtracts 4 parallel IEEE-754 single-precision floats lane by lane.', flags: 'None', encoding: '0F 5C /r' },
  mulps: { title: 'Mul Packed Singles (4×f32)', syntax: 'mulps xmm1, xmm2/m128', summary: 'Multiplies 4 parallel IEEE-754 single-precision floats lane by lane.', flags: 'None', encoding: '0F 59 /r' },
  divps: { title: 'Div Packed Singles (4×f32)', syntax: 'divps xmm1, xmm2/m128', summary: 'Divides 4 parallel IEEE-754 single-precision floats lane by lane.', flags: 'None', encoding: '0F 5E /r' },
  movsd: { title: 'Move Scalar Double / String Dword', syntax: 'movsd xmm1, xmm2/m64', summary: 'With operands: copies low 64-bit float64. Alone: string copy dword.', flags: 'None', encoding: 'F2 0F 10/11 /r | A5' },
  addsd: { title: 'Add Scalar Double (f64)', syntax: 'addsd xmm1, xmm2/m64', summary: 'Adds low 64-bit IEEE-754 double-precision float lanes.', flags: 'None', encoding: 'F2 0F 58 /r' },
  subsd: { title: 'Sub Scalar Double (f64)', syntax: 'subsd xmm1, xmm2/m64', summary: 'Subtracts low 64-bit IEEE-754 double-precision float lanes.', flags: 'None', encoding: 'F2 0F 5C /r' },
  mulsd: { title: 'Mul Scalar Double (f64)', syntax: 'mulsd xmm1, xmm2/m64', summary: 'Multiplies low 64-bit IEEE-754 double-precision float lanes.', flags: 'None', encoding: 'F2 0F 59 /r' },
  divsd: { title: 'Div Scalar Double (f64)', syntax: 'divsd xmm1, xmm2/m64', summary: 'Divides low 64-bit IEEE-754 double-precision float lanes.', flags: 'None', encoding: 'F2 0F 5E /r' },
  pxor: { title: 'Packed Bitwise XOR', syntax: 'pxor xmm1, xmm2/m128', summary: 'Computes 128-bit bitwise XOR across all lanes.', flags: 'None', encoding: '66 0F EF /r' },
  xorps: { title: 'Bitwise XOR Packed Singles', syntax: 'xorps xmm1, xmm2/m128', summary: '128-bit XOR; xorps xmm0, xmm0 clears a vector register.', flags: 'None', encoding: '0F 57 /r' },
  por: { title: 'Packed Bitwise OR', syntax: 'por xmm1, xmm2/m128', summary: 'Computes 128-bit bitwise OR across all lanes.', flags: 'None', encoding: '66 0F EB /r' },
  pand: { title: 'Packed Bitwise AND', syntax: 'pand xmm1, xmm2/m128', summary: 'Computes 128-bit bitwise AND across all lanes.', flags: 'None', encoding: '66 0F DB /r' },
  movss: { title: 'Move Scalar Single (f32)', syntax: 'movss xmm1, xmm2/m32', summary: 'Moves low 32-bit float32 lane between XMM registers or memory.', flags: 'None', encoding: 'F3 0F 10/11 /r' },
  addss: { title: 'Add Scalar Single (f32)', syntax: 'addss xmm1, xmm2/m32', summary: 'Adds low 32-bit IEEE-754 float32 lanes.', flags: 'None', encoding: 'F3 0F 58 /r' },
  subss: { title: 'Sub Scalar Single (f32)', syntax: 'subss xmm1, xmm2/m32', summary: 'Subtracts low 32-bit IEEE-754 float32 lanes.', flags: 'None', encoding: 'F3 0F 5C /r' },
  mulss: { title: 'Mul Scalar Single (f32)', syntax: 'mulss xmm1, xmm2/m32', summary: 'Multiplies low 32-bit IEEE-754 float32 lanes.', flags: 'None', encoding: 'F3 0F 59 /r' },
  divss: { title: 'Div Scalar Single (f32)', syntax: 'divss xmm1, xmm2/m32', summary: 'Divides low 32-bit IEEE-754 float32 lanes.', flags: 'None', encoding: 'F3 0F 5E /r' },
  comiss: { title: 'Compare Scalar Single', syntax: 'comiss xmm1, xmm2/m32', summary: 'Compares low f32 lanes and sets ZF/PF/CF (OF=AF=SF=0).', flags: 'ZF PF CF', encoding: '0F 2F /r' },
  ucomiss: { title: 'Unordered Compare Scalar Single', syntax: 'ucomiss xmm1, xmm2/m32', summary: 'Quiet comparison of low f32 lanes updating ZF/PF/CF.', flags: 'ZF PF CF', encoding: '0F 2E /r' },
  comisd: { title: 'Compare Scalar Double', syntax: 'comisd xmm1, xmm2/m64', summary: 'Compares low f64 lanes and sets ZF/PF/CF (NaN sets all 3).', flags: 'ZF PF CF', encoding: '66 0F 2F /r' },
  ucomisd: { title: 'Unordered Compare Scalar Double', syntax: 'ucomisd xmm1, xmm2/m64', summary: 'Quiet comparison of low f64 lanes updating ZF/PF/CF.', flags: 'ZF PF CF', encoding: '66 0F 2E /r' },
  cmpps: { title: 'Compare Packed Singles', syntax: 'cmpps xmm1, xmm2, imm8', summary: 'Compares 4×f32 lanes (imm8: 0=eq, 1=lt, 2=le, 3=unord, 4=neq, 5=nlt, 6=nle).', flags: 'None', encoding: '0F C2 /r ib' },
  shufps: { title: 'Shuffle Packed Singles', syntax: 'shufps xmm1, xmm2, imm8', summary: 'Selects 2 lanes from xmm1 and 2 from xmm2 using 2-bit imm8 selectors.', flags: 'None', encoding: '0F C6 /r ib' },
  sqrtps: { title: 'Square Root Packed Singles', syntax: 'sqrtps xmm1, xmm2/m128', summary: 'Computes IEEE-754 sqrt across all 4 float32 lanes.', flags: 'None', encoding: '0F 51 /r' },
  sqrtsd: { title: 'Square Root Scalar Double', syntax: 'sqrtsd xmm1, xmm2/m64', summary: 'Computes IEEE-754 sqrt on low float64 lane.', flags: 'None', encoding: 'F2 0F 51 /r' },
  cvtsi2sd: { title: 'Convert Int to Scalar Double', syntax: 'cvtsi2sd xmm1, r64/m64', summary: 'Converts signed integer in src to IEEE-754 float64 in low lane.', flags: 'None', encoding: 'F2 REX.W 0F 2A /r' },
  cvttsd2si: { title: 'Convert Scalar Double to Int (Trunc)', syntax: 'cvttsd2si r64, xmm/m64', summary: 'Truncates low float64 lane to signed integer.', flags: 'None', encoding: 'F2 REX.W 0F 2C /r' },
  vmovaps: { title: 'AVX Move Aligned Packed Singles', syntax: 'vmovaps ymm1, ymm2/m256', summary: 'Copies 256-bit vector (8×f32) across YMM registers or memory.', flags: 'None', encoding: 'VEX.256.0F 28/29 /r' },
  vaddps: { title: 'AVX Add Packed Singles (8×f32)', syntax: 'vaddps ymm1, ymm2, ymm3', summary: '3-operand 256-bit vector float32 addition.', flags: 'None', encoding: 'VEX.NDS.256.0F 58 /r' },
  vsubps: { title: 'AVX Sub Packed Singles (8×f32)', syntax: 'vsubps ymm1, ymm2, ymm3', summary: '3-operand 256-bit vector float32 subtraction.', flags: 'None', encoding: 'VEX.NDS.256.0F 5C /r' },
  vmulps: { title: 'AVX Mul Packed Singles (8×f32)', syntax: 'vmulps ymm1, ymm2, ymm3', summary: '3-operand 256-bit vector float32 multiplication.', flags: 'None', encoding: 'VEX.NDS.256.0F 59 /r' },
  vdivps: { title: 'AVX Div Packed Singles (8×f32)', syntax: 'vdivps ymm1, ymm2, ymm3', summary: '3-operand 256-bit vector float32 division.', flags: 'None', encoding: 'VEX.NDS.256.0F 5E /r' },
  vpxor: { title: 'AVX Packed XOR (256-bit)', syntax: 'vpxor ymm1, ymm2, ymm3', summary: '3-operand 256-bit bitwise XOR across both 128-bit lanes.', flags: 'None', encoding: 'VEX.NDS.256.66.0F EF /r' },
};

export function getOpcodeDoc(mnemonic: string): OpcodeDoc | null {
  const m = mnemonic.toLowerCase();
  if (OPCODE_DOCS[m]) return OPCODE_DOCS[m];
  if (m.startsWith('j') && m.length >= 2) {
    return {
      title: `Conditional Jump (${m.toUpperCase()})`,
      syntax: `${m} target`,
      summary: `Jumps to target when condition "${m.slice(1).toUpperCase()}" holds based on RFLAGS.`,
      flags: 'Reads CF/ZF/SF/OF/PF',
      encoding: '7x cb / 0F 8x cd',
    };
  }
  if (m.startsWith('cmov')) {
    return {
      title: `Conditional Move (${m.toUpperCase()})`,
      syntax: `${m} dst, src`,
      summary: `Copies src to dst only when condition "${m.slice(4).toUpperCase()}" is true.`,
      flags: 'Reads RFLAGS',
      encoding: '0F 4x /r',
    };
  }
  if (m.startsWith('set')) {
    return {
      title: `Set Byte on Condition (${m.toUpperCase()})`,
      syntax: `${m} dst8`,
      summary: `Sets dst8 to 1 if condition "${m.slice(3).toUpperCase()}" holds, else 0.`,
      flags: 'Reads RFLAGS',
      encoding: '0F 9x /0',
    };
  }
  return null;
}
