  // Core/MIPS/Interpreter.cpp, InterpreterDispatch.cpp, MIPSTables.cpp, and the
  // rounding modes of MIPS.cpp and MIPSCodeUtils.cpp: the integer and FPU
  // instructions, their tables, and the loop of the interpreter.
  //
  // For the JIT (jit.js):
  //   MIPSTables_GetInfo(op)   the entry of an instruction, shared, to be read
  //                            only: { func, flags, flags2, cycles, kind }.
  //                            Never null: a bad one has BAD_INSTRUCTION.
  //   Interpreter_GetFunc(op)  the function that runs it. An instruction of
  //                            kind INT_KIND_NORMAL does not touch R[REG_PC]
  //                            (it only reads it, for messages) nor downcount.
  //                            The others leave R[REG_PC] at the next one.
  //   Interpreter_RunOne()     runs the instruction at R[REG_PC], with its
  //                            delay slot if it is a branch, moves R[REG_PC]
  //                            and takes the cycles from downcount.
  //
  // JS: the functions of PPSSPP that switch on the instruction again (Int_IType)
  // are here one function for each instruction, and the pc is moved by the loop.

  // The flags of an instruction. JS: those over the first 32 bits are in flags2.
  var CONDTYPE_MASK = 0x00000007
  var CONDTYPE_EQ = 0x00000001
  var CONDTYPE_NE = 0x00000002
  var CONDTYPE_LEZ = 0x00000003
  var CONDTYPE_GTZ = 0x00000004
  var CONDTYPE_LTZ = 0x00000005
  var CONDTYPE_GEZ = 0x00000006
  var CONDTYPE_FPUFALSE = CONDTYPE_EQ
  var CONDTYPE_FPUTRUE = CONDTYPE_NE

  var MEMTYPE_MASK = 0x00000007
  var MEMTYPE_BYTE = 0x00000001
  var MEMTYPE_HWORD = 0x00000002
  var MEMTYPE_WORD = 0x00000003
  var MEMTYPE_FLOAT = 0x00000004
  var MEMTYPE_VQUAD = 0x00000005

  var IS_CONDMOVE = 0x00000008
  var DELAYSLOT = 0x00000010
  var BAD_INSTRUCTION = 0x00000020
  var LIKELY = 0x00000040
  var IS_CONDBRANCH = 0x00000080
  var IS_JUMP = 0x00000100

  var IN_RS = 0x00000200
  var IN_RS_ADDR = 0x00000400 | IN_RS
  var IN_RS_SHIFT = 0x00000800 | IN_RS
  var IN_RT = 0x00001000
  var IN_SA = 0x00002000
  var IN_IMM16 = 0x00004000
  var IN_IMM26 = 0x00008000
  var IN_MEM = 0x00010000
  var IN_OTHER = 0x00020000
  var IN_FPUFLAG = 0x00040000
  var IN_VFPU_CC = 0x00080000

  var OUT_RT = 0x00100000
  var OUT_RD = 0x00200000
  var OUT_RA = 0x00400000
  var OUT_MEM = 0x00800000
  var OUT_OTHER = 0x01000000
  var OUT_FPUFLAG = 0x02000000
  var OUT_VFPU_CC = 0x04000000
  var OUT_EAT_PREFIX = 0x08000000

  var VFPU_NO_PREFIX = 0x10000000
  var OUT_VFPU_PREFIX = 0x20000000
  var IS_VFPU = 0x40000000
  var IS_FPU = 0x80000000 | 0

  // flags2
  var IN_FS = 0x0001
  var IN_FT = 0x0002
  var IN_LO = 0x0004
  var IN_HI = 0x0008
  var OUT_FD = 0x0010
  var OUT_FS = 0x0020
  var OUT_LO = 0x0040
  var OUT_HI = 0x0080
  var IN_VS = 0x0100
  var IN_VT = 0x0200
  var OUT_FT = 0x0400
  var OUT_VD = 0x1000
  var IS_SYSCALL = 0x2000
  // Moves the pc somewhere the compiler can not see (eret).
  var ENDS_BLOCK = 0x4000

  // What the loop does with an instruction.
  var INT_KIND_NORMAL = 0
  var INT_KIND_BRANCH = 1 // a branch or a jump
  var INT_KIND_END = 2 // syscall, break, eret: they end a block
  var INT_KIND_ILLEGAL = 3

  var FCR31_FLAG_DIV_BY_ZERO = 1 << 5
  var FCR31_ENABLE_DIV_BY_ZERO = 1 << 10
  var FCR31_CAUSE_DIV_BY_ZERO = 1 << 15
  var FCR31_FS = 1 << 24
  // The rounding mode and flush to zero: when these bits are 0, as they nearly
  // always are, a plain fround(a + b) is the right result.
  var FCR31_MODE_MASK = 0x01000003
  var FCR0_VALUE = 0x00003351
  var FLT_MIN = 1.1754943508222875e-38

  // The place in the heap of an address, or -1 if there is no memory there.
  function int_offset(addr) {
    addr = addr & 0x3fffffff
    if (addr >= RAM_START) {
      return addr < RAM_START + g_MemorySize ? addr : -1
    }
    if (addr >= VRAM_START) {
      return addr < VRAM_START + 0x00800000
        ? VRAM_START | (addr & (VRAM_SIZE - 1))
        : -1
    }
    return addr >= SCRATCHPAD_START && addr < SCRATCHPAD_START + SCRATCHPAD_SIZE
      ? addr
      : -1
  }

  function int_readOp(addr) {
    var a = (addr & 3) === 0 ? int_offset(addr) : -1
    return a < 0 ? 0 : HEAP32[a >> 2]
  }

  // What the fast paths of the loads and stores leave to these: anything out of
  // the main memory, and bad addresses. A bad load gives 0 and a bad store does
  // nothing, as with "ignore bad memory accesses", the default of PPSSPP.
  function int_slowRead8(addr) {
    var a = int_offset(addr)
    if (a >= 0) {
      return HEAPU8[a]
    }
    Core_MemoryException(addr, 1, R[REG_PC])
    return 0
  }

  function int_slowRead16(addr) {
    var a = (addr & 1) === 0 ? int_offset(addr) : -1
    if (a >= 0) {
      return HEAPU16[a >> 1]
    }
    Core_MemoryException(addr, 2, R[REG_PC])
    return 0
  }

  function int_slowRead32(addr) {
    var a = (addr & 3) === 0 ? int_offset(addr) : -1
    if (a >= 0) {
      return HEAP32[a >> 2]
    }
    Core_MemoryException(addr, 4, R[REG_PC])
    return 0
  }

  function int_slowWrite8(addr, v) {
    var a = int_offset(addr)
    if (a >= 0) {
      HEAPU8[a] = v
      return
    }
    Core_MemoryException(addr, 1, R[REG_PC])
  }

  function int_slowWrite16(addr, v) {
    var a = (addr & 1) === 0 ? int_offset(addr) : -1
    if (a >= 0) {
      HEAPU16[a >> 1] = v
      return
    }
    Core_MemoryException(addr, 2, R[REG_PC])
  }

  function int_slowWrite32(addr, v) {
    var a = (addr & 3) === 0 ? int_offset(addr) : -1
    if (a >= 0) {
      HEAP32[a >> 2] = v
      return
    }
    Core_MemoryException(addr, 4, R[REG_PC])
  }

  function int_read32(addr) {
    var a = addr & 0x3fffffff
    return (addr & 3) === 0 && (a - RAM_START) >>> 0 < g_MemorySize
      ? HEAP32[a >> 2]
      : int_slowRead32(addr)
  }

  function int_write32(addr, v) {
    var a = addr & 0x3fffffff
    if ((addr & 3) === 0 && (a - RAM_START) >>> 0 < g_MemorySize) {
      HEAP32[a >> 2] = v
    } else {
      int_slowWrite32(addr, v)
    }
  }

  // Branches and jumps in a delay slot follow cpu/delayslot/branch. In the
  // delay slot of a jump (j, jal, jr, jalr), a jump or taken branch replaces the
  // target of the jump, and a link saves that target. In that of a conditional
  // branch, a jump is ignored (but links as usual), and a taken branch replaces
  // the target too.
  function DelayBranchTo(where) {
    if ((where & 3) !== 0 || int_offset(where) < 0) {
      Core_ExecException(where, R[REG_PC], EXCEPTION_JUMP)
    }
    R[REG_PC] += 4
    R[REG_NEXTPC] = where
    R[REG_INDELAYSLOT] = 1
  }

  function InJumpDelaySlot() {
    return (
      R[REG_INDELAYSLOT] !== 0 &&
      (MIPSTables_GetInfo(int_readOp((R[REG_PC] - 4) | 0)).flags & IS_JUMP) !== 0
    )
  }

  // What a link in the instruction at the pc saves.
  function LinkAddress() {
    return InJumpDelaySlot() ? R[REG_NEXTPC] : (R[REG_PC] + 8) | 0
  }

  // A jump in a delay slot. The loop goes to the next pc after it.
  function DelaySlotJumpTo(where) {
    if (!InJumpDelaySlot()) {
      return
    }
    if ((where & 3) !== 0 || int_offset(where) < 0) {
      Core_ExecException(where, R[REG_PC], EXCEPTION_JUMP)
    }
    R[REG_NEXTPC] = where
  }

  function SkipLikely() {
    var delaySlotPC = (R[REG_PC] + 4) | 0
    var delaySlotOp = int_readOp(delaySlotPC)
    var info = MIPSTables_GetInfo(delaySlotOp)
    // The skipped slot costs what it would have run for.
    downcount[0] -= info.cycles
    // A skipped jump still jumps, with the instruction after it as its delay
    // slot, but does not link. Not when this is itself in a delay slot.
    if ((info.flags & IS_JUMP) !== 0 && R[REG_INDELAYSLOT] === 0) {
      R[REG_PC] = delaySlotPC
      DelayBranchTo(
        delaySlotOp >>> 26 === 0
          ? R[(delaySlotOp >>> 21) & 0x1f] & ~3
          : (delaySlotPC & 0xf0000000) | ((delaySlotOp & 0x03ffffff) << 2)
      )
      return
    }
    R[REG_PC] += 8
  }

  function Int_Cache(op) {
    var addr = (R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0
    // The data cache is not emulated: only 8, invalidate the instructions of a
    // line of 64 bytes, does something.
    if (((op >>> 16) & 0x1f) === 8) {
      mips_InvalidateICacheRange(addr & ~0x3f, 0x40 + (addr & 0x3f))
    }
  }

  function Int_Syscall(op) {
    // The pc moves before the call, which may switch threads.
    R[REG_PC] = R[REG_INDELAYSLOT] !== 0 ? R[REG_NEXTPC] : R[REG_PC] + 4
    R[REG_INDELAYSLOT] = 0
    CallSyscall(op)
  }

  function Int_Sync() {
    // nothing
  }

  function Int_Break() {
    Core_BreakException(R[REG_PC])
    R[REG_PC] += 4
  }

  // Int_RelBranch
  function int_target(op) {
    return (R[REG_PC] + 4 + ((op << 16) >> 14)) | 0
  }

  function Int_beq(op) {
    if (R[(op >>> 21) & 0x1f] === R[(op >>> 16) & 0x1f]) {
      DelayBranchTo(int_target(op))
    } else {
      R[REG_PC] += 4
    }
  }

  function Int_bne(op) {
    if (R[(op >>> 21) & 0x1f] !== R[(op >>> 16) & 0x1f]) {
      DelayBranchTo(int_target(op))
    } else {
      R[REG_PC] += 4
    }
  }

  function Int_blez(op) {
    if (R[(op >>> 21) & 0x1f] <= 0) {
      DelayBranchTo(int_target(op))
    } else {
      R[REG_PC] += 4
    }
  }

  function Int_bgtz(op) {
    if (R[(op >>> 21) & 0x1f] > 0) {
      DelayBranchTo(int_target(op))
    } else {
      R[REG_PC] += 4
    }
  }

  function Int_beql(op) {
    if (R[(op >>> 21) & 0x1f] === R[(op >>> 16) & 0x1f]) {
      DelayBranchTo(int_target(op))
    } else {
      SkipLikely()
    }
  }

  function Int_bnel(op) {
    if (R[(op >>> 21) & 0x1f] !== R[(op >>> 16) & 0x1f]) {
      DelayBranchTo(int_target(op))
    } else {
      SkipLikely()
    }
  }

  function Int_blezl(op) {
    if (R[(op >>> 21) & 0x1f] <= 0) {
      DelayBranchTo(int_target(op))
    } else {
      SkipLikely()
    }
  }

  function Int_bgtzl(op) {
    if (R[(op >>> 21) & 0x1f] > 0) {
      DelayBranchTo(int_target(op))
    } else {
      SkipLikely()
    }
  }

  // bltz, bgez and the forms that link (bit 20) or are likely (bit 17). The
  // register is read before the link, which may change it.
  function Int_RelBranchRI(op) {
    var value = R[(op >>> 21) & 0x1f]
    if ((op & (1 << 20)) !== 0) {
      R[MIPS_REG_RA] = LinkAddress()
    }
    if ((op & (1 << 16)) !== 0 ? value >= 0 : value < 0) {
      DelayBranchTo(int_target(op))
    } else if ((op & (1 << 17)) !== 0) {
      SkipLikely()
    } else {
      R[REG_PC] += 4
    }
  }

  // bvf, bvt, bvfl, bvtl
  function Int_VBranch(op) {
    var val = (VFPU_CTRL[VFPU_CTRL_CC] >> ((op >>> 18) & 7)) & 1
    if (val === ((op >>> 16) & 1)) {
      DelayBranchTo(int_target(op))
    } else if ((op & (1 << 17)) !== 0) {
      SkipLikely()
    } else {
      R[REG_PC] += 4
    }
  }

  // bc1f, bc1t, bc1fl, bc1tl
  function Int_FPUBranch(op) {
    if ((R[REG_FPCOND] & 1) === ((op >>> 16) & 1)) {
      DelayBranchTo(int_target(op))
    } else if ((op & (1 << 17)) !== 0) {
      SkipLikely()
    } else {
      R[REG_PC] += 4
    }
  }

  function int_jump(addr) {
    if (R[REG_INDELAYSLOT] !== 0) {
      DelaySlotJumpTo(addr)
    } else {
      DelayBranchTo(addr)
    }
  }

  function Int_j(op) {
    int_jump((R[REG_PC] & 0xf0000000) | ((op & 0x03ffffff) << 2))
  }

  function Int_jal(op) {
    R[MIPS_REG_RA] = LinkAddress()
    int_jump((R[REG_PC] & 0xf0000000) | ((op & 0x03ffffff) << 2))
  }

  // The CPU ignores the low two bits of the register (cpu/jump/unaligned).
  function Int_jr(op) {
    int_jump(R[(op >>> 21) & 0x1f] & ~3)
  }

  function Int_jalr(op) {
    var addr = R[(op >>> 21) & 0x1f] & ~3
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = LinkAddress()
    }
    int_jump(addr)
  }

  // Int_IType. The register zero is never written.
  function Int_addiu(op) {
    var rt = (op >>> 16) & 0x1f
    if (rt !== 0) {
      R[rt] = R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)
    }
  }

  function Int_slti(op) {
    var rt = (op >>> 16) & 0x1f
    if (rt !== 0) {
      R[rt] = R[(op >>> 21) & 0x1f] < (op << 16) >> 16 ? 1 : 0
    }
  }

  function Int_sltiu(op) {
    var rt = (op >>> 16) & 0x1f
    if (rt !== 0) {
      R[rt] = R[(op >>> 21) & 0x1f] >>> 0 < ((op << 16) >> 16) >>> 0 ? 1 : 0
    }
  }

  function Int_andi(op) {
    var rt = (op >>> 16) & 0x1f
    if (rt !== 0) {
      R[rt] = R[(op >>> 21) & 0x1f] & (op & 0xffff)
    }
  }

  function Int_ori(op) {
    var rt = (op >>> 16) & 0x1f
    if (rt !== 0) {
      R[rt] = R[(op >>> 21) & 0x1f] | (op & 0xffff)
    }
  }

  function Int_xori(op) {
    var rt = (op >>> 16) & 0x1f
    if (rt !== 0) {
      R[rt] = R[(op >>> 21) & 0x1f] ^ (op & 0xffff)
    }
  }

  function Int_lui(op) {
    var rt = (op >>> 16) & 0x1f
    if (rt !== 0) {
      R[rt] = op << 16
    }
  }

  // Int_StoreSync
  function Int_ll(op) {
    var rt = (op >>> 16) & 0x1f
    if (rt !== 0) {
      R[rt] = int_read32((R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0)
    }
    R[REG_LLBIT] = 1
  }

  function Int_sc(op) {
    var rt = (op >>> 16) & 0x1f
    if (R[REG_LLBIT] !== 0) {
      int_write32((R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0, R[rt])
    }
    if (rt !== 0) {
      R[rt] = R[REG_LLBIT] !== 0 ? 1 : 0
    }
  }

  // Int_RType3
  function Int_movz(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0 && R[(op >>> 16) & 0x1f] === 0) {
      R[rd] = R[(op >>> 21) & 0x1f]
    }
  }

  function Int_movn(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0 && R[(op >>> 16) & 0x1f] !== 0) {
      R[rd] = R[(op >>> 21) & 0x1f]
    }
  }

  function Int_addu(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = R[(op >>> 21) & 0x1f] + R[(op >>> 16) & 0x1f]
    }
  }

  function Int_subu(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = R[(op >>> 21) & 0x1f] - R[(op >>> 16) & 0x1f]
    }
  }

  function Int_and(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = R[(op >>> 21) & 0x1f] & R[(op >>> 16) & 0x1f]
    }
  }

  function Int_or(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = R[(op >>> 21) & 0x1f] | R[(op >>> 16) & 0x1f]
    }
  }

  function Int_xor(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = R[(op >>> 21) & 0x1f] ^ R[(op >>> 16) & 0x1f]
    }
  }

  function Int_nor(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = ~(R[(op >>> 21) & 0x1f] | R[(op >>> 16) & 0x1f])
    }
  }

  function Int_slt(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = R[(op >>> 21) & 0x1f] < R[(op >>> 16) & 0x1f] ? 1 : 0
    }
  }

  function Int_sltu(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = R[(op >>> 21) & 0x1f] >>> 0 < R[(op >>> 16) & 0x1f] >>> 0 ? 1 : 0
    }
  }

  function Int_max(op) {
    var rd = (op >>> 11) & 0x1f
    var a = R[(op >>> 21) & 0x1f]
    var b = R[(op >>> 16) & 0x1f]
    if (rd !== 0) {
      R[rd] = a > b ? a : b
    }
  }

  function Int_min(op) {
    var rd = (op >>> 11) & 0x1f
    var a = R[(op >>> 21) & 0x1f]
    var b = R[(op >>> 16) & 0x1f]
    if (rd !== 0) {
      R[rd] = a < b ? a : b
    }
  }

  // Int_ITypeMem
  function Int_lb(op) {
    var rt = (op >>> 16) & 0x1f
    var addr = (R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0
    var a = addr & 0x3fffffff
    if (rt !== 0) {
      R[rt] =
        (a - RAM_START) >>> 0 < g_MemorySize
          ? HEAP8[a]
          : (int_slowRead8(addr) << 24) >> 24
    }
  }

  function Int_lh(op) {
    var rt = (op >>> 16) & 0x1f
    var addr = (R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0
    var a = addr & 0x3fffffff
    if (rt !== 0) {
      R[rt] =
        (addr & 1) === 0 && (a - RAM_START) >>> 0 < g_MemorySize
          ? HEAP16[a >> 1]
          : (int_slowRead16(addr) << 16) >> 16
    }
  }

  function Int_lw(op) {
    var rt = (op >>> 16) & 0x1f
    var addr = (R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0
    var a = addr & 0x3fffffff
    if (rt !== 0) {
      R[rt] =
        (addr & 3) === 0 && (a - RAM_START) >>> 0 < g_MemorySize
          ? HEAP32[a >> 2]
          : int_slowRead32(addr)
    }
  }

  function Int_lbu(op) {
    var rt = (op >>> 16) & 0x1f
    var addr = (R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0
    var a = addr & 0x3fffffff
    if (rt !== 0) {
      R[rt] =
        (a - RAM_START) >>> 0 < g_MemorySize ? HEAPU8[a] : int_slowRead8(addr)
    }
  }

  function Int_lhu(op) {
    var rt = (op >>> 16) & 0x1f
    var addr = (R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0
    var a = addr & 0x3fffffff
    if (rt !== 0) {
      R[rt] =
        (addr & 1) === 0 && (a - RAM_START) >>> 0 < g_MemorySize
          ? HEAPU16[a >> 1]
          : int_slowRead16(addr)
    }
  }

  function Int_sb(op) {
    var addr = (R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0
    var a = addr & 0x3fffffff
    if ((a - RAM_START) >>> 0 < g_MemorySize) {
      HEAPU8[a] = R[(op >>> 16) & 0x1f]
    } else {
      int_slowWrite8(addr, R[(op >>> 16) & 0x1f])
    }
  }

  function Int_sh(op) {
    var addr = (R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0
    var a = addr & 0x3fffffff
    if ((addr & 1) === 0 && (a - RAM_START) >>> 0 < g_MemorySize) {
      HEAPU16[a >> 1] = R[(op >>> 16) & 0x1f]
    } else {
      int_slowWrite16(addr, R[(op >>> 16) & 0x1f])
    }
  }

  function Int_sw(op) {
    var addr = (R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0
    var a = addr & 0x3fffffff
    if ((addr & 3) === 0 && (a - RAM_START) >>> 0 < g_MemorySize) {
      HEAP32[a >> 2] = R[(op >>> 16) & 0x1f]
    } else {
      int_slowWrite32(addr, R[(op >>> 16) & 0x1f])
    }
  }

  // The word that holds the address: the access itself is aligned.
  function Int_lwl(op) {
    var rt = (op >>> 16) & 0x1f
    var addr = (R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0
    var shift = (addr & 3) << 3
    if (rt !== 0) {
      R[rt] =
        (R[rt] & (0x00ffffff >>> shift)) | (int_read32(addr & ~3) << (24 - shift))
    }
  }

  function Int_lwr(op) {
    var rt = (op >>> 16) & 0x1f
    var addr = (R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0
    var shift = (addr & 3) << 3
    if (rt !== 0) {
      R[rt] =
        (R[rt] & (0xffffff00 << (24 - shift))) | (int_read32(addr & ~3) >>> shift)
    }
  }

  function Int_swl(op) {
    var addr = (R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0
    var shift = (addr & 3) << 3
    var a = int_offset(addr & ~3)
    if (a < 0) {
      Core_MemoryException(addr, 4, R[REG_PC])
      return
    }
    HEAP32[a >> 2] =
      (R[(op >>> 16) & 0x1f] >>> (24 - shift)) |
      (HEAP32[a >> 2] & (0xffffff00 << shift))
  }

  function Int_swr(op) {
    var addr = (R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0
    var shift = (addr & 3) << 3
    var a = int_offset(addr & ~3)
    if (a < 0) {
      Core_MemoryException(addr, 4, R[REG_PC])
      return
    }
    HEAP32[a >> 2] =
      (R[(op >>> 16) & 0x1f] << shift) |
      (HEAP32[a >> 2] & (0x00ffffff >>> (24 - shift)))
  }

  // Int_FPULS
  function Int_lwc1(op) {
    FI[(op >>> 16) & 0x1f] = int_read32(
      (R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0
    )
  }

  function Int_swc1(op) {
    int_write32(
      (R[(op >>> 21) & 0x1f] + ((op << 16) >> 16)) | 0,
      FI[(op >>> 16) & 0x1f]
    )
  }

  // Int_mxc1
  function Int_mfc1(op) {
    var rt = (op >>> 16) & 0x1f
    if (rt !== 0) {
      R[rt] = FI[(op >>> 11) & 0x1f]
    }
  }

  function Int_cfc1(op) {
    var rt = (op >>> 16) & 0x1f
    var fs = (op >>> 11) & 0x1f
    if (rt === 0) {
      return
    }
    if (fs === 31) {
      R[REG_FCR31] =
        (R[REG_FCR31] & ~(1 << 23)) | ((R[REG_FPCOND] & 1) << 23)
      R[rt] = R[REG_FCR31]
    } else {
      R[rt] = fs === 0 ? FCR0_VALUE : 0
    }
  }

  function Int_mtc1(op) {
    FI[(op >>> 11) & 0x1f] = R[(op >>> 16) & 0x1f]
  }

  function Int_ctc1(op) {
    var value = R[(op >>> 16) & 0x1f]
    if (((op >>> 11) & 0x1f) === 31) {
      R[REG_FCR31] = value & 0x0181ffff
      R[REG_FPCOND] = (value >>> 23) & 1
    }
  }

  // Int_Cop0, for code that runs in kernel mode. Writes read back; Count (9)
  // comes from the clock. JS: without the cycles of the instructions before it
  // in its block, which the loop has not taken from downcount yet.
  var COP0 = new Int32Array(32)
  var COP0_CTRL = new Int32Array(32)

  function Int_Cop0(op) {
    var rt = (op >>> 16) & 0x1f
    var rd = (op >>> 11) & 0x1f
    switch ((op >>> 21) & 0x1f) {
      case 0: // mfc0
        if (rt !== 0) {
          R[rt] = rd === 9 ? lo32(CoreTiming_GetTicks()) : COP0[rd]
        }
        break
      case 2: // cfc0
        if (rt !== 0) {
          R[rt] = COP0_CTRL[rd]
        }
        break
      case 6: // ctc0
        COP0_CTRL[rd] = R[rt]
        break
      case 4: // mtc0
        COP0[rd] = R[rt]
        break
      case 10: // rdpgpr
        if (rt !== 0) {
          R[rt] = R[rd]
        }
        break
      case 11: // mfmc0 (di, ei)
        if (rt !== 0) {
          R[rt] = COP0[12]
        }
        break
      case 14: // wrpgpr
        if (rd !== 0) {
          R[rd] = R[rt]
        }
        break
    }
  }

  // Back from an exception: to ErrorEPC if ERL is set in Status, and clears only
  // that, or else to EPC. It has no delay slot.
  function Int_Eret() {
    if ((COP0[12] & 4) !== 0) {
      R[REG_PC] = COP0[30]
      COP0[12] &= ~4
    } else {
      R[REG_PC] = COP0[14]
      COP0[12] &= ~2
    }
    R[REG_LLBIT] = 0
  }

  // Int_RType2
  function Int_clz(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = clz32(R[(op >>> 21) & 0x1f])
    }
  }

  function Int_clo(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = clz32(~R[(op >>> 21) & 0x1f])
    }
  }

  // Int_MulDivType. The high word of a product: the Number a * b is off by less
  // than 2^11, so without the low word it rounds to the right multiple of 2^32.
  function int_mulhi(a, b, lo) {
    return Math.floor((a * b - (lo >>> 0)) / 4294967296 + 0.5) | 0
  }

  function Int_mult(op) {
    var a = R[(op >>> 21) & 0x1f]
    var b = R[(op >>> 16) & 0x1f]
    var lo = imul(a, b)
    R[REG_LO] = lo
    R[REG_HI] = int_mulhi(a, b, lo)
  }

  function Int_multu(op) {
    var a = R[(op >>> 21) & 0x1f]
    var b = R[(op >>> 16) & 0x1f]
    var lo = imul(a, b)
    R[REG_LO] = lo
    R[REG_HI] = int_mulhi(a >>> 0, b >>> 0, lo)
  }

  function int_accumulate(lo, hi) {
    var sum = (R[REG_LO] >>> 0) + (lo >>> 0)
    R[REG_LO] = sum
    R[REG_HI] = R[REG_HI] + hi + (sum >= 4294967296 ? 1 : 0)
  }

  function int_subtract(lo, hi) {
    var old = R[REG_LO] >>> 0
    R[REG_LO] = old - (lo >>> 0)
    R[REG_HI] = R[REG_HI] - hi - (old < lo >>> 0 ? 1 : 0)
  }

  function Int_madd(op) {
    var a = R[(op >>> 21) & 0x1f]
    var b = R[(op >>> 16) & 0x1f]
    var lo = imul(a, b)
    int_accumulate(lo, int_mulhi(a, b, lo))
  }

  function Int_maddu(op) {
    var a = R[(op >>> 21) & 0x1f]
    var b = R[(op >>> 16) & 0x1f]
    var lo = imul(a, b)
    int_accumulate(lo, int_mulhi(a >>> 0, b >>> 0, lo))
  }

  function Int_msub(op) {
    var a = R[(op >>> 21) & 0x1f]
    var b = R[(op >>> 16) & 0x1f]
    var lo = imul(a, b)
    int_subtract(lo, int_mulhi(a, b, lo))
  }

  function Int_msubu(op) {
    var a = R[(op >>> 21) & 0x1f]
    var b = R[(op >>> 16) & 0x1f]
    var lo = imul(a, b)
    int_subtract(lo, int_mulhi(a >>> 0, b >>> 0, lo))
  }

  function Int_mfhi(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = R[REG_HI]
    }
  }

  function Int_mthi(op) {
    R[REG_HI] = R[(op >>> 21) & 0x1f]
  }

  function Int_mflo(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = R[REG_LO]
    }
  }

  function Int_mtlo(op) {
    R[REG_LO] = R[(op >>> 21) & 0x1f]
  }

  function Int_div(op) {
    var a = R[(op >>> 21) & 0x1f]
    var b = R[(op >>> 16) & 0x1f]
    if (b !== 0) {
      // The one overflow, 0x80000000 / -1, comes out as in the hardware.
      R[REG_LO] = a / b
      R[REG_HI] = a % b
    } else {
      R[REG_LO] = a < 0 ? 1 : -1
      R[REG_HI] = a
    }
  }

  function Int_divu(op) {
    var a = R[(op >>> 21) & 0x1f] >>> 0
    var b = R[(op >>> 16) & 0x1f] >>> 0
    if (b !== 0) {
      R[REG_LO] = a / b
      R[REG_HI] = a % b
    } else {
      R[REG_LO] = a <= 0xffff ? 0xffff : -1
      R[REG_HI] = a
    }
  }

  // Int_ShiftType. Of the unused field only the low bit counts, and turns a
  // shift to the right into a rotation (cpu/cpu_alu/shift_encodings).
  function int_rotr(x, n) {
    return (x >>> (n & 31)) | (x << (-n & 31))
  }

  function Int_sll(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = R[(op >>> 16) & 0x1f] << ((op >>> 6) & 0x1f)
    }
  }

  function Int_srl(op) {
    var rd = (op >>> 11) & 0x1f
    var sa = (op >>> 6) & 0x1f
    if (rd !== 0) {
      R[rd] =
        (op & (1 << 21)) !== 0
          ? int_rotr(R[(op >>> 16) & 0x1f], sa)
          : R[(op >>> 16) & 0x1f] >>> sa
    }
  }

  function Int_sra(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = R[(op >>> 16) & 0x1f] >> ((op >>> 6) & 0x1f)
    }
  }

  function Int_sllv(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = R[(op >>> 16) & 0x1f] << (R[(op >>> 21) & 0x1f] & 0x1f)
    }
  }

  function Int_srlv(op) {
    var rd = (op >>> 11) & 0x1f
    var sa = R[(op >>> 21) & 0x1f] & 0x1f
    if (rd !== 0) {
      R[rd] =
        (op & (1 << 6)) !== 0
          ? int_rotr(R[(op >>> 16) & 0x1f], sa)
          : R[(op >>> 16) & 0x1f] >>> sa
    }
  }

  function Int_srav(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = R[(op >>> 16) & 0x1f] >> (R[(op >>> 21) & 0x1f] & 0x1f)
    }
  }

  // Int_Allegrex and Int_Allegrex2
  function Int_seb(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = (R[(op >>> 16) & 0x1f] << 24) >> 24
    }
  }

  function int_bitrev(x) {
    x = ((x >>> 1) & 0x55555555) | ((x & 0x55555555) << 1)
    x = ((x >>> 2) & 0x33333333) | ((x & 0x33333333) << 2)
    x = ((x >>> 4) & 0x0f0f0f0f) | ((x & 0x0f0f0f0f) << 4)
    x = ((x >>> 8) & 0x00ff00ff) | ((x & 0x00ff00ff) << 8)
    return (x >>> 16) | (x << 16)
  }

  function Int_bitrev(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = int_bitrev(R[(op >>> 16) & 0x1f])
    }
  }

  function Int_seh(op) {
    var rd = (op >>> 11) & 0x1f
    if (rd !== 0) {
      R[rd] = (R[(op >>> 16) & 0x1f] << 16) >> 16
    }
  }

  function Int_wsbh(op) {
    var rd = (op >>> 11) & 0x1f
    var x = R[(op >>> 16) & 0x1f]
    if (rd !== 0) {
      R[rd] = ((x >>> 8) & 0x00ff00ff) | ((x & 0x00ff00ff) << 8)
    }
  }

  function Int_wsbw(op) {
    var rd = (op >>> 11) & 0x1f
    var x = R[(op >>> 16) & 0x1f]
    if (rd !== 0) {
      x = ((x >>> 8) & 0x00ff00ff) | ((x & 0x00ff00ff) << 8)
      R[rd] = (x >>> 16) | (x << 16)
    }
  }

  // Int_Special2: the interrupt enable flag, the same one of the functions
  // sceKernelCpuSuspendIntr and sceKernelCpuResumeIntr.
  function Int_mfic(op) {
    var rt = (op >>> 16) & 0x1f
    if (rt !== 0) {
      R[rt] = __InterruptsEnabled() ? 1 : 0
    }
  }

  function Int_mtic(op) {
    if ((R[(op >>> 16) & 0x1f] & 1) !== 0) {
      __EnableInterrupts()
    } else {
      __DisableInterrupts()
    }
  }

  // Int_Special3
  function Int_ext(op) {
    var rt = (op >>> 16) & 0x1f
    if (rt !== 0) {
      R[rt] =
        (R[(op >>> 21) & 0x1f] >>> ((op >>> 6) & 0x1f)) &
        (-1 >>> (31 - ((op >>> 11) & 0x1f)))
    }
  }

  function Int_ins(op) {
    var rt = (op >>> 16) & 0x1f
    var pos = (op >>> 6) & 0x1f
    var sourcemask
    if (rt !== 0) {
      // The size field holds the last bit: pos + size - 1.
      sourcemask = (-1 >>> (31 - ((op >>> 11) & 0x1f))) >>> pos
      R[rt] =
        (R[rt] & ~(sourcemask << pos)) |
        ((R[(op >>> 21) & 0x1f] & sourcemask) << pos)
    }
  }

  // The FPU. JS: PPSSPP puts the FPU of the computer in the mode of fcr31. The
  // browser only rounds to the nearest, so the other three modes are made from
  // that result and whether the exact one is above or below it. Flush to zero
  // works as in a real PSP (cpu/fpu/denormal): only for results, and before
  // rounding. The NaNs too: a new one is 0x7fc00000, and one that comes in goes
  // out, quiet, the first operand before the second.
  var FPU_NAN = 0x7fc00000

  function fpu_nan(x, y) {
    if ((x & 0x7fffffff) > 0x7f800000) {
      return x | 0x00400000
    }
    if ((y & 0x7fffffff) > 0x7f800000) {
      return y | 0x00400000
    }
    return FPU_NAN
  }

  // r is the nearest float, and side tells where the exact result is: 1 above
  // it, -1 below, 0 if it is exact. Returns the float for the mode.
  function fpu_directed(r, side, mode) {
    var bits
    if (side === 0 || mode === 0) {
      return r
    }
    if (mode === 1) {
      // Towards zero.
      if (r > 0 ? side > 0 : r < 0 ? side < 0 : true) {
        return r
      }
    } else if (mode === 2 ? side < 0 : side > 0) {
      return r
    }
    if (r === 0) {
      return side * 1.401298464324817e-45
    }
    i_f32[0] = r
    bits = i_s32[0]
    i_s32[0] = r > 0 === side > 0 ? bits + 1 : bits - 1
    return i_f32[0]
  }

  // a + b for any fcr31. Not for NaN.
  function fpu_add(a, b, fcr31) {
    var s = a + b
    var r = fround(s)
    var mode = fcr31 & 3
    var t
    var err
    if (
      (fcr31 & FCR31_FS) !== 0 &&
      s < FLT_MIN &&
      s > -FLT_MIN &&
      a !== 0 &&
      b !== 0 &&
      s !== 0
    ) {
      return s < 0 ? -0 : 0
    }
    if (s === 0) {
      // Rounding down, only +0 + +0 gives +0.
      return mode === 3 && !(a === 0 && 1 / a > 0 && 1 / b > 0) ? -0 : r
    }
    if (mode === 0 || s === Infinity || s === -Infinity) {
      return r
    }
    // What s lost.
    t = s - a
    err = a - (s - t) + (b - t)
    return fpu_directed(
      r,
      s > r ? 1 : s < r ? -1 : err > 0 ? 1 : err < 0 ? -1 : 0,
      mode
    )
  }

  function fpu_mul(a, b, fcr31) {
    var p = a * b // exact
    var r = fround(p)
    if (
      (fcr31 & FCR31_FS) !== 0 &&
      p < FLT_MIN &&
      p > -FLT_MIN
    ) {
      return p < 0 ? -0 : p === 0 ? p : 0
    }
    return fpu_directed(r, p > r ? 1 : p < r ? -1 : 0, fcr31 & 3)
  }

  function fpu_div(a, b, fcr31) {
    var q = a / b
    var r = fround(q)
    var p
    var side
    if (
      (fcr31 & FCR31_FS) !== 0 &&
      q < FLT_MIN &&
      q > -FLT_MIN
    ) {
      return q < 0 ? -0 : q === 0 ? q : 0
    }
    if (b === 0 || q === Infinity || q === -Infinity) {
      return r
    }
    p = r * b // exact
    side = a > p ? 1 : a < p ? -1 : 0
    return fpu_directed(r, b < 0 ? -side : side, fcr31 & 3)
  }

  function fpu_sqrt(a, fcr31) {
    var r = fround(Math.sqrt(a))
    var p = r * r // exact
    return fpu_directed(r, a > p ? 1 : a < p ? -1 : 0, fcr31 & 3)
  }

  // Rounds a half to the even one.
  function fpu_roundEven(x) {
    var i = Math.floor(x)
    var d = x - i
    return d > 0.5 || (d === 0.5 && i % 2 !== 0) ? i + 1 : i
  }

  // At or past the limits of an int32 the result is the limit, and a NaN gives
  // the largest one.
  function SaturatedFloatToInt(d) {
    if (d >= 2147483648 || d !== d) {
      return 0x7fffffff
    }
    return d <= -2147483648 ? 0x80000000 | 0 : d | 0
  }

  // Int_FPU2op
  function Int_sqrts(op) {
    var fs = (op >>> 11) & 0x1f
    var fd = (op >>> 6) & 0x1f
    var a = F[fs]
    if (a !== a) {
      FI[fd] = FI[fs] | 0x00400000
    } else if (a < 0) {
      FI[fd] = FPU_NAN
    } else if ((R[REG_FCR31] & FCR31_MODE_MASK) === 0) {
      F[fd] = Math.sqrt(a)
    } else {
      F[fd] = fpu_sqrt(a, R[REG_FCR31])
    }
  }

  function Int_abss(op) {
    FI[(op >>> 6) & 0x1f] = FI[(op >>> 11) & 0x1f] & 0x7fffffff
  }

  function Int_movs(op) {
    FI[(op >>> 6) & 0x1f] = FI[(op >>> 11) & 0x1f]
  }

  function Int_negs(op) {
    FI[(op >>> 6) & 0x1f] = FI[(op >>> 11) & 0x1f] ^ 0x80000000
  }

  function Int_roundws(op) {
    FI[(op >>> 6) & 0x1f] = SaturatedFloatToInt(
      fpu_roundEven(F[(op >>> 11) & 0x1f])
    )
  }

  function Int_truncws(op) {
    FI[(op >>> 6) & 0x1f] = SaturatedFloatToInt(F[(op >>> 11) & 0x1f])
  }

  function Int_ceilws(op) {
    FI[(op >>> 6) & 0x1f] = SaturatedFloatToInt(
      Math.ceil(F[(op >>> 11) & 0x1f])
    )
  }

  function Int_floorws(op) {
    FI[(op >>> 6) & 0x1f] = SaturatedFloatToInt(
      Math.floor(F[(op >>> 11) & 0x1f])
    )
  }

  function Int_cvtsw(op) {
    var i = FI[(op >>> 11) & 0x1f]
    var r = fround(i)
    if ((R[REG_FCR31] & 3) !== 0) {
      r = fpu_directed(r, i > r ? 1 : i < r ? -1 : 0, R[REG_FCR31] & 3)
    }
    F[(op >>> 6) & 0x1f] = r
  }

  // Follows the rounding mode, unlike the four above.
  function Int_cvtws(op) {
    var f = F[(op >>> 11) & 0x1f]
    var mode = R[REG_FCR31] & 3
    FI[(op >>> 6) & 0x1f] = SaturatedFloatToInt(
      mode === 0
        ? fpu_roundEven(f)
        : mode === 1
          ? f
          : mode === 2
            ? Math.ceil(f)
            : Math.floor(f)
    )
  }

  // Int_FPUComp: bit 0 of the condition is true for unordered, bit 1 for equal
  // and bit 2 for less.
  function Int_FPUComp(op) {
    var a = F[(op >>> 11) & 0x1f]
    var b = F[(op >>> 16) & 0x1f]
    var cond
    if (a !== a || b !== b) {
      cond = op & 1
    } else {
      cond = ((op & 2) !== 0 && a === b) || ((op & 4) !== 0 && a < b) ? 1 : 0
    }
    R[REG_FPCOND] = cond
  }

  // Int_FPU3op
  function Int_adds(op) {
    var fs = (op >>> 11) & 0x1f
    var ft = (op >>> 16) & 0x1f
    var r = F[fs] + F[ft]
    if (r !== r) {
      FI[(op >>> 6) & 0x1f] = fpu_nan(FI[fs], FI[ft])
    } else {
      F[(op >>> 6) & 0x1f] =
        (R[REG_FCR31] & FCR31_MODE_MASK) === 0
          ? r
          : fpu_add(F[fs], F[ft], R[REG_FCR31])
    }
  }

  function Int_subs(op) {
    var fs = (op >>> 11) & 0x1f
    var ft = (op >>> 16) & 0x1f
    var r = F[fs] - F[ft]
    if (r !== r) {
      FI[(op >>> 6) & 0x1f] = fpu_nan(FI[fs], FI[ft])
    } else {
      F[(op >>> 6) & 0x1f] =
        (R[REG_FCR31] & FCR31_MODE_MASK) === 0
          ? r
          : fpu_add(F[fs], -F[ft], R[REG_FCR31])
    }
  }

  function Int_muls(op) {
    var fs = (op >>> 11) & 0x1f
    var ft = (op >>> 16) & 0x1f
    var r = F[fs] * F[ft]
    if (r !== r) {
      FI[(op >>> 6) & 0x1f] = fpu_nan(FI[fs], FI[ft])
    } else {
      F[(op >>> 6) & 0x1f] =
        (R[REG_FCR31] & FCR31_MODE_MASK) === 0
          ? r
          : fpu_mul(F[fs], F[ft], R[REG_FCR31])
    }
  }

  function Int_divs(op) {
    var fs = (op >>> 11) & 0x1f
    var ft = (op >>> 16) & 0x1f
    var a = F[fs]
    var b = F[ft]
    var r = a / b
    // The only exception of the FPU that is done: division by zero, for a
    // finite number. The trap is on in the threads of the PSP (fcr31 is
    // 0x00000e00), but games divide by zero all the time, so it is never taken.
    var fcr31 = R[REG_FCR31] & ~FCR31_CAUSE_DIV_BY_ZERO
    if (b === 0 && a !== 0 && a - a === 0) {
      fcr31 |= FCR31_CAUSE_DIV_BY_ZERO
      if ((fcr31 & FCR31_ENABLE_DIV_BY_ZERO) === 0) {
        fcr31 |= FCR31_FLAG_DIV_BY_ZERO
      }
    }
    R[REG_FCR31] = fcr31
    if (r !== r) {
      FI[(op >>> 6) & 0x1f] = fpu_nan(FI[fs], FI[ft])
    } else {
      F[(op >>> 6) & 0x1f] =
        (fcr31 & FCR31_MODE_MASK) === 0 ? r : fpu_div(a, b, fcr31)
    }
  }

  function Int_Interrupt() {
    // Not likely to be used by a game.
  }

  function Int_Illegal() {
    Core_ExecException(R[REG_PC], R[REG_PC], EXCEPTION_ILLEGAL)
  }

  // MIPSTables.cpp. A table has one entry for each value of its field: an
  // instruction, a number (another table, one of the encodings below), or null.
  // JS: they are flattened at the start: the first six bits give the field to
  // look at and where its entries start, so an instruction is found with two
  // or four reads (int_index).
  var MIPS_ENC_Spec = 64
  var MIPS_ENC_Spe2 = 65
  var MIPS_ENC_Spe3 = 66
  var MIPS_ENC_RegI = 67
  var MIPS_ENC_Cop0 = 68
  var MIPS_ENC_Cop0CO = 69
  var MIPS_ENC_Cop1 = 70
  var MIPS_ENC_Cop1BC = 71
  var MIPS_ENC_Cop1S = 72
  var MIPS_ENC_Cop1W = 73
  var MIPS_ENC_Cop2 = 74
  var MIPS_ENC_Cop2BC2 = 75
  var MIPS_ENC_VFPU0 = 76
  var MIPS_ENC_VFPU1 = 77
  var MIPS_ENC_VFPU3 = 78
  var MIPS_ENC_VFPU4Jump = 79
  var MIPS_ENC_VFPU7 = 80
  var MIPS_ENC_VFPU4 = 81
  var MIPS_ENC_VFPU5 = 82
  var MIPS_ENC_VFPU6 = 83
  var MIPS_ENC_VFPUMatrix1 = 84
  var MIPS_ENC_VFPU9 = 85
  var MIPS_ENC_ALLEGREX0 = 86
  var MIPS_NUM_ENCODINGS = 87

  var int_shift = new Uint8Array(MIPS_NUM_ENCODINGS)
  var int_mask = new Uint8Array(MIPS_NUM_ENCODINGS)
  var int_base = new Uint16Array(MIPS_NUM_ENCODINGS)
  var int_next = new Uint8Array(1024) // the table to go on with, or 0
  var int_kind = new Uint8Array(1024)
  var int_cycles = new Uint8Array(1024)
  var int_func = []
  var int_info = []

  // The place of an instruction in those arrays.
  function int_index(op) {
    var p = op >>> 26
    var i = int_base[p] + ((op >>> int_shift[p]) & int_mask[p])
    p = int_next[i]
    if (p !== 0) {
      i = int_base[p] + ((op >>> int_shift[p]) & int_mask[p])
      p = int_next[i]
      if (p !== 0) {
        i = int_base[p] + ((op >>> int_shift[p]) & int_mask[p])
      }
    }
    return i
  }

  function MIPSTables_GetInfo(op) {
    return int_info[int_index(op)]
  }

  function MIPSGetInfo(op) {
    return int_info[int_index(op)]
  }

  function Interpreter_GetFunc(op) {
    return int_func[int_index(op)]
  }

  function MIPSGetInstructionCycleEstimate(op) {
    return int_cycles[int_index(op)]
  }

  function MIPSGetMemoryAccessSize(op) {
    var flags = int_info[int_index(op)].flags
    if ((flags & (IN_MEM | OUT_MEM)) === 0) {
      return 0
    }
    switch (flags & MEMTYPE_MASK) {
      case MEMTYPE_BYTE:
        return 1
      case MEMTYPE_HWORD:
        return 2
      case MEMTYPE_WORD:
      case MEMTYPE_FLOAT:
        return 4
      case MEMTYPE_VQUAD:
        return 16
    }
    return 0
  }

  // MIPSInfo: an instruction takes one cycle, or two in the VFPU.
  function int_instr(func, flags, flags2, cycles) {
    var kind = INT_KIND_NORMAL
    flags2 = flags2 || 0
    if (func === null) {
      kind = INT_KIND_ILLEGAL
      func = Int_Illegal
    } else if ((flags & DELAYSLOT) !== 0) {
      kind = INT_KIND_BRANCH
    } else if (
      (flags2 & (IS_SYSCALL | ENDS_BLOCK)) !== 0 ||
      func === Int_Break
    ) {
      kind = INT_KIND_END
    }
    return {
      func: func,
      flags: flags,
      flags2: flags2,
      cycles: cycles || ((flags & IS_VFPU) !== 0 ? 2 : 1),
      kind: kind,
    }
  }

  function int_buildTables() {
    var I = int_instr
    var bad = I(null, BAD_INSTRUCTION)
    var place = 0

    function addTable(encoding, shift, bits, entries) {
      var size = 1 << bits
      var i
      var e
      int_shift[encoding] = shift
      int_mask[encoding] = size - 1
      int_base[encoding] = place
      for (i = 0; i < size; i++) {
        e = entries[i]
        if (typeof e === "number") {
          int_next[place] = e
          e = bad
        }
        e = e || bad
        int_info[place] = e
        int_func[place] = e.func
        int_kind[place] = e.kind
        int_cycles[place] = e.cycles
        place++
      }
    }

    // The same instruction n times.
    function times(n, e) {
      var list = []
      while (n--) {
        list.push(e)
      }
      return list
    }

    var no = null
    var no4 = [no, no, no, no]
    var no8 = no4.concat(no4)

    var BRANCH = IS_CONDBRANCH | IN_IMM16 | DELAYSLOT
    var LOAD = IN_MEM | IN_IMM16 | IN_RS_ADDR
    var STORE = IN_IMM16 | IN_RS_ADDR | OUT_MEM
    var IMM = IN_RS | IN_IMM16 | OUT_RT
    var REG3 = IN_RS | IN_RT | OUT_RD
    var MUL = IN_RS | IN_RT
    var V_LS = IS_VFPU | VFPU_NO_PREFIX
    var V_OUT = OUT_OTHER | IS_VFPU | OUT_EAT_PREFIX
    var V_OP = IN_OTHER | V_OUT
    var FCMP = I(Int_FPUComp, OUT_FPUFLAG | IS_FPU, IN_FS | IN_FT)
    var FCMP0 = I(Int_FPUComp, OUT_FPUFLAG | IS_FPU)
    var i

    var tableImmediate = [
      // 0
      MIPS_ENC_Spec,
      MIPS_ENC_RegI,
      I(Int_j, IS_JUMP | IN_IMM26 | DELAYSLOT),
      I(Int_jal, IS_JUMP | IN_IMM26 | OUT_RA | DELAYSLOT),
      I(Int_beq, BRANCH | IN_RS | IN_RT | CONDTYPE_EQ),
      I(Int_bne, BRANCH | IN_RS | IN_RT | CONDTYPE_NE),
      I(Int_blez, BRANCH | IN_RS | CONDTYPE_LEZ),
      I(Int_bgtz, BRANCH | IN_RS | CONDTYPE_GTZ),
      // 8
      I(Int_addiu, IMM), // addi: the exception on overflow is not done
      I(Int_addiu, IMM),
      I(Int_slti, IMM),
      I(Int_sltiu, IMM),
      I(Int_andi, IMM),
      I(Int_ori, IMM),
      I(Int_xori, IMM),
      I(Int_lui, IN_IMM16 | OUT_RT),
      // 16
      MIPS_ENC_Cop0,
      MIPS_ENC_Cop1,
      MIPS_ENC_Cop2,
      no,
      I(Int_beql, BRANCH | IN_RS | IN_RT | LIKELY | CONDTYPE_EQ),
      I(Int_bnel, BRANCH | IN_RS | IN_RT | LIKELY | CONDTYPE_NE),
      I(Int_blezl, BRANCH | IN_RS | LIKELY | CONDTYPE_LEZ),
      I(Int_bgtzl, BRANCH | IN_RS | LIKELY | CONDTYPE_GTZ),
      // 24
      MIPS_ENC_VFPU0,
      MIPS_ENC_VFPU1,
      no, // the instructions of PPSSPP itself (replacements)
      MIPS_ENC_VFPU3,
      MIPS_ENC_Spe2,
      no,
      no,
      MIPS_ENC_Spe3,
      // 32
      I(Int_lb, LOAD | OUT_RT | MEMTYPE_BYTE),
      I(Int_lh, LOAD | OUT_RT | MEMTYPE_HWORD),
      I(Int_lwl, LOAD | IN_RT | OUT_RT | MEMTYPE_WORD),
      I(Int_lw, LOAD | OUT_RT | MEMTYPE_WORD),
      I(Int_lbu, LOAD | OUT_RT | MEMTYPE_BYTE),
      I(Int_lhu, LOAD | OUT_RT | MEMTYPE_HWORD),
      I(Int_lwr, LOAD | IN_RT | OUT_RT | MEMTYPE_WORD),
      no,
      // 40
      I(Int_sb, STORE | IN_RT | MEMTYPE_BYTE),
      I(Int_sh, STORE | IN_RT | MEMTYPE_HWORD),
      I(Int_swl, STORE | IN_RT | MEMTYPE_WORD),
      I(Int_sw, STORE | IN_RT | MEMTYPE_WORD),
      no, // only the Media Engine has it
      no,
      I(Int_swr, STORE | IN_RT | MEMTYPE_WORD),
      I(Int_Cache, LOAD),
      // 48
      I(Int_ll, LOAD | OUT_RT | OUT_OTHER | MEMTYPE_WORD),
      I(Int_lwc1, LOAD | MEMTYPE_FLOAT | IS_FPU, OUT_FT),
      I(Int_lvs, LOAD | OUT_OTHER | V_LS | MEMTYPE_FLOAT),
      no,
      MIPS_ENC_VFPU4Jump,
      I(Int_lvlrq, LOAD | OUT_OTHER | V_LS | MEMTYPE_VQUAD),
      I(Int_lvq, LOAD | OUT_OTHER | V_LS | MEMTYPE_VQUAD),
      MIPS_ENC_VFPU5,
      // 56
      I(Int_sc, STORE | IN_OTHER | IN_RT | OUT_RT | MEMTYPE_WORD),
      I(Int_swc1, STORE | MEMTYPE_FLOAT | IS_FPU, IN_FT),
      I(Int_svs, STORE | IN_OTHER | V_LS | MEMTYPE_FLOAT),
      no,
      MIPS_ENC_VFPU6,
      I(Int_svlrq, STORE | IN_OTHER | V_LS | MEMTYPE_VQUAD),
      I(Int_svq, STORE | IN_OTHER | V_LS | MEMTYPE_VQUAD),
      I(Int_Vflush, IS_VFPU | VFPU_NO_PREFIX),
    ]

    var tableSpecial = [
      I(Int_sll, OUT_RD | IN_RT | IN_SA),
      no,
      I(Int_srl, OUT_RD | IN_RT | IN_SA),
      I(Int_sra, OUT_RD | IN_RT | IN_SA),
      I(Int_sllv, OUT_RD | IN_RT | IN_RS_SHIFT),
      no,
      I(Int_srlv, OUT_RD | IN_RT | IN_RS_SHIFT),
      I(Int_srav, OUT_RD | IN_RT | IN_RS_SHIFT),
      // 8
      I(Int_jr, IS_JUMP | IN_RS | DELAYSLOT),
      I(Int_jalr, IS_JUMP | IN_RS | OUT_RD | DELAYSLOT),
      I(Int_movz, REG3 | IS_CONDMOVE | CONDTYPE_EQ),
      I(Int_movn, REG3 | IS_CONDMOVE | CONDTYPE_NE),
      I(Int_Syscall, IN_MEM | IN_OTHER | OUT_MEM | OUT_OTHER, IS_SYSCALL),
      I(Int_Break, 0),
      no,
      I(Int_Sync, 0),
      // 16
      I(Int_mfhi, OUT_RD, IN_HI),
      I(Int_mthi, IN_RS, OUT_HI),
      I(Int_mflo, OUT_RD, IN_LO),
      I(Int_mtlo, IN_RS, OUT_LO),
      no,
      no,
      I(Int_clz, OUT_RD | IN_RS),
      I(Int_clo, OUT_RD | IN_RS),
      // 24
      I(Int_mult, MUL, OUT_HI | OUT_LO),
      I(Int_multu, MUL, OUT_HI | OUT_LO),
      I(Int_div, MUL, OUT_HI | OUT_LO),
      I(Int_divu, MUL, OUT_HI | OUT_LO),
      I(Int_madd, MUL, IN_HI | IN_LO | OUT_HI | OUT_LO),
      I(Int_maddu, MUL, IN_HI | IN_LO | OUT_HI | OUT_LO),
      no,
      no,
      // 32
      I(Int_addu, REG3), // add: the exception on overflow is not done
      I(Int_addu, REG3),
      I(Int_subu, REG3), // sub
      I(Int_subu, REG3),
      I(Int_and, REG3),
      I(Int_or, REG3),
      I(Int_xor, REG3),
      I(Int_nor, REG3),
      // 40
      no,
      no,
      I(Int_slt, REG3),
      I(Int_sltu, REG3),
      I(Int_max, REG3),
      I(Int_min, REG3),
      I(Int_msub, MUL, IN_HI | IN_LO | OUT_HI | OUT_LO),
      I(Int_msubu, MUL, IN_HI | IN_LO | OUT_HI | OUT_LO),
      // 48: the traps (tge, tgeu, tlt, tltu, teq, tne) are not done in PPSSPP
    ]

    var tableSpecial2 = times(64, no)
    var tableSpecial3 = times(64, no)
    var tableRegImm = times(32, no)
    var tableCop0CO = times(64, no)
    var tableCop1S
    var tableCop1W = times(64, no)
    var tableALLEGREX0 = []

    // halt (0) is only for the Media Engine
    tableSpecial2[36] = I(Int_mfic, OUT_RT | OUT_OTHER)
    tableSpecial2[38] = I(Int_mtic, IN_RT | OUT_OTHER)

    tableSpecial3[0] = I(Int_ext, IN_RS | OUT_RT)
    tableSpecial3[4] = I(Int_ins, IN_RS | IN_RT | OUT_RT)
    tableSpecial3[24] = I(Int_Sync, 0) // does nothing
    tableSpecial3[32] = MIPS_ENC_ALLEGREX0

    // bltz, bgez, bltzl, bgezl, and at 16 the ones that link
    for (i = 0; i < 4; i++) {
      tableRegImm[i] = I(
        Int_RelBranchRI,
        BRANCH |
          IN_RS |
          (i & 2 ? LIKELY : 0) |
          (i & 1 ? CONDTYPE_GEZ : CONDTYPE_LTZ)
      )
      tableRegImm[16 + i] = I(
        Int_RelBranchRI,
        tableRegImm[i].flags | OUT_RA
      )
    }

    tableCop0CO[24] = I(Int_Eret, 0, ENDS_BLOCK)

    var tableCop0 = [
      I(Int_Cop0, OUT_RT), // mfc0
      no,
      I(Int_Cop0, OUT_RT), // cfc0
      no,
      I(Int_Cop0, IN_RT), // mtc0
      no,
      I(Int_Cop0, IN_RT), // ctc0
      no,
      // 8
      no,
      no,
      I(Int_Cop0, OUT_RT), // rdpgpr
      I(Int_Cop0, OUT_RT), // mfmc0
      no,
      no,
      I(Int_Cop0, IN_RT), // wrpgpr
      no,
    ].concat(times(16, MIPS_ENC_Cop0CO))

    var tableCop1 = [
      I(Int_mfc1, OUT_RT | IS_FPU, IN_FS),
      no,
      I(Int_cfc1, IN_OTHER | IN_FPUFLAG | OUT_RT | IS_FPU),
      no,
      I(Int_mtc1, IN_RT | IS_FPU, OUT_FS),
      no,
      I(Int_ctc1, IN_RT | OUT_FPUFLAG | OUT_OTHER | IS_FPU),
      no,
      // 8
      MIPS_ENC_Cop1BC,
    ].concat(no4, no, no, no, [
      // 16
      MIPS_ENC_Cop1S,
      no,
      no,
      no,
      MIPS_ENC_Cop1W,
    ])

    var FBRANCH = BRANCH | IN_FPUFLAG | IS_FPU
    var tableCop1BC = [
      I(Int_FPUBranch, FBRANCH | CONDTYPE_FPUFALSE),
      I(Int_FPUBranch, FBRANCH | CONDTYPE_FPUTRUE),
      I(Int_FPUBranch, FBRANCH | LIKELY | CONDTYPE_FPUFALSE),
      I(Int_FPUBranch, FBRANCH | LIKELY | CONDTYPE_FPUTRUE),
    ]

    tableCop1S = [
      I(Int_adds, IS_FPU, OUT_FD | IN_FS | IN_FT),
      I(Int_subs, IS_FPU, OUT_FD | IN_FS | IN_FT),
      I(Int_muls, IS_FPU, OUT_FD | IN_FS | IN_FT),
      I(Int_divs, IS_FPU, OUT_FD | IN_FS | IN_FT, 29),
      I(Int_sqrts, IS_FPU, OUT_FD | IN_FS),
      I(Int_abss, IS_FPU, OUT_FD | IN_FS),
      I(Int_movs, IS_FPU, OUT_FD | IN_FS),
      I(Int_negs, IS_FPU, OUT_FD | IN_FS),
      // 8
      no,
      no,
      no,
      no,
      I(Int_roundws, IS_FPU, OUT_FD | IN_FS),
      I(Int_truncws, IS_FPU, OUT_FD | IN_FS),
      I(Int_ceilws, IS_FPU, OUT_FD | IN_FS),
      I(Int_floorws, IS_FPU, OUT_FD | IN_FS),
    ].concat(no8, no8, no4, [
      // 36
      I(Int_cvtws, IS_FPU, OUT_FD | IN_FS),
      no,
      I(Int_Interrupt, 0), // dis.int
      no,
    ], no8)
    // 48: c.f.s to c.ngt.s
    for (i = 0; i < 16; i++) {
      tableCop1S.push((i & 7) === 0 ? FCMP0 : FCMP)
    }
    tableCop1W[32] = I(Int_cvtsw, IS_FPU, OUT_FD | IN_FS)

    var tableCop2 = [
      no, // mfc2
      no,
      no, // cfc2
      I(Int_mfv, IN_OTHER | IN_VFPU_CC | OUT_RT | IS_VFPU),
      no, // mtc2
      no,
      no, // ctc2
      I(Int_mtv, IN_RT | OUT_VFPU_CC | OUT_OTHER | IS_VFPU | OUT_VFPU_PREFIX),
      // 8
      MIPS_ENC_Cop2BC2,
    ]

    var VBRANCH = BRANCH | IN_VFPU_CC | IS_VFPU
    var tableCop2BC2 = [
      I(Int_VBranch, VBRANCH),
      I(Int_VBranch, VBRANCH),
      I(Int_VBranch, VBRANCH | LIKELY),
      I(Int_VBranch, VBRANCH | LIKELY),
    ]

    var tableVFPU0 = [
      I(Int_vadd, V_OP),
      I(Int_vsub, V_OP),
      I(Int_Vsbn, V_OP),
      no,
      no,
      no,
      no,
      I(Int_vdiv, V_OP),
    ]

    var tableVFPU1 = [
      I(Int_vmul, V_OP),
      I(Int_VDot, V_OP),
      I(Int_VScl, V_OP),
      no,
      I(Int_VHdp, V_OP),
      I(Int_Vcrs, V_OP),
      I(Int_Vdet, V_OP),
      no,
    ]

    var tableVFPU3 = [
      I(Int_Vcmp, IN_OTHER | OUT_VFPU_CC | IS_VFPU | OUT_EAT_PREFIX),
      no,
      I(Int_Vminmax, V_OP), // vmin
      I(Int_Vminmax, V_OP), // vmax
      no,
      I(Int_Vscmp, V_OP),
      I(Int_Vsge, V_OP),
      I(Int_Vslt, V_OP),
    ]

    var tableVFPU4Jump = [
      MIPS_ENC_VFPU4,
      MIPS_ENC_VFPU7,
      MIPS_ENC_VFPU9,
      I(Int_Vcst, V_OUT),
    ].concat(
      no4,
      no8,
      // 16: vf2in, vf2iz, vf2iu, vf2id
      times(4, I(Int_Vf2i, V_OP)),
      I(Int_Vi2f, V_OP),
      I(Int_Vcmov, V_OP | IN_VFPU_CC),
      no,
      no,
      // 24
      times(8, I(Int_Vwbn, V_OP))
    )

    var tableVFPU7 = [
      I(Int_Vrnds, V_OP),
      I(Int_VrndX, V_OP), // vrndi
      I(Int_VrndX, V_OP), // vrndf1
      I(Int_VrndX, V_OP), // vrndf2
    ].concat(
      no4,
      no8,
      // 16
      no,
      no,
      I(Int_Vf2h, V_OP),
      I(Int_Vh2f, V_OP),
      no,
      no,
      I(Int_Vsbz, V_OP),
      I(Int_Vlgb, V_OP),
      // 24: vuc2ifs, vc2i, vus2i, vs2i
      times(4, I(Int_Vx2i, V_OP)),
      // 28: vi2uc, vi2c, vi2us, vi2s
      times(4, I(Int_Vi2x, V_OP))
    )

    var VV2 = I(Int_VV2Op, V_OP)
    var tableVFPU4 = [
      VV2, // vmov
      VV2, // vabs
      VV2, // vneg
      I(Int_Vidt, V_OUT),
      VV2, // vsat0
      VV2, // vsat1
      I(Int_VVectorInit, V_OUT), // vzero
      I(Int_VVectorInit, V_OUT), // vone
    ].concat(
      no8,
      // 16: vrcp, vrsq, vsin, vcos, vexp2, vlog2, vsqrt, vasin
      times(8, VV2),
      VV2, // vnrcp
      no,
      VV2, // vnsin
      no,
      VV2 // vrexp2
    )

    var VPFX = I(Int_VPFX, IN_IMM16 | OUT_OTHER | IS_VFPU)
    var VIIM = I(Int_Viim, IN_IMM16 | V_OUT)
    var tableVFPU5 = times(6, VPFX).concat(times(2, VIIM))

    var tableVFPU6 = times(4, I(Int_Vmmul, V_OP)).concat(
      times(12, I(Int_Vtfm, V_OP)), // vtfm2 to 4, vhtfm2 to 4
      times(4, I(Int_Vmscl, V_OP)),
      times(4, I(Int_CrossQuat, V_OP)), // vcrsp.t, vqmul.q
      no4,
      MIPS_ENC_VFPUMatrix1,
      I(Int_Vrot, V_OP)
    )

    var tableVFPUMatrixSet1 = [
      I(Int_Vmmov, V_OP),
      no,
      no,
      I(Int_VMatrixInit, V_OUT), // vmidt
      no,
      no,
      I(Int_VMatrixInit, V_OUT), // vmzero
      I(Int_VMatrixInit, V_OUT), // vmone
    ]

    var tableVFPU9 = [
      I(Int_Vsrt1, V_OP),
      I(Int_Vsrt2, V_OP),
      I(Int_Vbfy, V_OP), // vbfy1
      I(Int_Vbfy, V_OP), // vbfy2
      I(Int_Vocp, V_OP),
      I(Int_Vsocp, V_OP),
      I(Int_Vfad, V_OP),
      I(Int_Vavg, V_OP),
      // 8
      I(Int_Vsrt3, V_OP),
      I(Int_Vsrt4, V_OP),
      I(Int_Vsgn, V_OP),
      no,
      no,
      no,
      no,
      no,
      // 16
      I(Int_Vmfvc, IN_OTHER | IN_VFPU_CC | OUT_OTHER | IS_VFPU),
      I(
        Int_Vmtvc,
        IN_OTHER | OUT_VFPU_CC | OUT_OTHER | IS_VFPU | OUT_VFPU_PREFIX
      ),
    ].concat(no4, no, no, no, [
      // 25
      I(Int_ColorConv, V_OP), // vt4444
      I(Int_ColorConv, V_OP), // vt5551
      I(Int_ColorConv, V_OP), // vt5650
    ])

    // Only some bits are decoded, so every value is one of the five
    // (AllegrexBitOp).
    var WSBH = I(Int_wsbh, IN_RT | OUT_RD)
    var WSBW = I(Int_wsbw, IN_RT | OUT_RD)
    var SEB = I(Int_seb, IN_RT | OUT_RD)
    var BITREV = I(Int_bitrev, IN_RT | OUT_RD)
    var SEH = I(Int_seh, IN_RT | OUT_RD)
    for (i = 0; i < 32; i++) {
      if (i < 16) {
        tableALLEGREX0[i] = i & 1 ? WSBW : WSBH
      } else {
        tableALLEGREX0[i] = i & 4 ? BITREV : i & 8 ? SEH : SEB
      }
    }

    for (i = 0; i < 64; i++) {
      if (typeof tableImmediate[i] !== "number") {
        addTable(i, 0, 0, [tableImmediate[i]])
      }
    }

    // The ones that start at a primary opcode, then those they lead to.
    addTable(0, 0, 6, tableSpecial)
    addTable(1, 16, 5, tableRegImm)
    addTable(16, 21, 5, tableCop0)
    addTable(17, 21, 5, tableCop1)
    addTable(18, 21, 5, tableCop2)
    addTable(24, 23, 3, tableVFPU0)
    addTable(25, 23, 3, tableVFPU1)
    addTable(27, 23, 3, tableVFPU3)
    addTable(28, 0, 6, tableSpecial2)
    addTable(31, 0, 6, tableSpecial3)
    addTable(52, 21, 5, tableVFPU4Jump)
    addTable(55, 23, 3, tableVFPU5)
    addTable(60, 21, 5, tableVFPU6)
    addTable(MIPS_ENC_Cop0CO, 0, 6, tableCop0CO)
    addTable(MIPS_ENC_Cop1BC, 16, 5, tableCop1BC)
    addTable(MIPS_ENC_Cop1S, 0, 6, tableCop1S)
    addTable(MIPS_ENC_Cop1W, 0, 6, tableCop1W)
    addTable(MIPS_ENC_Cop2BC2, 16, 2, tableCop2BC2)
    addTable(MIPS_ENC_VFPU7, 16, 5, tableVFPU7)
    addTable(MIPS_ENC_VFPU4, 16, 5, tableVFPU4)
    addTable(MIPS_ENC_VFPUMatrix1, 16, 4, tableVFPUMatrixSet1)
    addTable(MIPS_ENC_VFPU9, 16, 5, tableVFPU9)
    addTable(MIPS_ENC_ALLEGREX0, 6, 5, tableALLEGREX0)
  }

  int_buildTables()

  // The loop. The JIT only looks at downcount between blocks, so this one stops
  // at the same places, and the events happen at the same instruction with both.
  // A block goes on past a conditional branch that is not taken, with limits.
  var IR_MAX_CONTINUED_INSTRUCTIONS = 96
  var IR_MAX_CONTINUED_BRANCHES = 6

  // A branch that a block may go on past: not likely, and not one decided by
  // its registers (beq zero, zero).
  function IsContinuableBranch(op) {
    var rs = (op >>> 21) & 0x1f
    var rt = (op >>> 16) & 0x1f
    switch (op >>> 26) {
      case 4: // beq
      case 5: // bne
        return rs !== rt
      case 6: // blez
      case 7: // bgtz
        return rs !== 0
      case 1: // bltz, bgez, bltzal, bgezal
        return (rt === 0 || rt === 1 || rt === 16 || rt === 17) && rs !== 0
    }
    return false
  }

  function MayHavePrefix() {
    return (
      VFPU_CTRL[VFPU_CTRL_SPREFIX] !== 0xe4 ||
      VFPU_CTRL[VFPU_CTRL_TPREFIX] !== 0xe4 ||
      VFPU_CTRL[VFPU_CTRL_DPREFIX] !== 0
    )
  }

  // Runs the instruction in the delay slot of a branch that was taken, which may
  // be a branch or a syscall itself, and goes to the target.
  function int_runDelaySlot() {
    var pc = R[REG_PC]
    var op
    var i
    if ((pc & 3) !== 0 || int_offset(pc) < 0) {
      Core_ExecException(pc, pc, EXCEPTION_JUMP)
      return
    }
    op = int_readOp(pc)
    i = int_index(op)
    int_func[i](op)
    downcount[0] -= int_cycles[i]
    // A syscall leaves the delay slot itself.
    if (R[REG_INDELAYSLOT] !== 0) {
      R[REG_PC] = R[REG_NEXTPC]
      R[REG_INDELAYSLOT] = 0
    }
  }

  function Interpreter_RunOne() {
    var pc = R[REG_PC]
    var op
    var i
    if (R[REG_INDELAYSLOT] !== 0) {
      int_runDelaySlot()
      return
    }
    if ((pc & 3) !== 0 || int_offset(pc) < 0) {
      Core_ExecException(pc, pc, EXCEPTION_JUMP)
      return
    }
    op = int_readOp(pc)
    i = int_index(op)
    int_func[i](op)
    if (int_kind[i] === INT_KIND_NORMAL) {
      R[REG_PC] = pc + 4
    }
    downcount[0] -= int_cycles[i]
    if (R[REG_INDELAYSLOT] !== 0) {
      int_runDelaySlot()
    }
  }

  // Runs what the JIT would run as one block.
  function int_runBlock() {
    var count = 0
    var continued = 0
    var cycles = 0
    var pc = R[REG_PC]
    var a
    var op
    var i
    var kind
    for (;;) {
      a = pc & 0x3fffffff
      if ((pc & 3) !== 0 || (a - RAM_START) >>> 0 >= g_MemorySize) {
        a = (pc & 3) !== 0 ? -1 : int_offset(pc)
        if (a < 0) {
          downcount[0] -= cycles
          Core_ExecException(pc, pc, EXCEPTION_JUMP)
          return
        }
      }
      op = HEAP32[a >> 2]
      i = int_index(op)
      kind = int_kind[i]
      count++
      if (kind === INT_KIND_NORMAL) {
        int_func[i](op)
        cycles += int_cycles[i]
        pc = (pc + 4) | 0
        R[REG_PC] = pc
        continue
      }
      downcount[0] -= cycles
      cycles = 0
      int_func[i](op)
      if (kind === INT_KIND_ILLEGAL) {
        return
      }
      downcount[0] -= int_cycles[i]
      if (kind === INT_KIND_END) {
        return
      }
      if (
        (op >>> 27 === 10 && (op & 0xffff) === 1) &&
        (int_readOp((pc + 4) | 0) & 0xfc00003f) === 0x0d
      ) {
        // beql or bnel over a break, the check of a division: the JIT drops both
        // and goes on.
        if (R[REG_INDELAYSLOT] !== 0) {
          int_runDelaySlot()
          if (coreState !== CORE_RUNNING_CPU) {
            return
          }
        }
        count++
        pc = R[REG_PC]
        continue
      }
      if (R[REG_INDELAYSLOT] !== 0) {
        int_runDelaySlot()
        return
      }
      if (R[REG_PC] !== ((pc + 4) | 0)) {
        // A likely branch that was not taken skipped its delay slot.
        return
      }
      // Not taken: the delay slot is an ordinary instruction. If it is a branch
      // itself the block ends here.
      pc = (pc + 4) | 0
      kind = op
      op = int_readOp(pc)
      i = int_index(op)
      if (int_kind[i] === INT_KIND_BRANCH) {
        return
      }
      int_func[i](op)
      downcount[0] -= int_cycles[i]
      if (int_kind[i] !== INT_KIND_NORMAL) {
        return
      }
      pc = (pc + 4) | 0
      R[REG_PC] = pc
      if (
        !IsContinuableBranch(kind) ||
        count - 1 >= IR_MAX_CONTINUED_INSTRUCTIONS ||
        continued >= IR_MAX_CONTINUED_BRANCHES ||
        MayHavePrefix()
      ) {
        return
      }
      continued++
    }
  }

  // MIPSInterpret_RunUntil
  function Interpreter_RunLoopUntil(globalTicks) {
    var ticksLeft
    var check
    if (R[REG_INDELAYSLOT] !== 0 && coreState === CORE_RUNNING_CPU) {
      int_runDelaySlot()
    }
    while (coreState === CORE_RUNNING_CPU) {
      CoreTiming_Advance()
      ticksLeft = globalTicks - CoreTiming_GetTicks()
      check = ticksLeft >= 0 && ticksLeft <= downcount[0]
      while (downcount[0] >= 0 && coreState === CORE_RUNNING_CPU) {
        int_runBlock()
        if (check && CoreTiming_GetTicks() > globalTicks) {
          return
        }
      }
      if (CoreTiming_GetTicks() > globalTicks) {
        return
      }
    }
  }

  // MIPSCodeUtils.cpp
  var INVALIDTARGET = 0xffffffff

  function MIPSCodeUtils_GetJumpTarget(addr) {
    var op = int_readOp(addr)
    var info = MIPSTables_GetInfo(op)
    if (op !== 0 && (info.flags & IS_JUMP) !== 0 && (info.flags & IN_IMM26) !== 0) {
      return ((addr & 0xf0000000) | ((op & 0x03ffffff) << 2)) >>> 0
    }
    return INVALIDTARGET
  }

  function MIPSCodeUtils_GetBranchTarget(addr) {
    var op = int_readOp(addr)
    if ((MIPSTables_GetInfo(op).flags & IS_CONDBRANCH) !== 0) {
      return (addr + 4 + ((op << 16) >> 14)) >>> 0
    }
    return INVALIDTARGET
  }

  // Leaves out bltzal and the others that change ra.
  function MIPSCodeUtils_GetBranchTargetNoRA(addr) {
    var info = MIPSTables_GetInfo(int_readOp(addr))
    return (info.flags & OUT_RA) !== 0
      ? INVALIDTARGET
      : MIPSCodeUtils_GetBranchTarget(addr)
  }

  // The target of a branch that is always or never taken.
  function MIPSCodeUtils_GetSureBranchTarget(addr) {
    var op = int_readOp(addr)
    var info = MIPSTables_GetInfo(op)
    var rs = (op >>> 21) & 0x1f
    var rt = (op >>> 16) & 0x1f
    var sure
    var takeBranch
    if (
      (info.flags & IS_CONDBRANCH) === 0 ||
      (info.flags & (IN_FPUFLAG | IS_VFPU)) !== 0
    ) {
      return INVALIDTARGET
    }
    switch (info.flags & CONDTYPE_MASK) {
      case CONDTYPE_EQ:
        sure = rs === rt
        takeBranch = true
        break
      case CONDTYPE_NE:
        sure = rs === rt
        takeBranch = false
        break
      case CONDTYPE_LEZ:
      case CONDTYPE_GEZ:
        sure = rs === 0
        takeBranch = true
        break
      default:
        sure = rs === 0
        takeBranch = false
    }
    if (!sure) {
      return INVALIDTARGET
    }
    return takeBranch ? MIPSCodeUtils_GetBranchTarget(addr) : (addr + 8) >>> 0
  }

  function MIPSCodeUtils_IsVFPUBranch(op) {
    var both = IS_VFPU | IS_CONDBRANCH
    return (MIPSTables_GetInfo(op).flags & both) === both
  }

  function MIPSCodeUtils_IsBranch(op) {
    return (MIPSTables_GetInfo(op).flags & IS_CONDBRANCH) !== 0
  }
