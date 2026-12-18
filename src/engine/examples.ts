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
];
