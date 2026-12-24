import assert from 'node:assert/strict';
import { assembleProgram } from '../src/engine/assembler';
import { X64Emulator } from '../src/engine/emulator';
import { getMnemonicSupport, extractLineMnemonic } from '../src/engine/supportMatrix';
import { buildCallGraph } from '../src/engine/callGraph';
import {
  buildRspPacket,
  computeRspChecksum,
  escapeRspData,
  extractRspPayload,
  GDB_TARGET_XML,
  GDB_X86_64_REGS,
  handleGdbServerCommand,
  parseX86_64GdbRegs,
  verifyRspPacket,
} from '../src/engine/gdbRemote';

function runAsm(code: string, includes?: Record<string, string>) {
  const prog = assembleProgram(code, 'nasm', includes);
  if (!prog.ok) {
    throw new Error(`Assembly failed: ${prog.diagnostics.map((d) => `L${d.line}: ${d.message}`).join(' | ')}`);
  }
  const emu = new X64Emulator();
  emu.loadProgram(prog, '', '');
  emu.run(new Set(), 10000);
  const snap = emu.getSnapshot();
  if (snap.lastError || snap.lastFault) {
    throw new Error(`Runtime error: ${snap.lastError ?? snap.lastFault}`);
  }
  return { prog, emu, snap };
}

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`PASS  ${name}`);
}

test('rol / ror (32-bit and 64-bit, CF & OF)', () => {
  const { snap } = runAsm(`
    global _start
    section .text
    _start:
      mov eax, 0x80000001
      rol eax, 1        ; 0x00000003, CF=1, OF=1
      mov ebx, eax
      mov ecx, 0x80000001
      ror ecx, 1        ; 0xC0000000, CF=1, OF=0
      mov rdx, 0x123456789ABCDEF0
      rol rdx, 8        ; 0x3456789ABCDEF012
      mov r8, rdx
      ror r8, 8         ; 0x123456789ABCDEF0
      mov rax, 60
      xor rdi, rdi
      syscall
  `);
  assert.equal(snap.regs.rbx, 0x00000003n);
  assert.equal(snap.regs.rcx, 0xc0000000n);
  assert.equal(snap.regs.rdx, 0x3456789abcdef012n);
  assert.equal(snap.regs.r8, 0x123456789abcdef0n);
});

test('rcl / rcr through carry flag', () => {
  const { snap } = runAsm(`
    global _start
    section .text
    _start:
      mov eax, 0x80000000
      rol eax, 1        ; eax=1, sets CF=1
      mov ebx, 0
      rcl ebx, 1        ; pulls CF=1 into bit 0 -> ebx=1, CF=0
      mov ecx, 1
      rcr ecx, 1        ; pushes LSB=1 into CF -> ecx=0, CF=1
      mov edx, 0
      rcr edx, 1        ; pulls CF=1 into MSB -> edx=0x80000000
      mov rax, 60
      xor rdi, rdi
      syscall
  `);
  assert.equal(snap.regs.rbx, 1n);
  assert.equal(snap.regs.rcx, 0n);
  assert.equal(snap.regs.rdx, 0x80000000n);
});

test('bswap / popcnt / tzcnt / lzcnt', () => {
  const { snap } = runAsm(`
    global _start
    section .text
    _start:
      mov eax, 0x11223344
      bswap eax         ; 0x44332211
      mov rbx, 0x0102030405060708
      bswap rbx         ; 0x0807060504030201
      mov rcx, 0xF0F0   ; 8 set bits
      popcnt r8, rcx
      mov rcx, 0x1000   ; 12 trailing zeros
      tzcnt r9, rcx
      mov rcx, 0        ; 64 trailing zeros (64-bit)
      tzcnt r10, rcx
      mov ecx, 0x00800000 ; 8 leading zeros in 32-bit
      lzcnt r11d, ecx
      mov r12, 0
      lzcnt r13, r12    ; 64 leading zeros
      mov rax, 60
      xor rdi, rdi
      syscall
  `);
  assert.equal(snap.regs.rax, 60n);
  assert.equal(snap.regs.rbx, 0x0807060504030201n);
  assert.equal(snap.regs.r8, 8n);
  assert.equal(snap.regs.r9, 12n);
  assert.equal(snap.regs.r10, 64n);
  assert.equal(snap.regs.r11, 8n);
  assert.equal(snap.regs.r13, 64n);
});

test('xchg and cmov* variants', () => {
  const { snap } = runAsm(`
    global _start
    section .text
    _start:
      mov rax, 111
      mov rbx, 222
      xchg rax, rbx     ; rax=222, rbx=111
      mov rcx, 10
      mov rdx, 20
      cmp rcx, rdx      ; CF=1, ZF=0, SF=1, OF=0 -> l/b/ne/nc(false)/g(false)
      mov r8, 0
      mov r9, 77
      cmovl r8, r9      ; taken -> 77
      mov r10, 0
      cmovg r10, r9     ; not taken -> 0
      mov r11, 0
      cmovb r11, r9     ; taken -> 77
      mov r12, 0
      cmovae r12, r9    ; not taken -> 0
      mov r13, 0
      cmovne r13, r9    ; taken -> 77
      mov r14, 0
      cmovz r14, r9     ; not taken -> 0
      mov r15, 0
      cmovs r15, r9     ; taken -> 77
      mov rsi, rax      ; save 222
      mov rdi, rbx      ; save 111
      mov rax, 60
      syscall
  `);
  assert.equal(snap.regs.rsi, 222n);
  assert.equal(snap.regs.rdi, 111n);
  assert.equal(snap.regs.r8, 77n);
  assert.equal(snap.regs.r10, 0n);
  assert.equal(snap.regs.r11, 77n);
  assert.equal(snap.regs.r12, 0n);
  assert.equal(snap.regs.r13, 77n);
  assert.equal(snap.regs.r14, 0n);
  assert.equal(snap.regs.r15, 77n);
});

test('packed integer SIMD: paddd, psubd, pcmpeqd', () => {
  const { snap } = runAsm(`
    global _start
    section .data
      vecA dd 10, 20, 30, 0xFFFFFFFF
      vecB dd 5,  20, 12, 1
    section .text
    _start:
      movdqu xmm0, [vecA]
      movdqu xmm1, [vecB]
      movdqu xmm2, xmm0
      paddd xmm2, xmm1   ; [15, 40, 42, 0]
      movdqu xmm3, xmm0
      psubd xmm3, xmm1   ; [5, 0, 18, 0xFFFFFFFE]
      movdqu xmm4, xmm0
      pcmpeqd xmm4, xmm1 ; [0, 0xFFFFFFFF, 0, 0]
      mov rax, 60
      xor rdi, rdi
      syscall
  `);
  assert.equal(snap.xmm[2][0] & 0xffffffffn, 15n);
  assert.equal((snap.xmm[2][0] >> 32n) & 0xffffffffn, 40n);
  assert.equal(snap.xmm[2][1] & 0xffffffffn, 42n);
  assert.equal((snap.xmm[2][1] >> 32n) & 0xffffffffn, 0n);

  assert.equal(snap.xmm[3][0] & 0xffffffffn, 5n);
  assert.equal((snap.xmm[3][0] >> 32n) & 0xffffffffn, 0n);
  assert.equal(snap.xmm[3][1] & 0xffffffffn, 18n);
  assert.equal((snap.xmm[3][1] >> 32n) & 0xffffffffn, 0xfffffffen);

  assert.equal(snap.xmm[4][0] & 0xffffffffn, 0n);
  assert.equal((snap.xmm[4][0] >> 32n) & 0xffffffffn, 0xffffffffn);
  assert.equal(snap.xmm[4][1] & 0xffffffffn, 0n);
  assert.equal((snap.xmm[4][1] >> 32n) & 0xffffffffn, 0n);
});

test('supportMatrix emulated vs native-only indicator', () => {
  assert.equal(getMnemonicSupport('rol').status, 'emulated');
  assert.equal(getMnemonicSupport('tzcnt').status, 'emulated');
  assert.equal(getMnemonicSupport('paddd').status, 'emulated');
  assert.equal(getMnemonicSupport('cmovnc').status, 'emulated');
  assert.equal(getMnemonicSupport('cpuid').status, 'native-only');
  assert.equal(getMnemonicSupport('rdtsc').status, 'native-only');
  assert.equal(extractLineMnemonic('  lbl: rol eax, 1 ; comment'), 'rol');
  assert.equal(extractLineMnemonic('  rep movsb'), 'movsb');
  assert.equal(extractLineMnemonic('msg db "hi", 0'), null);
});

test('Call Graph: recursion, mutual recursion, indirect, unused', () => {
  const prog = assembleProgram(`
    global _start
    section .text
    _start:
      call fact
      call ping
      call rax
      mov rax, 60
      xor rdi, rdi
      syscall
    fact:
      call fact
      ret
    ping:
      call pong
      ret
    pong:
      call ping
      ret
    dead_fn:
      nop
      ret
  `, 'nasm');
  assert.equal(prog.ok, true);
  const cg = buildCallGraph(prog, null);
  assert.equal(cg.indirectCalls, 1);
  assert.equal(cg.unreachableCount, 1);
  assert.equal(cg.cycles.length, 2); // fact self-cycle + {ping, pong}
  assert.ok(cg.nodes.find((n) => n.name === 'dead_fn')?.isUnreachable);
  assert.ok(cg.nodes.find((n) => n.name === 'fact')?.isRecursive);
  assert.ok(cg.nodes.find((n) => n.name === 'ping')?.isRecursive);
  assert.ok(cg.nodes.find((n) => n.name === 'pong')?.isRecursive);
});

test('Multi-file linker: %include + extern/global resolution + section map', () => {
  const includes = {
    'lib/defs.inc': '%define ANSWER 42\n',
    'math.asm': `
      global add_two
      section .text
      add_two:
        mov rax, rdi
        add rax, rsi
        ret
    `,
  };
  const mainSrc = `
    %include "defs.inc"
    global _start
    extern add_two, missing_fn
    section .rodata
      banner db "hi", 0
    section .data
      val dq 10
    section .bss
      buf resb 64
    section .text
    _start:
      mov rdi, ANSWER
      mov rsi, [val]
      call add_two
      mov rbx, rax
      mov rax, 60
      xor rdi, rdi
      syscall
  `;
  const prog = assembleProgram(mainSrc, 'nasm', includes);
  assert.equal(prog.ok, true, prog.diagnostics.map((d) => d.message).join('; '));
  assert.ok(prog.linker);
  assert.ok(prog.linker!.resolvedExterns.includes('add_two'));
  assert.ok(prog.linker!.unresolvedExterns.includes('missing_fn'));
  assert.equal(prog.linker!.rodataSize, 3);
  assert.equal(prog.linker!.sections.find((s) => s.name === '.bss')?.size, 64);
  assert.equal(prog.linker!.includedFiles.length, 2);

  const emu = new X64Emulator();
  emu.loadProgram(prog, '', '');
  emu.run(new Set(), 1000);
  assert.equal(emu.getSnapshot().regs.rbx, 52n);
});

test('GDB RSP handler safety & register layout size matches target.xml', () => {
  const { prog, emu } = runAsm(`
    global _start
    section .text
    _start:
      mov rax, 0x1234
      nop
  `);
  const gReply = handleGdbServerCommand('g', emu, prog, new Set(), {});
  // 17 * 8 bytes + 7 * 4 bytes = 164 bytes = 328 hex chars
  assert.equal(GDB_X86_64_REGS.length, 24);
  assert.equal(gReply.length, 328);
  assert.equal(handleGdbServerCommand('qAttached:1', emu, prog, new Set(), {}), '1');
  assert.equal(handleGdbServerCommand('qOffsets', emu, prog, new Set(), {}), 'Text=0;Data=0;Bss=0');
  assert.equal(handleGdbServerCommand('qSymbol::', emu, prog, new Set(), {}), 'OK');
  assert.equal(handleGdbServerCommand('mINVALID,10', emu, prog, new Set(), {}), 'E01');
  assert.equal(handleGdbServerCommand('Mxyz:aa', emu, prog, new Set(), {}), 'E01');
  assert.equal(handleGdbServerCommand('Z0,xyz,1', emu, prog, new Set(), {}), 'E01');
  assert.equal(handleGdbServerCommand('pZZ', emu, prog, new Set(), {}), '');
  assert.equal(handleGdbServerCommand('p18', emu, prog, new Set(), {}), ''); // index 24 out of range
  assert.equal(handleGdbServerCommand('p10;thread:1', emu, prog, new Set(), {}).length, 16); // rip
  assert.equal(handleGdbServerCommand('p11', emu, prog, new Set(), {}).length, 8); // eflags (32-bit)
});

test('GDB RSP framing: escaping, checksum, ACK stripping, RLE, and handshake queries', () => {
  // Reserved byte escaping: '$', '#', '}', '*'
  const special = 'a$b#c}d*e';
  assert.equal(escapeRspData(special), 'a}\x04b}\x03c}\x5dd}\x0ae');
  const pkt = buildRspPacket(special);
  const verified = verifyRspPacket(pkt);
  assert.equal(verified.valid, true);
  assert.equal(verified.checksumOk, true);
  // Single-pass wire decoder must preserve literal '*' without triggering RLE
  assert.equal(verified.payload, special);
  assert.equal(extractRspPayload(pkt), special);

  // Leading ACK/NACK stripping & first-'#' matching (concatenated packets)
  const okPkt = buildRspPacket('OK');
  const s05Pkt = buildRspPacket('S05');
  assert.equal(extractRspPayload(`+++-${okPkt}${s05Pkt}`), 'OK');
  assert.equal(verifyRspPacket(`+${okPkt}`).valid, true);

  // Corrupt checksum detection
  const badPkt = `${okPkt.slice(0, -2)}ff`;
  assert.equal(verifyRspPacket(badPkt).checksumOk, false);
  assert.equal(extractRspPayload(badPkt), '');

  // Empty packet `$#00`
  assert.equal(buildRspPacket(''), '$#00');
  assert.equal(verifyRspPacket('$#00').valid, true);
  assert.equal(extractRspPayload('$#00'), '');

  // RLE expansion: `0*~` => 1 + (126 - 29) = 98 zeros
  const rleRaw = '0*~';
  const rlePkt = `$${rleRaw}#${computeRspChecksum(rleRaw)}`;
  assert.equal(extractRspPayload(rlePkt), '0'.repeat(98));

  // parseX86_64GdbRegs with wire RLE + 32-bit eflags/segments
  // rax=1 (0100000000000000), rbx..r15+rip = 256 zeros via RLE ('0*~' = 98, '0*~' = 98, '0*[' = 63 => 259, let's be exact: 256 = 98 + 98 + 60)
  // '0' + '~'(126-29=97) => 98; '0' + 'X'(88-29=59) => 60
  const rle256 = '0*~0*~0*X';
  assert.equal(extractRspPayload(`$${rle256}#${computeRspChecksum(rle256)}`).length, 256);
  const gPayload =
    '01' +
    '0'.repeat(14) + // rax
    rle256 + // rbx..rip (16 * 16 = 256 hex chars)
    '02020000' + // eflags
    '33000000' + // cs
    '2b000000'; // ss
  const parsed = parseX86_64GdbRegs(gPayload);
  assert.equal(parsed.rax, '0x0000000000000001');
  assert.equal(parsed.rip, '0x0000000000000000');
  assert.equal(parsed.eflags, '0x00000202');
  assert.equal(parsed.cs, '0x00000033');
  assert.equal(parsed.ss, '0x0000002b');

  // Handshake / query / register / memory / step / continue packets on a live (non-exited) program
  const prog = assembleProgram(`
    global _start
    section .text
    _start:
      mov rax, 0x10
      nop
      nop
      mov rax, 60
      xor rdi, rdi
      syscall
  `, 'nasm');
  assert.equal(prog.ok, true);
  const emu = new X64Emulator();
  emu.loadProgram(prog, '', '');

  assert.equal(
    handleGdbServerCommand('qSupported:multiprocess+;qRelocInsn+', emu, prog, new Set(), {}),
    'PacketSize=4000;QStartNoAckMode+;qXfer:features:read+',
  );
  assert.equal(handleGdbServerCommand('QStartNoAckMode', emu, prog, new Set(), {}), 'OK');
  assert.equal(handleGdbServerCommand('qUnknownFoo', emu, prog, new Set(), {}), '');
  assert.equal(handleGdbServerCommand('qTStatus', emu, prog, new Set(), {}), '');
  assert.equal(handleGdbServerCommand('qTfV', emu, prog, new Set(), {}), 'l');
  assert.equal(handleGdbServerCommand('QNonStop:0', emu, prog, new Set(), {}), 'OK');

  // qXfer:features:read:target.xml chunking
  const xmlAll = handleGdbServerCommand('qXfer:features:read:target.xml:0,fff', emu, prog, new Set(), {});
  assert.equal(xmlAll, `l${GDB_TARGET_XML}`);
  const xmlPart1 = handleGdbServerCommand('qXfer:features:read:target.xml:0,20', emu, prog, new Set(), {});
  assert.ok(xmlPart1.startsWith('m') && xmlPart1.length === 1 + 0x20);
  const xmlEnd = handleGdbServerCommand('qXfer:features:read:target.xml:fff,10', emu, prog, new Set(), {});
  assert.equal(xmlEnd, 'l');
  assert.equal(handleGdbServerCommand('qXfer:features:read:other.xml:0,ff', emu, prog, new Set(), {}), 'E00');

  // P packet with ;thread:1 suffix and strict hex validation
  assert.equal(handleGdbServerCommand('P0=4200000000000000;thread:1', emu, prog, new Set(), {}), 'OK');
  assert.equal(emu.getSnapshot().regs.rax, 0x42n);
  assert.equal(handleGdbServerCommand('P0=zzzz;thread:1', emu, prog, new Set(), {}), 'E01');
  assert.equal(handleGdbServerCommand('P0=123', emu, prog, new Set(), {}), 'E01');

  // G packet validation
  assert.equal(handleGdbServerCommand('Gnothex', emu, prog, new Set(), {}), 'E01');
  const gReply = handleGdbServerCommand('g', emu, prog, new Set(), {});
  assert.equal(gReply.length, 328);
  assert.equal(handleGdbServerCommand(`G${gReply};thread:1`, emu, prog, new Set(), {}), 'OK');

  // M packet length validation & m packet zero-length + real round-trip
  const firstAddr = prog.instructions[0].address;
  const addrHex = firstAddr.toString(16);
  assert.equal(handleGdbServerCommand(`m${addrHex},0`, emu, prog, new Set(), {}), '');
  assert.equal(handleGdbServerCommand(`M${addrHex},0:`, emu, prog, new Set(), {}), 'OK');
  assert.equal(handleGdbServerCommand(`M${addrHex},2:90`, emu, prog, new Set(), {}), 'E01');
  assert.equal(handleGdbServerCommand(`M${addrHex},1:90`, emu, prog, new Set(), {}), 'OK');
  assert.equal(handleGdbServerCommand(`m${addrHex},1`, emu, prog, new Set(), {}), '90');

  // s<addr>, S<sig>;<addr>, and c<addr>
  assert.equal(handleGdbServerCommand(`s${addrHex}`, emu, prog, new Set(), {}), 'S05');
  assert.equal(handleGdbServerCommand(`S05;${addrHex}`, emu, prog, new Set(), {}), 'S05');
  assert.equal(handleGdbServerCommand(`c${addrHex}`, emu, prog, new Set(), {}), 'W00');
  assert.equal(handleGdbServerCommand('D;1', emu, prog, new Set(), {}), 'OK');
});

console.log(`\nALL ${passed} TESTS PASSED`);
