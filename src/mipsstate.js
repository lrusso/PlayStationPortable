  // Core/MIPS/MIPS.h: the registers of the CPU (mipsr4k), as typed arrays so
  // that compiled code reaches them. There is one CPU: no "mips" parameter.
  var MIPS_REG_ZERO = 0
  var MIPS_REG_COMPILER_SCRATCH = 1
  var MIPS_REG_V0 = 2
  var MIPS_REG_V1 = 3
  var MIPS_REG_A0 = 4
  var MIPS_REG_A1 = 5
  var MIPS_REG_A2 = 6
  var MIPS_REG_A3 = 7
  var MIPS_REG_T0 = 8
  var MIPS_REG_T1 = 9
  var MIPS_REG_T2 = 10
  var MIPS_REG_T3 = 11
  var MIPS_REG_S0 = 16
  var MIPS_REG_T8 = 24
  var MIPS_REG_T9 = 25
  var MIPS_REG_K0 = 26
  var MIPS_REG_K1 = 27
  var MIPS_REG_GP = 28
  var MIPS_REG_SP = 29
  var MIPS_REG_FP = 30
  var MIPS_REG_RA = 31

  // The special registers follow the 32 general ones in R.
  var REG_PC = 32
  var REG_LO = 33
  var REG_HI = 34
  var REG_FCR31 = 35
  var REG_FPCOND = 36
  var REG_LLBIT = 37
  var REG_NEXTPC = 38
  var REG_INDELAYSLOT = 39

  var R = new Int32Array(40)
  var F = new Float32Array(32) // FPU
  var FI = new Int32Array(F.buffer)
  var V = new Float32Array(128) // VFPU, in the order of voffset[] (MIPS.cpp)
  var VI = new Int32Array(V.buffer)
  var VFPU_CTRL = new Int32Array(16)
  var VFPU_CTRL_SPREFIX = 0
  var VFPU_CTRL_TPREFIX = 1
  var VFPU_CTRL_DPREFIX = 2
  var VFPU_CTRL_CC = 3
  var VFPU_CTRL_INF4 = 4
  var VFPU_CTRL_REV = 7
  var VFPU_CTRL_RCX0 = 8

  function mips_InitRegisters() {
    fillArray(R, 0)
    fillArray(FI, 0)
    fillArray(VI, 0)
    VFPU_CTRL[VFPU_CTRL_SPREFIX] = 0xe4
    VFPU_CTRL[VFPU_CTRL_TPREFIX] = 0xe4
    VFPU_CTRL[VFPU_CTRL_DPREFIX] = 0
    VFPU_CTRL[VFPU_CTRL_CC] = 0x3f
    VFPU_CTRL[VFPU_CTRL_INF4] = 0
    VFPU_CTRL[5] = 0
    VFPU_CTRL[6] = 0
    VFPU_CTRL[VFPU_CTRL_REV] = 0x7772ceab
    VFPU_CTRL[8] = 0x3f800001
    VFPU_CTRL[9] = 0x3f800002
    VFPU_CTRL[10] = 0x3f800004
    VFPU_CTRL[11] = 0x3f800008
    VFPU_CTRL[12] = 0x3f800000
    VFPU_CTRL[13] = 0x3f800000
    VFPU_CTRL[14] = 0x3f800000
    VFPU_CTRL[15] = 0x3f800000
    R[REG_FCR31] = 0
  }
