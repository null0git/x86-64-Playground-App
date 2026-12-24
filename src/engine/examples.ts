import { ExampleProgram } from './types';

export const EXAMPLE_PROGRAMS: ExampleProgram[] = [
  {
    id: 'hello-nasm',
    title: 'Hello World (Linux Syscalls)',
    category: 'Basics',
    dialect: 'nasm',
    args: '',
    description: 'Writes a greeting to stdout using Linux sys_write (1) and exits cleanly with sys_exit (60).',
    code: `section .data
    msg     db "Hello from x86-64 Playground!", 10
    msg_len equ $ - msg

section .text
    global _start

_start:
    ; sys_write(stdout=1, buf=msg, count=msg_len)
    mov     rax, 1
    mov     rdi, 1
    lea     rsi, [rel msg]
    mov     rdx, msg_len
    syscall

    ; sys_exit(code=0)
    mov     rax, 60
    xor     rdi, rdi
    syscall
`,
  },
  {
    id: 'fibonacci-nasm',
    title: 'Fibonacci Sequence & Loop',
    category: 'Algorithms',
    dialect: 'nasm',
    args: '',
    description: 'Computes the first 12 Fibonacci numbers in registers and stores them sequentially on the stack.',
    code: `section .data
    banner  db "Computing Fibonacci numbers...", 10
    b_len   equ $ - banner

section .text
    global _start

_start:
    ; Print banner
    mov     rax, 1
    mov     rdi, 1
    lea     rsi, [rel banner]
    mov     rdx, b_len
    syscall

    ; Initialize sequence F(0)=0, F(1)=1
    xor     rax, rax        ; current = 0
    mov     rbx, 1          ; next = 1
    mov     rcx, 12         ; loop count

.fib_loop:
    push    rax             ; push F(n) onto stack for inspection
    mov     rdx, rax
    add     rdx, rbx        ; rdx = F(n) + F(n+1)
    mov     rax, rbx        ; current = next
    mov     rbx, rdx        ; next = sum
    dec     rcx
    jnz     .fib_loop

    ; Pop last value F(11) into rdi as exit code (89)
    pop     rdi
    mov     rax, 60
    syscall
`,
  },
  {
    id: 'factorial-rec',
    title: 'Recursive Factorial (Stack Frames)',
    category: 'Functions',
    dialect: 'nasm',
    args: '',
    description: 'Demonstrates System V AMD64 calling convention, RBP stack frames, and recursive call/ret unwinding.',
    code: `section .text
    global _start

_start:
    mov     rdi, 6          ; compute 6! = 720 (0x2d0)
    call    factorial
    mov     rbx, rax        ; preserve result in RBX for inspection

    ; exit with status 0
    mov     rax, 60
    xor     rdi, rdi
    syscall

; uint64_t factorial(uint64_t n)
factorial:
    push    rbp
    mov     rbp, rsp
    cmp     rdi, 1
    jle     .base_case

    push    rdi             ; save current n
    dec     rdi
    call    factorial
    pop     rdi             ; restore n
    imul    rax, rdi        ; rax = n * factorial(n - 1)
    jmp     .done

.base_case:
    mov     rax, 1

.done:
    pop     rbp
    ret
`,
  },
  {
    id: 'cli-args-nasm',
    title: 'Inspect CLI Arguments (argc/argv)',
    category: 'System V ABI',
    dialect: 'nasm',
    args: 'hello x64 offline',
    description: 'Reads argc and argv pointers from the initial Linux process stack frame at _start.',
    code: `section .data
    sep     db " | "
    nl      db 10

section .text
    global _start

_start:
    mov     r12, [rsp]      ; r12 = argc
    lea     r13, [rsp + 8]  ; r13 = &argv[0]
    xor     r14, r14        ; i = 0

.arg_loop:
    cmp     r14, r12
    jge     .exit

    mov     rsi, [r13 + r14*8]  ; rsi = argv[i]
    call    print_cstr

    inc     r14
    cmp     r14, r12
    jge     .newline

    ; print separator " | "
    mov     rax, 1
    mov     rdi, 1
    lea     rsi, [rel sep]
    mov     rdx, 3
    syscall
    jmp     .arg_loop

.newline:
    mov     rax, 1
    mov     rdi, 1
    lea     rsi, [rel nl]
    mov     rdx, 1
    syscall

.exit:
    mov     rax, 60
    mov     rdi, r12        ; return argc as exit code
    syscall

print_cstr:
    mov     rcx, rsi
    xor     rdx, rdx
.len_loop:
    cmp     byte [rcx + rdx], 0
    je      .write
    inc     rdx
    jmp     .len_loop
.write:
    mov     rax, 1
    mov     rdi, 1
    syscall
    ret
`,
  },
  {
    id: 'gas-att-hello',
    title: 'Hello World (GAS AT&T Syntax)',
    category: 'Dialects',
    dialect: 'gas-att',
    args: '',
    description: 'Standard GNU Assembler AT&T syntax with %register prefixes, $immediates, and source-to-destination order.',
    code: `.section .data
msg:
    .ascii "Hello from GNU Assembler (AT&T)!\\n"
    .equ msg_len, 33

.section .text
.globl _start

_start:
    movq    $1, %rax
    movq    $1, %rdi
    leaq    msg(%rip), %rsi
    movq    $msg_len, %rdx
    syscall

    movq    $60, %rax
    xorq    %rdi, %rdi
    syscall
`,
  },
  {
    id: 'fasm-reverse',
    title: 'In-Place String Reverse (FASM)',
    category: 'Memory',
    dialect: 'fasm',
    args: '',
    description: 'Reverses a string directly in the .data segment using two pointers and prints before/after output.',
    code: `format ELF64 executable 3
entry _start

segment readable writeable
    text    db "dlroW 46x olleH", 10
    len     equ 15

segment readable executable
_start:
    ; Print original string
    mov     rax, 1
    mov     rdi, 1
    lea     rsi, [rel text]
    mov     rdx, len + 1
    syscall

    ; Reverse in-place (excluding newline)
    lea     r8, [rel text]
    lea     r9, [rel text + len - 1]

.swap_loop:
    cmp     r8, r9
    jge     .done_swap
    mov     al, [r8]
    mov     bl, [r9]
    mov     [r8], bl
    mov     [r9], al
    inc     r8
    dec     r9
    jmp     .swap_loop

.done_swap:
    ; Print reversed string
    mov     rax, 1
    mov     rdi, 1
    lea     rsi, [rel text]
    mov     rdx, len + 1
    syscall

    mov     rax, 60
    xor     rdi, rdi
    syscall
`,
  },
  {
    id: 'stdin-echo',
    title: 'Interactive Echo (sys_read / stdin)',
    category: 'Syscalls',
    dialect: 'nasm',
    args: '',
    stdin: 'Offline x86-64 input works!\n',
    description: 'Reads up to 64 bytes from stdin into a .bss buffer and echoes them back to stdout.',
    code: `section .bss
    buf     resb 64

section .data
    prefix  db "You typed: "
    p_len   equ $ - prefix

section .text
    global _start

_start:
    ; sys_read(stdin=0, buf=buf, count=64)
    mov     rax, 0
    mov     rdi, 0
    lea     rsi, [rel buf]
    mov     rdx, 64
    syscall
    mov     r12, rax        ; bytes read

    ; print prefix
    mov     rax, 1
    mov     rdi, 1
    lea     rsi, [rel prefix]
    mov     rdx, p_len
    syscall

    ; echo buffer back to stdout
    mov     rax, 1
    mov     rdi, 1
    lea     rsi, [rel buf]
    mov     rdx, r12
    syscall

    mov     rax, 60
    xor     rdi, rdi
    syscall
`,
  },
  {
    id: 'gas-intel-flags',
    title: 'ALU Flags & Bitwise Lab (GAS Intel)',
    category: 'Dialects',
    dialect: 'gas-intel',
    args: '',
    description: 'Exercises CF, ZF, SF, OF, and PF flags with shifts, masks, and signed/unsigned comparisons.',
    code: `.intel_syntax noprefix
.section .text
.globl _start

_start:
    mov     rax, 0x00FF
    shl     rax, 4          ; 0x0FF0
    or      rax, 0x000A     ; 0x0FFA
    and     rax, 0x0FFF

    mov     rbx, 0xFFFFFFFFFFFFFFFF
    add     rbx, 1          ; wraps to 0, sets CF=1, ZF=1

    mov     rcx, 0x7FFFFFFFFFFFFFFF
    add     rcx, 1          ; signed overflow: OF=1, SF=1

    mov     rdx, 127
    neg     rdx             ; -127 in two's complement

    mov     rax, 60
    xor     rdi, rdi
    syscall
`,
  },
  {
    id: 'macros-nasm',
    title: 'NASM Macros & %rep Directives',
    category: 'Macros',
    dialect: 'nasm',
    args: '',
    description: 'Uses %macro/%endmacro with %%local labels, %define constants, and %rep/%endrep unrolled loops.',
    code: `%define SYS_WRITE 1
%define SYS_EXIT  60
%define STDOUT    1

%macro write_str 2
    mov     rax, SYS_WRITE
    mov     rdi, STDOUT
    lea     rsi, [rel %1]
    mov     rdx, %2
    syscall
%endmacro

%macro add_clamp 2
    add     %1, %2
    cmp     %1, 100
    jle     %%ok
    mov     %1, 100
%%ok:
%endmacro

section .data
    msg     db "Macro expansion active!", 10
    msg_len equ $ - msg
    tick    db "."
    nl      db 10

section .text
    global _start

_start:
    write_str msg, msg_len

    ; Unroll 4 dot writes with %rep
%rep 4
    write_str tick, 1
%endrep
    write_str nl, 1

    ; Demonstrate %%local label expansion across two macro calls
    mov     rax, 70
    add_clamp rax, 20       ; rax = 90
    add_clamp rax, 50       ; clamped to 100

    mov     rdi, rax        ; exit code = 100
    mov     rax, SYS_EXIT
    syscall
`,
  },
  {
    id: 'simd-strings',
    title: 'SSE/SIMD, REP Strings & Bit Ops',
    category: 'Advanced',
    dialect: 'nasm',
    args: '',
    description: 'Demonstrates 128-bit SSE packed float ops (movaps, addps, pxor), rep movsb/stosb, bswap, popcnt, and cmpxchg.',
    code: `section .data
    vec_a   dd 0x3f800000, 0x40000000, 0x40400000, 0x40800000 ; 1.0, 2.0, 3.0, 4.0
    vec_b   dd 0x41200000, 0x41a00000, 0x41f00000, 0x42200000 ; 10.0, 20.0, 30.0, 40.0
    src_msg db "Copied via REP!", 10
    src_len equ $ - src_msg
    dst_buf db "________________"

section .text
    global _start

_start:
    ; 1) SSE2 packed 4x float32 vector addition
    movaps  xmm0, [rel vec_a]
    movaps  xmm1, [rel vec_b]
    addps   xmm0, xmm1          ; xmm0 = [11.0, 22.0, 33.0, 44.0]
    pxor    xmm2, xmm2          ; zero xmm2

    ; 2) Copy string using REP MOVSB
    cld
    lea     rsi, [rel src_msg]
    lea     rdi, [rel dst_buf]
    mov     rcx, src_len
    rep movsb

    ; Print copied buffer
    mov     rax, 1
    mov     rdi, 1
    lea     rsi, [rel dst_buf]
    mov     rdx, src_len
    syscall

    ; 3) Bit manipulation: BSWAP, POPCNT, CMPXCHG
    mov     rax, 0x11223344
    bswap   eax                 ; eax = 0x44332211
    mov     rbx, 0x0f0f
    popcnt  r8, rbx             ; r8 = 8 set bits
    mov     rax, 42
    mov     r9, 42
    mov     r10, 99
    cmpxchg r9, r10             ; r9 becomes 99, ZF=1

    ; Exit with popcnt result (8)
    mov     rdi, r8
    mov     rax, 60
    syscall
`,
  },
  {
    id: 'vfs-avx2',
    title: 'VFS File I/O, mmap & AVX2',
    category: 'Advanced',
    dialect: 'nasm',
    args: '',
    description: 'Opens /notes.txt from the in-memory VFS, allocates a page with mmap, runs AVX2 vaddps + comisd + sqrtps.',
    code: `section .data
    path    db "/notes.txt", 0
    vec_x   dd 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0
    vec_y   dd 4.0, 9.0, 16.0, 25.0, 1.0, 1.0, 1.0, 1.0

section .bss
    io_buf  resb 64

section .text
global _start

_start:
    ; 1) Open /notes.txt (sys_open = 2, O_RDONLY = 0)
    mov     rax, 2
    lea     rdi, [rel path]
    xor     rsi, rsi
    syscall
    mov     r12, rax            ; save fd

    ; Read file into io_buf & print to stdout
    mov     rax, 0
    mov     rdi, r12
    lea     rsi, [rel io_buf]
    mov     rdx, 64
    syscall
    mov     rdx, rax
    mov     rax, 1
    mov     rdi, 1
    lea     rsi, [rel io_buf]
    syscall

    ; Close fd
    mov     rax, 3
    mov     rdi, r12
    syscall

    ; 2) Dynamic page via sys_mmap (9)
    mov     rax, 9
    xor     rdi, rdi
    mov     rsi, 4096
    syscall
    mov     r13, rax

    ; 3) AVX2 256-bit add + float conversion & sqrt
    vmovaps ymm0, [rel vec_x]
    vmovaps ymm1, [rel vec_y]
    vaddps  ymm2, ymm0, ymm1    ; 8x float32 sum
    sqrtps  xmm3, xmm1          ; [2, 3, 4, 5]
    mov     rax, 16
    cvtsi2sd xmm4, rax
    sqrtsd  xmm5, xmm4          ; 4.0
    cvttsd2si rdi, xmm5         ; rdi = 4
    comisd  xmm5, xmm4          ; CF=1 (4.0 < 16.0)

    mov     rax, 60
    syscall
`,
  },
  {
    id: 'bootloader-16',
    title: '16-bit Real Mode Bootloader',
    category: 'OS Dev',
    dialect: 'nasm',
    args: '',
    description: 'Uses [bits 16], org 0x7c00, lodsb, and BIOS int 0x10 (ah=0x0E) to print to Terminal and VGA 0xB8000.',
    code: `[bits 16]
org 0x7c00

section .data
    boot_msg db "Hello from 16-bit Real Mode (0x7c00)!", 10, 0

section .text
global _start
_start:
    cli
    lea     si, [boot_msg]
    mov     ah, 0x0e
.print_loop:
    lodsb
    cmp     al, 0
    je      .done
    int     0x10
    jmp     .print_loop
.done:
    mov     rax, 60
    xor     rdi, rdi
    syscall
`,
  },
  {
    id: 'gui-framebuffer',
    title: 'GUI Framebuffer Graphics (0x500000)',
    category: 'Graphics',
    dialect: 'nasm',
    args: '',
    description: 'Draws a crisp RGB gradient directly to the cross-platform 160x100 RGBA GUI framebuffer (open Display tab).',
    code: `section .text
global _start

_start:
    mov     rdi, 0x500000       ; RGBA framebuffer (160x100)
    xor     rcx, rcx            ; y = 0..99
.row:
    xor     rdx, rdx            ; x = 0..159
.col:
    mov     rax, rdx            ; R = x
    mov     rbx, rcx            ; G = y * 2
    shl     rbx, 1
    shl     rbx, 8
    or      rax, rbx
    mov     rbx, 0xffb80000     ; A=255, B=184 (little-endian RGBA)
    or      rax, rbx
    mov     dword [rdi], eax
    add     rdi, 4
    inc     rdx
    cmp     rdx, 160
    jl      .col
    inc     rcx
    cmp     rcx, 100
    jl      .row

    mov     rax, 60
    xor     rdi, rdi
    syscall
`,
  },
  {
    id: 'cache-thrash',
    title: 'Cache Thrashing vs Stride-1',
    category: 'Performance',
    dialect: 'nasm',
    args: '',
    description: 'Walks a .bss buffer with stride-64 (conflict/compulsory misses) then stride-1 (spatial locality). Open Cache tab to inspect L1/L2/TLB misses.',
    code: `section .bss
    arr resb 4096

section .text
global _start

_start:
    lea     rsi, [arr]
    ; Pass 1: Stride-64 (touches a new cache line every iteration)
    xor     rcx, rcx
.strided:
    mov     rax, rcx
    shl     rax, 6              ; offset = i * 64
    and     rax, 0xfff          ; wrap inside 4KB buffer
    mov     byte [rsi + rax], cl
    inc     rcx
    cmp     rcx, 64
    jl      .strided

    ; Pass 2: Stride-1 (high spatial locality inside each 64B line)
    xor     rcx, rcx
    xor     rdx, rdx
.sequential:
    movzx   rax, byte [rsi + rcx]
    add     rdx, rax
    inc     rcx
    cmp     rcx, 64
    jl      .sequential

    mov     rax, 60
    mov     rdi, rdx
    and     rdi, 0x7f
    syscall
`,
  },
  {
    id: 'interactive-input',
    title: 'Interactive Stdin Uppercase Echo',
    category: 'I/O',
    dialect: 'nasm',
    args: '',
    stdin: 'hello x86-64!\n',
    description: 'Reads UTF-8 bytes from stdin via sys_read, converts ASCII lowercase to uppercase, and echoes the result back until EOF.',
    code: `section .data
    prompt  db "Type text (or press EOF):", 10
    plen    equ $ - prompt

section .bss
    buf     resb 128

section .text
global _start

_start:
    mov     rax, 1              ; sys_write
    mov     rdi, 1              ; stdout
    lea     rsi, [prompt]
    mov     rdx, plen
    syscall

.read_loop:
    mov     rax, 0              ; sys_read
    mov     rdi, 0              ; stdin
    lea     rsi, [buf]
    mov     rdx, 128
    syscall
    cmp     rax, 0
    jle     .done               ; 0 = EOF

    mov     r8, rax             ; save bytes read
    mov     rcx, r8             ; loop counter
    lea     rsi, [buf]
.upper:
    mov     al, byte [rsi]
    cmp     al, 'a'
    jl      .next
    cmp     al, 'z'
    jg      .next
    sub     al, 32
    mov     byte [rsi], al
.next:
    inc     rsi
    dec     rcx
    jnz     .upper

    mov     rdx, r8             ; write exact byte count read
    mov     rax, 1              ; sys_write
    mov     rdi, 1              ; stdout
    lea     rsi, [buf]
    syscall
    jmp     .read_loop

.done:
    mov     rax, 60
    xor     rdi, rdi
    syscall
`,
  },
  {
    id: 'pit-timer-game',
    title: 'PIT Timer & Keyboard Pixel Sprite',
    category: 'Graphics',
    dialect: 'nasm',
    args: '',
    description: 'Reads the virtual PIT timer (0x510010) and keyboard queue (0x510008/0x510009) while animating a bright sprite in the 160x100 Display framebuffer.',
    code: `section .text
global _start

_start:
    mov     r8, 40              ; sprite x
    mov     r9, 44              ; sprite y
    mov     r10, 0              ; frame counter

.frame:
    ; Check keyboard MMIO status (0x510008)
    mov     rax, 0x510008
    movzx   rcx, byte [rax]
    test    rcx, rcx
    jz      .no_key
    mov     rax, 0x510009       ; pop key byte
    movzx   rbx, byte [rax]
    cmp     bl, 'a'
    je      .left
    cmp     bl, 'd'
    je      .right
    cmp     bl, 'w'
    je      .up
    cmp     bl, 's'
    je      .down
    jmp     .no_key
.left:  sub r8, 4
    jmp     .no_key
.right: add r8, 4
    jmp     .no_key
.up:    sub r9, 4
    jmp     .no_key
.down:  add r9, 4

.no_key:
    ; Advance x slightly based on PIT tick counter (0x510010)
    mov     rax, 0x510010
    mov     rcx, qword [rax]
    and     rcx, 0x3f
    mov     r11, r8
    add     r11, rcx
    and     r11, 0x7f

    ; Draw 12x12 cyan-green block at (r11, r9)
    xor     rdx, rdx            ; dy
.dy_loop:
    mov     rax, r9
    add     rax, rdx
    imul    rax, 160
    add     rax, r11
    shl     rax, 2
    add     rax, 0x500000
    xor     rbx, rbx            ; dx
.dx_loop:
    mov     dword [rax], 0xff5ce1a8
    add     rax, 4
    inc     rbx
    cmp     rbx, 12
    jl      .dx_loop
    inc     rdx
    cmp     rdx, 12
    jl      .dy_loop

    inc     r10
    cmp     r10, 4
    jl      .frame

    mov     rax, 60
    mov     rdi, r10
    syscall
`,
  },
  {
    id: 'i386-hello-stdin',
    title: '32-bit Linux int 0x80 Stdin Echo',
    category: 'OS Dev',
    dialect: 'nasm',
    args: '',
    stdin: 'i386 works!\n',
    description: 'Uses [bits 32] legacy Linux int 0x80 syscalls (sys_write=4, sys_read=3, sys_exit=1) to read from stdin and echo back.',
    code: `[bits 32]
section .data
    prefix  db "Echo: "
    plen    equ $ - prefix

section .bss
    inbuf   resb 64

section .text
global _start

_start:
    mov     eax, 3              ; sys_read (i386)
    mov     ebx, 0              ; stdin
    lea     ecx, [inbuf]
    mov     edx, 64
    int     0x80
    mov     esi, eax            ; save bytes read

    mov     eax, 4              ; sys_write (i386)
    mov     ebx, 1              ; stdout
    lea     ecx, [prefix]
    mov     edx, plen
    int     0x80

    mov     eax, 4
    mov     ebx, 1
    lea     ecx, [inbuf]
    mov     edx, esi
    int     0x80

    mov     eax, 1              ; sys_exit (i386)
    xor     ebx, ebx
    int     0x80
`,
  },
  {
    id: 'decompiler-demo',
    title: 'Decompiler / Pseudocode Demo',
    category: 'Basics',
    dialect: 'nasm',
    args: '',
    description: 'Clean helper functions with conditionals and a loop that lift neatly into C-like pseudocode in the Decomp tab.',
    code: `section .text
global _start

clamp_sum:
    push    rbp
    mov     rbp, rsp
    xor     rax, rax            ; sum = 0
    mov     rcx, 1              ; i = 1
.loop:
    add     rax, rcx
    inc     rcx
    cmp     rcx, rdi
    jle     .loop
    cmp     rax, rsi
    jle     .ret_ok
    mov     rax, rsi
.ret_ok:
    pop     rbp
    ret

_start:
    mov     rdi, 10             ; n = 10 -> sum 1..10 = 55
    mov     rsi, 42             ; max = 42
    call    clamp_sum
    mov     rdi, rax
    mov     rax, 60             ; sys_exit(42)
    syscall
`,
  },
  {
    id: 'hardware-led-lcd',
    title: 'Hardware: LEDs, 7-Seg & 16×2 LCD',
    category: 'Hardware',
    dialect: 'nasm',
    args: '',
    description: 'Drives the 8-LED bar (port 0x80), RGB LED, 4-digit 7-segment hex display, and 16×2 HD44780 LCD screen. Open the Board tab!',
    code: `section .data
    lcd_msg db "x86-64 EMBEDDED", 0

section .text
global _start

_start:
    ; Turn on alternating LEDs via hardware port OUT 0x80
    mov     al, 0b10101010
    out     0x80, al

    ; Set RGB LED to cyan (R=0, G=200, B=255)
    mov     byte [0x520021], 0
    mov     byte [0x520022], 200
    mov     byte [0x520023], 255

    ; Show 0xBEEF on 4-digit 7-segment display (auto hex mode)
    mov     word [0x520034], 0xbeef

    ; Clear 16x2 HD44780 LCD (cmd 0x01) & set green backlight
    mov     byte [0x520043], 0x01
    mov     byte [0x520040], 0x01

    ; Print line 1 via HD44780 data register (0x520041)
    lea     rsi, [lcd_msg]
.put_lcd:
    mov     al, byte [rsi]
    test    al, al
    jz      .line2
    mov     byte [0x520041], al
    inc     rsi
    jmp     .put_lcd

.line2:
    ; Move cursor to row 2 (DDRAM 0xC0) and write "READY!"
    mov     byte [0x520040], 0xc0
    mov     byte [0x520041], 'R'
    mov     byte [0x520041], 'E'
    mov     byte [0x520041], 'A'
    mov     byte [0x520041], 'D'
    mov     byte [0x520041], 'Y'
    mov     byte [0x520041], '!'

    ; Log a greeting over UART COM1 (port 0x3F8)
    mov     al, 'O'
    out     0x3f8, al
    mov     al, 'K'
    out     0x3f8, al
    mov     al, 10
    out     0x3f8, al

    mov     rax, 60
    xor     rdi, rdi
    syscall
`,
  },
  {
    id: 'hardware-oled-buzzer',
    title: 'Hardware: OLED, Motors & I²C EEPROM',
    category: 'Hardware',
    dialect: 'nasm',
    args: '',
    description: 'Draws a waveform on the 128×64 SSD1306 OLED (0x520400), turns the Servo/Stepper/DC motor, plays a 523Hz tone, and writes to the virtual 24LCxx EEPROM.',
    code: `section .text
global _start

_start:
    ; Draw diagonal/square pattern into SSD1306 OLED (page 0..7)
    mov     rdi, 0x520400
    xor     rcx, rcx
.oled_loop:
    mov     rax, rcx
    and     rax, 0x7f
    mov     bl, 0xaa
    test    al, 8
    jz      .write_col
    mov     bl, 0x55
.write_col:
    mov     byte [rdi + rcx], bl
    inc     rcx
    cmp     rcx, 512
    jl      .oled_loop

    ; Set Servo to 135°, step 4-phase Stepper, spin DC motor at PWM 200
    mov     byte [0x520090], 135
    mov     byte [0x520091], 0b0001
    mov     byte [0x520091], 0b0010
    mov     byte [0x520091], 0b0100
    mov     byte [0x520091], 0b1000
    mov     byte [0x520092], 1      ; forward
    mov     byte [0x520093], 200    ; PWM speed

    ; Configure Piezo Buzzer: 523Hz (C5), enabled + medium volume
    mov     word [0x520080], 523
    mov     byte [0x520082], 0x81

    ; Write 0x42 to I2C EEPROM (0x50) addr 0x10 and read RTC time
    mov     byte [0x5200b0], 0x10
    mov     byte [0x5200b1], 0x42
    mov     byte [0x5200b2], 1      ; EEPROM write cmd
    mov     byte [0x5200b2], 4      ; RTC read cmd

    ; Update 7-seg with current temperature sensor value
    movzx   rax, byte [0x520014]
    mov     word [0x520034], ax

    mov     rax, 60
    xor     rdi, rdi
    syscall
`,
  },
  {
    id: 'hardware-calc-keypad',
    title: 'Hardware: Buttons, Switches & Keypad',
    category: 'Hardware',
    dialect: 'nasm',
    args: '',
    description: 'Reads DIP switches (port 0x61), Potentiometer 8-bit ADC (0x520012), and 4×4 keypad queue (0x520004) to update LEDs, Servo, and 7-Segment display.',
    code: `section .text
global _start

_start:
    ; Mirror DIP switches (port 0x61) straight to 8-LED bar (port 0x80)
    in      al, 0x61
    out     0x80, al

    ; Read 8-bit ADC potentiometer (0..255) and map to Servo angle (0..180)
    movzx   rax, byte [0x520012]
    cmp     rax, 180
    jle     .set_srv
    mov     rax, 180
.set_srv:
    mov     byte [0x520090], al

    ; Show ADC value on 4-digit 7-seg display (green tint)
    mov     byte [0x520036], 0x03
    mov     word [0x520034], ax

    ; If a 4x4 keypad button is queued, show its ASCII on LCD
    mov     al, byte [0x520005]
    test    al, al
    jz      .done
    mov     bl, byte [0x520004]
    mov     byte [0x520040], 0x01
    mov     byte [0x520041], bl

.done:
    mov     rax, 60
    xor     rdi, rdi
    syscall
`,
  },
  {
    id: 'hw-pit-pic-rtc',
    title: 'Hardware: PIT Timer, PIC & RTC Alarm',
    category: 'Hardware',
    dialect: 'nasm',
    args: '',
    description: 'Programs PIT CH0 divisor=5, configures PIC vector base 0x20, sets frozen RTC time + alarm to raise IRQ1 & IRQ4.',
    code: `section .text
global _start
_start:
    ; Configure PIC vector base and unmask all IRQs
    mov byte [0x520105], 0x20
    mov byte [0x520101], 0xFF

    ; Program PIT CH0 reload divisor = 5 and enable CH0
    mov byte [0x520110], 5
    mov byte [0x520111], 0
    mov byte [0x520116], 1

    ; Freeze RTC at 14:30:00 and set alarm to trigger IRQ4
    mov byte [0x520129], 0x05
    mov byte [0x520122], 14
    mov byte [0x520121], 30
    mov byte [0x520120], 0
    mov byte [0x520128], 14
    mov byte [0x520127], 30
    mov byte [0x520126], 0

    ; Wait loop for PIT ticks
    mov rcx, 24
.wait:
    dec rcx
    jnz .wait

    movzx rdi, byte [0x52011A] ; PIT tick count
    mov rax, 60
    syscall
`,
  },
  {
    id: 'hw-gpio-pwm-fan',
    title: 'Hardware: GPIO, 4-Ch PWM & Cooling Fan',
    category: 'Hardware',
    dialect: 'nasm',
    args: '',
    description: 'Configures GPIO Port A outputs, drives PWM CH0–CH3 duty cycles, and ramps the cooling fan while lighting the status LEDs.',
    code: `section .text
global _start
_start:
    ; GPIO Port A all output, pattern 0x55
    mov byte [0x520140], 0xFF
    mov byte [0x520141], 0x55

    ; PWM Bank: CH0=75%, CH1=50%, CH2=25%
    mov byte [0x520160], 1
    mov byte [0x520161], 192
    mov byte [0x520164], 1
    mov byte [0x520165], 128
    mov byte [0x520168], 1
    mov byte [0x520169], 64

    ; Spin cooling fan at 85% PWM
    mov byte [0x5201C0], 216
    mov byte [0x5201C3], 0x03

    ; Mirror fan status on LED bar
    mov al, 0xAA
    out 0x80, al

    mov rax, 60
    xor rdi, rdi
    syscall
`,
  },
  {
    id: 'hw-scope-speaker',
    title: 'Hardware: Oscilloscope & Tone Queue',
    category: 'Hardware',
    dialect: 'nasm',
    args: '',
    description: 'Selects a 660Hz triangle wave on the Waveform Generator, triggers scope capture, and queues a 3-note melody on the programmable speaker.',
    code: `section .text
global _start
_start:
    ; Configure Waveform Generator: Triangle (2), 660Hz, amp 105
    mov byte [0x520180], 2
    mov word [0x520181], 660
    mov byte [0x520183], 105
    mov byte [0x520185], 0x07 ; enable + run + capture

    ; Enqueue 3 tones into Programmable Speaker FIFO
    mov byte [0x5201D0], 2 ; sine wave
    mov byte [0x5201D2], 15 ; 150ms
    mov word [0x520080], 440
    mov byte [0x5201D3], 1
    mov word [0x520080], 554
    mov byte [0x5201D3], 1
    mov word [0x520080], 659
    mov byte [0x5201D3], 1
    mov al, 3
    out 0x61, al ; enable PC speaker gate

    mov rax, 60
    xor rdi, rdi
    syscall
`,
  },
  {
    id: 'hw-sd-ethernet',
    title: 'Hardware: Virtual SD Card & Ethernet Loopback',
    category: 'Hardware',
    dialect: 'nasm',
    args: '',
    description: 'Writes a tagged 512B sector to Virtual SD LBA 1, reads it back, and transmits a 6-byte Ethernet frame through loopback (raising IRQ7).',
    code: `section .text
global _start
_start:
    ; Select SD sector 1 and write "HELLO!" into window 0x520800
    mov byte [0x520200], 1
    mov byte [0x520800], 'H'
    mov byte [0x520801], 'E'
    mov byte [0x520802], 'L'
    mov byte [0x520803], 'L'
    mov byte [0x520804], 'O'
    mov byte [0x520805], '!'
    mov byte [0x520201], 2 ; CMD_WRITE

    ; Send 6-byte Ethernet frame via loopback
    mov byte [0x520A00], 0xDE
    mov byte [0x520A01], 0xAD
    mov byte [0x520A02], 0xBE
    mov byte [0x520A03], 0xEF
    mov byte [0x520A04], 0x00
    mov byte [0x520A05], 0x01
    mov byte [0x520228], 6
    mov byte [0x52022A], 1 ; SEND

    movzx rdi, byte [0x520B02] ; 0xBE from RX buffer
    mov rax, 60
    syscall
`,
  },
  {
    id: 'hw-sensors-suite',
    title: 'Hardware: Ultrasonic, BME280 & IMU Readout',
    category: 'Hardware',
    dialect: 'nasm',
    args: '',
    description: 'Triggers the HC-SR04 ultrasonic sensor, reads echo µs, BME280 humidity & pressure, and displays distance on the 7-segment display.',
    code: `section .text
global _start
_start:
    ; Trigger ultrasonic pulse
    mov byte [0x5201A8], 1
    movzx rbx, byte [0x5201AB] ; distance cm
    mov word [0x520034], bx    ; display cm on 7-seg

    ; Read BME280 pressure (hPa)
    movzx rdi, word [0x5201A2]
    ; Display status on LCD direct RAM
    mov byte [0x520050], 'U'
    mov byte [0x520051], 'S'
    mov byte [0x520052], ' '
    mov byte [0x520053], 'O'
    mov byte [0x520054], 'K'

    mov rax, 60
    syscall
`,
  },
  {
    id: 'algo-popcount-demo',
    title: 'Bitwise Popcount & Parity',
    category: 'Basics',
    dialect: 'nasm',
    args: '',
    description: 'Counts the number of 1-bits in 0xDEAD using Brian Kernighan\'s n & (n - 1) trick.',
    code: `section .text
global _start
_start:
    mov rax, 0xDEAD
    xor rdi, rdi
.next:
    test rax, rax
    jz .done
    lea rbx, [rax - 1]
    and rax, rbx
    inc rdi
    jmp .next
.done:
    mov rax, 60
    syscall
`,
  },
  {
    id: 'algo-recursive-fact',
    title: 'Recursive Factorial (ABI Stack)',
    category: 'Basics',
    dialect: 'nasm',
    args: '',
    description: 'Demonstrates clean recursive stack frames computing 5! = 120.',
    code: `section .text
global _start

fact:
    cmp rdi, 1
    jg .rec
    mov rax, 1
    ret
.rec:
    push rdi
    dec rdi
    call fact
    pop rdi
    imul rax, rdi
    ret

_start:
    mov rdi, 5
    call fact
    mov rdi, rax
    mov rax, 60
    syscall
`,
  },
  {
    id: 'gui-vga-banner',
    title: 'VGA Text Mode Color Banner',
    category: 'Display',
    dialect: 'nasm',
    args: '',
    description: 'Draws a vibrant color-coded banner directly into VGA text memory at 0xB8000. Open the Display tab to inspect it.',
    code: `section .data
    msg db "X86-64 PLAYGROUND VGA", 0

section .text
global _start
_start:
    lea rsi, [rel msg]
    mov rdi, 0xB8000
    mov ah, 0x1F ; bright white on blue
.draw:
    lodsb
    test al, al
    jz .done
    mov word [rdi], ax
    add rdi, 2
    inc ah
    cmp ah, 0x1F
    jbe .draw
    mov ah, 0x1A
    jmp .draw
.done:
    mov rax, 60
    xor rdi, rdi
    syscall
`,
  },
  {
    id: 'simd-vector-xor',
    title: 'SIMD: Parallel 128-bit Vector XOR',
    category: 'SIMD',
    dialect: 'nasm',
    args: '',
    description: 'XORs 16 bytes (128 bits) simultaneously in one pxor instruction using XMM registers.',
    code: `section .data
    a dd 0xAA, 0xBB, 0xCC, 0xDD
    b dd 0xFF, 0xFF, 0xFF, 0xFF

section .text
global _start
_start:
    movdqu xmm0, [rel a]
    movdqu xmm1, [rel b]
    pxor xmm0, xmm1
    movdqu [rel a], xmm0
    mov edi, [rel a] ; 0xAA ^ 0xFF = 0x55 (85)
    mov rax, 60
    syscall
`,
  },
  {
    id: 'expr-nasm-ast',
    title: 'NASM AST Expressions & Macros',
    category: 'Basics',
    dialect: 'nasm',
    args: '',
    description: 'Uses %define, operator precedence, bitwise shifts, and times repetition evaluated by the AST expression engine.',
    code: `%define BASE (1 << 4)
%define OFFSET ((3 + 5) * 2)

section .data
    table times 4 db (BASE | 0x05)

section .text
global _start
_start:
    mov rdi, BASE + OFFSET ; 16 + 16 = 32
    movzx rax, byte [rel table]
    add rdi, rax           ; 32 + 21 = 53
    mov rax, 60
    syscall
`,
  },
];

