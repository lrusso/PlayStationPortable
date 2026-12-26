  // Core/MIPS/InterpreterVFPU.cpp: the instructions of the VFPU.
  // JS: vectors are in Int32Arrays with the bits of the floats, so nothing is
  // lost of a NaN, and the arithmetic goes through the functions of vfpuutils.js,
  // which give what a real PSP gives. The pc is moved by the loop, as in the
  // rest of the interpreter.

  // The operands and the result of the instruction that is running: a matrix,
  // or a vector in the first lanes.
  var vi_s = new Int32Array(16)
  var vi_t = new Int32Array(16)
  var vi_d = new Int32Array(16)
  var vi_orig = new Int32Array(4)

  var FLOAT_ONE = 0x3f800000
  var FLOAT_MINUS_ONE = 0xbf800000 | 0

  // Applies an S or T prefix to the n lanes of r from the index at. A swizzle
  // that names a lane past n gives the value invalid.
  function ApplyPrefixST(r, at, data, n, invalid) {
    var i
    var regnum
    var v
    if (data === 0xe4) {
      return
    }
    for (i = 0; i < 4; i++) {
      vi_orig[i] = i < n ? r[at + i] : invalid
    }
    for (i = 0; i < n; i++) {
      regnum = (data >> (i * 2)) & 3
      if (((data >> (12 + i)) & 1) !== 0) {
        v = vfpuPrefixConstantBits[regnum + (((data >> (8 + i)) & 1) << 2)]
      } else {
        v = vi_orig[regnum]
        if (((data >> (8 + i)) & 1) !== 0) {
          v &= 0x7fffffff
        }
      }
      if (((data >> (16 + i)) & 1) !== 0) {
        v ^= 0x80000000
      }
      r[at + i] = v
    }
  }

  function ApplySwizzleS(r, at, n) {
    if (VFPU_CTRL[VFPU_CTRL_SPREFIX] !== 0xe4) {
      ApplyPrefixST(r, at, VFPU_CTRL[VFPU_CTRL_SPREFIX], n, 0)
    }
  }

  function ApplySwizzleT(r, at, n) {
    if (VFPU_CTRL[VFPU_CTRL_TPREFIX] !== 0xe4) {
      ApplyPrefixST(r, at, VFPU_CTRL[VFPU_CTRL_TPREFIX], n, 0)
    }
  }

  // vfpu_clamp, to 0:1 or to -1:1. A NaN stays, and -0 becomes +0 in 0:1.
  function vfpu_sat0(v) {
    if ((v & 0x7fffffff) > 0x7f800000) {
      return v
    }
    return v >= FLOAT_ONE ? FLOAT_ONE : v <= 0 ? 0 : v
  }

  function vfpu_sat1(v) {
    var mag = v & 0x7fffffff
    if (mag > 0x7f800000 || mag < FLOAT_ONE) {
      return v
    }
    return v < 0 ? FLOAT_MINUS_ONE : FLOAT_ONE
  }

  // The saturation of the D prefix. The write mask is applied by WriteVector.
  function ApplyPrefixD(r, at, n) {
    var data = VFPU_CTRL[VFPU_CTRL_DPREFIX]
    var i
    var sat
    if (data === 0) {
      return
    }
    for (i = 0; i < n; i++) {
      sat = (data >> (i * 2)) & 3
      if (sat === 1) {
        r[at + i] = vfpu_sat0(r[at + i])
      } else if (sat === 3) {
        r[at + i] = vfpu_sat1(r[at + i])
      }
    }
  }

  // Many instructions take the D prefix of the lane x for their last one, and
  // none for the others.
  function vfpu_lastLanePrefixD(n) {
    var data = VFPU_CTRL[VFPU_CTRL_DPREFIX]
    if (data !== 0) {
      VFPU_CTRL[VFPU_CTRL_DPREFIX] =
        ((data & (1 << 8)) << (n - 1)) | ((data & 3) << (n + n - 2))
    }
  }

  // The ones that only apply the prefixes to their last lane (vrcp, vsin, vdiv
  // and others) take that prefix from position 0, as if they had one lane. If it
  // names any lane but the first, the result is zero (cpu/vfpu/prefix_sat).
  function LastLaneSwizzleInvalid(ctrl) {
    var prefix = VFPU_CTRL[ctrl]
    return (prefix & 3) !== 0 && (prefix & (1 << 12)) === 0
  }

  // In others, a lane whose swizzle names a lane past the size is zero.
  function RetainInvalidSwizzleST(d, n) {
    var sPrefix = VFPU_CTRL[VFPU_CTRL_SPREFIX]
    var tPrefix = VFPU_CTRL[VFPU_CTRL_TPREFIX]
    var i
    if (n === 4 || (sPrefix === 0xe4 && tPrefix === 0xe4)) {
      return
    }
    for (i = 0; i < n; i++) {
      if (
        (((sPrefix >> (i * 2)) & 3) >= n && ((sPrefix >> (12 + i)) & 1) === 0) ||
        (((tPrefix >> (i * 2)) & 3) >= n && ((tPrefix >> (12 + i)) & 1) === 0)
      ) {
        d[i] = 0
      }
    }
  }

  function EatPrefixes() {
    VFPU_CTRL[VFPU_CTRL_SPREFIX] = 0xe4
    VFPU_CTRL[VFPU_CTRL_TPREFIX] = 0xe4
    VFPU_CTRL[VFPU_CTRL_DPREFIX] = 0
  }

  // Reads n lanes and leaves zeros in the others.
  function vfpu_readZero(r, n, reg) {
    r[1] = 0
    r[2] = 0
    r[3] = 0
    ReadVector(r, 0, n, reg)
  }

  function vfpu_readMatrixZero(r, n, reg) {
    var i
    if (n !== 4) {
      for (i = 0; i < 16; i++) {
        r[i] = 0
      }
    }
    ReadMatrix(r, n, reg)
  }

  // vfpu_dot of four lanes of s from i and of t from j.
  function vfpu_dotAt(s, i, t, j) {
    return vfpu_dot_bits(
      s[i],
      s[i + 1],
      s[i + 2],
      s[i + 3],
      t[j],
      t[j + 1],
      t[j + 2],
      t[j + 3]
    )
  }

  function Int_VPFX(op) {
    var regnum = (op >> 24) & 3
    VFPU_CTRL[VFPU_CTRL_SPREFIX + regnum] =
      op & (regnum === VFPU_CTRL_DPREFIX ? 0x00000fff : 0x000fffff)
  }

  // Int_SVQ. The loads write every lane, whatever mask a D prefix has, and leave
  // the prefix for the next instruction (cpu/vfpu/prefix_load).
  function Int_lvlrq(op) {
    var addr = (R[(op >>> 21) & 0x1f] + (((op & 0xfffc) << 16) >> 16)) | 0
    var t = (3 << 9) | (((op >> 16) & 0x1f) << 2) | ((op & 1) << 7)
    var offset = (addr >> 2) & 3
    var a = (addr & 3) === 0 ? int_offset(addr) : -1
    var i
    if (a < 0) {
      Core_MemoryException(addr, 16, R[REG_PC])
    }
    if ((op & 2) === 0) {
      // lvl.q
      for (i = 0; i <= offset; i++) {
        VI[VFPU_VREGS[t + 3 - i]] = a < 0 ? 0 : HEAP32[(a >> 2) - i]
      }
    } else {
      // lvr.q
      for (i = 0; i <= 3 - offset; i++) {
        VI[VFPU_VREGS[t + i]] = a < 0 ? 0 : HEAP32[(a >> 2) + i]
      }
    }
  }

  function Int_lvq(op) {
    var addr = (R[(op >>> 21) & 0x1f] + (((op & 0xfffc) << 16) >> 16)) | 0
    var t = (3 << 9) | (((op >> 16) & 0x1f) << 2) | ((op & 1) << 7)
    var a = (addr & 15) === 0 ? int_offset(addr) : -1
    if (a < 0) {
      // It has to be aligned to 16 bytes.
      Core_MemoryException(addr, 16, R[REG_PC])
      VI[VFPU_VREGS[t]] = 0
      VI[VFPU_VREGS[t + 1]] = 0
      VI[VFPU_VREGS[t + 2]] = 0
      VI[VFPU_VREGS[t + 3]] = 0
      return
    }
    a = a >> 2
    VI[VFPU_VREGS[t]] = HEAP32[a]
    VI[VFPU_VREGS[t + 1]] = HEAP32[a + 1]
    VI[VFPU_VREGS[t + 2]] = HEAP32[a + 2]
    VI[VFPU_VREGS[t + 3]] = HEAP32[a + 3]
  }

  function Int_svlrq(op) {
    var addr = (R[(op >>> 21) & 0x1f] + (((op & 0xfffc) << 16) >> 16)) | 0
    var t = (3 << 9) | (((op >> 16) & 0x1f) << 2) | ((op & 1) << 7)
    var offset = (addr >> 2) & 3
    var a = (addr & 3) === 0 ? int_offset(addr) : -1
    var i
    if (a < 0) {
      Core_MemoryException(addr, 16, R[REG_PC])
      return
    }
    if ((op & 2) === 0) {
      // svl.q
      for (i = 0; i <= offset; i++) {
        HEAP32[(a >> 2) - i] = VI[VFPU_VREGS[t + 3 - i]]
      }
    } else {
      // svr.q
      for (i = 0; i <= 3 - offset; i++) {
        HEAP32[(a >> 2) + i] = VI[VFPU_VREGS[t + i]]
      }
    }
  }

  function Int_svq(op) {
    var addr = (R[(op >>> 21) & 0x1f] + (((op & 0xfffc) << 16) >> 16)) | 0
    var t = (3 << 9) | (((op >> 16) & 0x1f) << 2) | ((op & 1) << 7)
    var a = (addr & 15) === 0 ? int_offset(addr) : -1
    if (a < 0) {
      Core_MemoryException(addr, 16, R[REG_PC])
      return
    }
    a = a >> 2
    HEAP32[a] = VI[VFPU_VREGS[t]]
    HEAP32[a + 1] = VI[VFPU_VREGS[t + 1]]
    HEAP32[a + 2] = VI[VFPU_VREGS[t + 2]]
    HEAP32[a + 3] = VI[VFPU_VREGS[t + 3]]
  }

  // vmidt, vmzero, vmone
  function Int_VMatrixInit(op) {
    var sz = GetMtxSize(op)
    var type = (op >> 16) & 0xf
    var off = (sz - 1) * 4
    var i
    for (i = 0; i < 16; i++) {
      vi_d[i] =
        type === 7 || (type === 3 && i >> 2 === (i & 3)) ? FLOAT_ONE : 0
    }
    // The S prefix makes constants, but only for the last (maybe transposed)
    // row. The write mask too. Saturation hangs a real PSP.
    if ((VFPU_CTRL[VFPU_CTRL_SPREFIX] & 0xf0f00) !== 0) {
      ApplyPrefixST(
        vi_d,
        off,
        VFPURewritePrefix(
          VFPU_CTRL_SPREFIX,
          VFPU_ANY_SWIZZLE(),
          VFPU_MAKE_CONSTANTS(
            vi_d[off] !== 0 ? VFPUConst_ONE : VFPUConst_ZERO,
            vi_d[off + 1] !== 0 ? VFPUConst_ONE : VFPUConst_ZERO,
            vi_d[off + 2] !== 0 ? VFPUConst_ONE : VFPUConst_ZERO,
            vi_d[off + 3] !== 0 ? VFPUConst_ONE : VFPUConst_ZERO
          )
        ),
        4,
        0
      )
    }
    WriteMatrix(vi_d, sz, op & 0x7f)
    EatPrefixes()
  }

  // vzero, vone. The S prefix makes the constants, so a negate is respected.
  function Int_VVectorInit(op) {
    var sz = GetVecSize(op)
    var c = ((op >> 16) & 0xf) === 7 ? VFPUConst_ONE : VFPUConst_ZERO
    ApplyPrefixST(
      vi_d,
      0,
      VFPURewritePrefix(
        VFPU_CTRL_SPREFIX,
        VFPU_ANY_SWIZZLE(),
        VFPU_MAKE_CONSTANTS(c, c, c, c)
      ),
      sz,
      0
    )
    ApplyPrefixD(vi_d, 0, sz)
    WriteVector(vi_d, 0, sz, op & 0x7f)
    EatPrefixes()
  }

  // viim, vfim
  function Int_Viim(op) {
    if (((op >> 23) & 7) === 6) {
      i_f32[0] = (op << 16) >> 16
      vi_d[0] = i_s32[0]
    } else {
      vi_d[0] = vfpu_h2f(op & 0xffff)
    }
    ApplyPrefixD(vi_d, 0, 1)
    WriteVector(vi_d, 0, 1, (op >> 16) & 0x7f)
    EatPrefixes()
  }

  function Int_Vidt(op) {
    var vd = op & 0x7f
    var sz = GetVecSize(op)
    // In a pair, the identity starts in a different position.
    var offmask = sz >= V_Triple ? 3 : 1
    var off = vd & offmask
    ApplyPrefixST(
      vi_d,
      0,
      VFPURewritePrefix(
        VFPU_CTRL_SPREFIX,
        VFPU_ANY_SWIZZLE(),
        VFPU_MAKE_CONSTANTS(
          off === 0 ? VFPUConst_ONE : VFPUConst_ZERO,
          off === 1 ? VFPUConst_ONE : VFPUConst_ZERO,
          off === (2 & offmask) ? VFPUConst_ONE : VFPUConst_ZERO,
          off === (3 & offmask) ? VFPUConst_ONE : VFPUConst_ZERO
        )
      ),
      sz,
      0
    )
    ApplyPrefixD(vi_d, 0, sz)
    WriteVector(vi_d, 0, sz, vd)
    EatPrefixes()
  }

  function Int_Vmmul(op) {
    var n = GetMtxSize(op)
    var a
    var b
    vfpu_readMatrixZero(vi_s, n, (op >> 8) & 0x7f)
    vfpu_readMatrixZero(vi_t, n, (op >> 16) & 0x7f)
    for (a = 0; a < n; a++) {
      for (b = 0; b < n; b++) {
        if (a === n - 1 && b === n - 1) {
          // The S and T prefixes work on the last dot.
          ApplySwizzleS(vi_s, b * 4, 4)
          ApplySwizzleT(vi_t, a * 4, 4)
        }
        vi_d[a * 4 + b] = vfpu_dotAt(vi_s, b * 4, vi_t, a * 4)
      }
    }
    // The D prefix only applies to the last element.
    vfpu_lastLanePrefixD(n)
    ApplyPrefixD(vi_d, 4 * (n - 1), 4)
    WriteMatrix(vi_d, n, op & 0x7f)
    EatPrefixes()
  }

  // The T operand of vscl and vmscl is one register, repeated. The hardware does
  // it with a swizzle of the lane that the register has in its row, so an abs or
  // a constant in the prefix are odd.
  function vfpu_scaleOperand(vt) {
    var lane = (vt >> 5) & 3
    vi_t[0] = 0
    vi_t[1] = 0
    vi_t[2] = 0
    vi_t[3] = 0
    vi_t[lane] = VI[voffset[vt]]
    ApplyPrefixST(
      vi_t,
      0,
      VFPURewritePrefix(VFPU_CTRL_TPREFIX, VFPU_ANY_SWIZZLE(), lane * 0x55),
      4,
      0
    )
  }

  function Int_Vmscl(op) {
    var vt = (op >> 16) & 0x7f
    var n = GetMtxSize(op)
    var last = (n - 1) * 4
    var scale = VI[voffset[vt]]
    var a
    var b
    vfpu_readMatrixZero(vi_s, n, (op >> 8) & 0x7f)
    for (a = 0; a < n - 1; a++) {
      for (b = 0; b < n; b++) {
        vi_d[a * 4 + b] = vfpu_mul_bits(vi_s[a * 4 + b], scale)
      }
    }
    // The prefixes apply to the last row.
    ApplySwizzleS(vi_s, last, 4)
    vfpu_scaleOperand(vt)
    for (b = 0; b < n; b++) {
      vi_d[last + b] = vfpu_mul_bits(vi_s[last + b], vi_t[b])
    }
    ApplyPrefixD(vi_d, last, 4)
    WriteMatrix(vi_d, n, op & 0x7f)
    EatPrefixes()
  }

  function Int_Vmmov(op) {
    var n = GetMtxSize(op)
    vfpu_readMatrixZero(vi_s, n, (op >> 8) & 0x7f)
    // The S and D prefixes apply to the last row.
    ApplySwizzleS(vi_s, (n - 1) * 4, 4)
    ApplyPrefixD(vi_s, (n - 1) * 4, 4)
    WriteMatrix(vi_s, n, op & 0x7f)
    EatPrefixes()
  }

  // Anything with 0xfc000000 is a nop, but only 0xffff0000 keeps the prefixes.
  function Int_Vflush(op) {
    if (op >>> 16 !== 0xffff) {
      EatPrefixes()
    }
  }

  function Int_VV2Op(op) {
    var optype = (op >> 16) & 0x1f
    var n = GetVecSize(op)
    var i
    ReadVector(vi_s, 0, n, (op >> 8) & 0x7f)
    if (optype >= 16) {
      // Like vdiv: the prefix of the lane x applies to the last one, and an
      // invalid swizzle gives zero. vnrcp, vnsin and vrexp2 ignore negate.
      ApplyPrefixST(
        vi_s,
        n - 1,
        optype >= 24
          ? VFPURewritePrefix(VFPU_CTRL_SPREFIX, VFPU_NEGATE(1, 0, 0, 0), 0)
          : VFPU_CTRL[VFPU_CTRL_SPREFIX],
        1,
        0
      )
    } else {
      // vabs and vneg are prefixes.
      ApplyPrefixST(
        vi_s,
        0,
        optype === 1
          ? VFPU_CTRL[VFPU_CTRL_SPREFIX] | 0x00f00
          : optype === 2
            ? VFPU_CTRL[VFPU_CTRL_SPREFIX] | 0xf0000
            : VFPU_CTRL[VFPU_CTRL_SPREFIX],
        n,
        0
      )
    }
    switch (optype) {
      case 0: // vmov
      case 1: // vabs
      case 2: // vneg
        for (i = 0; i < n; i++) {
          vi_d[i] = vi_s[i]
        }
        break
      case 4: // vsat0: also changes -0 to +0
        for (i = 0; i < n; i++) {
          vi_d[i] = vfpu_sat0(vi_s[i])
        }
        break
      case 5: // vsat1
        for (i = 0; i < n; i++) {
          vi_d[i] = vfpu_sat1(vi_s[i])
        }
        break
      case 16:
        for (i = 0; i < n; i++) {
          vi_d[i] = vfpu_rcp_bits(vi_s[i])
        }
        break
      case 17:
        for (i = 0; i < n; i++) {
          vi_d[i] = vfpu_rsqrt_bits(vi_s[i])
        }
        break
      case 18:
        for (i = 0; i < n; i++) {
          vi_d[i] = vfpu_sin_bits(vi_s[i])
        }
        break
      case 19:
        for (i = 0; i < n; i++) {
          vi_d[i] = vfpu_cos_bits(vi_s[i])
        }
        break
      case 20:
        for (i = 0; i < n; i++) {
          vi_d[i] = vfpu_exp2_bits(vi_s[i])
        }
        break
      case 21:
        for (i = 0; i < n; i++) {
          vi_d[i] = vfpu_log2_bits(vi_s[i])
        }
        break
      case 22:
        for (i = 0; i < n; i++) {
          vi_d[i] = vfpu_sqrt_bits(vi_s[i])
        }
        break
      case 23:
        for (i = 0; i < n; i++) {
          vi_d[i] = vfpu_asin_bits(vi_s[i])
        }
        break
      case 24: // vnrcp
        for (i = 0; i < n; i++) {
          vi_d[i] = vfpu_rcp_bits(vi_s[i]) ^ 0x80000000
        }
        break
      case 26: // vnsin
        for (i = 0; i < n; i++) {
          vi_d[i] = vfpu_sin_bits(vi_s[i]) ^ 0x80000000
        }
        break
      case 28: // vrexp2
        for (i = 0; i < n; i++) {
          vi_d[i] = vfpu_rexp2_bits(vi_s[i])
        }
        break
    }
    if (optype >= 16) {
      if (LastLaneSwizzleInvalid(VFPU_CTRL_SPREFIX)) {
        vi_d[n - 1] = 0
      }
      vfpu_lastLanePrefixD(n)
    }
    // vsat1 is a prefix itself, so 0:1 does not apply to it.
    if (optype !== 5) {
      ApplyPrefixD(vi_d, 0, n)
    }
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  function Int_Vocp(op) {
    var n = GetVecSize(op)
    var i
    ReadVector(vi_s, 0, n, (op >> 8) & 0x7f)
    // The S prefix gets the negate flags, and the T prefix is the constant 1: a
    // negate still works, and an abs makes it another constant.
    ApplyPrefixST(vi_s, 0, VFPU_CTRL[VFPU_CTRL_SPREFIX] | 0xf0000, n, 0)
    ApplyPrefixST(
      vi_t,
      0,
      VFPURewritePrefix(
        VFPU_CTRL_TPREFIX,
        VFPU_ANY_SWIZZLE(),
        VFPU_MAKE_CONSTANTS(1, 1, 1, 1)
      ),
      n,
      0
    )
    for (i = 0; i < n; i++) {
      vi_d[i] = vfpu_add_bits(vi_t[i], vi_s[i])
    }
    RetainInvalidSwizzleST(vi_d, n)
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  function Int_Vsocp(op) {
    var sz = GetVecSize(op)
    var outSize = sz === V_Single ? V_Pair : V_Quad
    var i
    vfpu_readZero(vi_s, sz, (op >> 8) & 0x7f)
    // The S prefix gets the swizzle xxyy with a negate in x and z. An abs works,
    // on the final position.
    ApplyPrefixST(
      vi_s,
      0,
      VFPURewritePrefix(
        VFPU_CTRL_SPREFIX,
        VFPU_ANY_SWIZZLE() | VFPU_NEGATE(1, 1, 1, 1),
        VFPU_SWIZZLE(0, 0, 1, 1) | VFPU_NEGATE(1, 0, 1, 0)
      ),
      outSize,
      0
    )
    // The T prefix is the constants 1, 0, 1, 0.
    ApplyPrefixST(
      vi_t,
      0,
      VFPURewritePrefix(
        VFPU_CTRL_TPREFIX,
        VFPU_ANY_SWIZZLE(),
        VFPU_MAKE_CONSTANTS(1, 0, 1, 0)
      ),
      outSize,
      0
    )
    // The saturation is always done.
    for (i = 0; i < outSize; i++) {
      vi_d[i] = vfpu_sat0(vfpu_add_bits(vi_t[i], vi_s[i]))
    }
    WriteVector(vi_d, 0, outSize, op & 0x7f)
    EatPrefixes()
  }

  function Int_Vsgn(op) {
    var n = GetVecSize(op)
    var i
    var diff
    ReadVector(vi_s, 0, n, (op >> 8) & 0x7f)
    // With abs or negate this compares with 3 or -3.
    ApplyPrefixST(
      vi_t,
      0,
      VFPURewritePrefix(
        VFPU_CTRL_TPREFIX,
        VFPU_ANY_SWIZZLE(),
        VFPU_MAKE_CONSTANTS(0, 0, 0, 0)
      ),
      n,
      0
    )
    // A swizzle past the size always gives 0. As in the C++ code, that lane has
    // what T had there: nothing, a zero.
    for (i = n; i < 4; i++) {
      vi_t[i] = 0
      vi_s[i] = 0
    }
    ApplySwizzleS(vi_s, 0, 4)
    for (i = 0; i < n; i++) {
      // The sign of a NaN counts (cpu/vfpu/specials).
      diff =
        (vi_s[i] & 0x7fffffff) > 0x7f800000
          ? vi_s[i]
          : vfpu_sub_bits(vi_s[i], vi_t[i])
      vi_d[i] =
        (diff & 0x7f800000) === 0 ? 0 : diff < 0 ? FLOAT_MINUS_ONE : FLOAT_ONE
    }
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  // vf2in, vf2iz, vf2iu, vf2id. A denormal is a zero (cpu/vfpu/fcr31).
  function Int_Vf2i(op) {
    var n = GetVecSize(op)
    var mult = (1 << ((op >> 16) & 0x1f)) >>> 0
    var mode = (op >> 21) & 3
    var i
    var sv
    ReadVector(vi_s, 0, n, (op >> 8) & 0x7f)
    ApplySwizzleS(vi_s, 0, n)
    for (i = 0; i < n; i++) {
      i_s32[0] = (vi_s[i] & 0x7f800000) === 0 ? 0 : vi_s[i]
      sv = i_f32[0] * mult
      if (mode === 0) {
        sv = fpu_roundEven(sv)
      } else if (mode === 2) {
        sv = Math.ceil(sv)
      } else if (mode === 3) {
        sv = Math.floor(sv)
      }
      vi_d[i] = SaturatedFloatToInt(sv)
    }
    // Only the mask of the D prefix.
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  function Int_Vi2f(op) {
    var n = GetVecSize(op)
    var mult = 1 / ((1 << ((op >> 16) & 0x1f)) >>> 0)
    var i
    ReadVector(vi_s, 0, n, (op >> 8) & 0x7f)
    ApplySwizzleS(vi_s, 0, n)
    for (i = 0; i < n; i++) {
      i_f32[0] = vi_s[i] * mult
      vi_d[i] = i_s32[0]
    }
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  function Int_Vh2f(op) {
    var n = GetVecSize(op)
    var outsize = n === V_Single ? V_Pair : V_Quad
    ReadVector(vi_s, 0, n, (op >> 8) & 0x7f)
    ApplySwizzleS(vi_s, 0, n)
    vi_d[0] = vfpu_h2f(vi_s[0] & 0xffff)
    vi_d[1] = vfpu_h2f(vi_s[0] >>> 16)
    if (outsize === V_Quad) {
      vi_d[2] = vfpu_h2f(vi_s[1] & 0xffff)
      vi_d[3] = vfpu_h2f(vi_s[1] >>> 16)
    }
    ApplyPrefixD(vi_d, 0, outsize)
    WriteVector(vi_d, 0, outsize, op & 0x7f)
    EatPrefixes()
  }

  function Int_Vf2h(op) {
    var n = GetVecSize(op)
    var outsize = n <= V_Pair ? V_Single : V_Pair
    vfpu_readZero(vi_s, n, (op >> 8) & 0x7f)
    // With a swizzle, even a single can write both halves.
    ApplySwizzleS(vi_s, 0, 4)
    vi_d[0] = vfpu_f2h(vi_s[0]) | (vfpu_f2h(vi_s[1]) << 16)
    vi_d[1] = vfpu_f2h(vi_s[2]) | (vfpu_f2h(vi_s[3]) << 16)
    ApplyPrefixD(vi_d, 0, outsize)
    WriteVector(vi_d, 0, outsize, op & 0x7f)
    EatPrefixes()
  }

  // vuc2ifs, vc2i, vus2i, vs2i
  function Int_Vx2i(op) {
    var n = GetVecSize(op)
    var oz = V_Quad
    var i
    var value
    ReadVector(vi_s, 0, n, (op >> 8) & 0x7f)
    ApplySwizzleS(vi_s, 0, n)
    value = vi_s[0]
    switch ((op >> 16) & 3) {
      case 0: // vuc2ifs: 255 becomes the largest int32
        for (i = 0; i < 4; i++) {
          vi_d[i] = imul((value >>> (i * 8)) & 0xff, 0x01010101) >>> 1
        }
        break
      case 1: // vc2i: signed, so nothing fills the low bits
        for (i = 0; i < 4; i++) {
          vi_d[i] = (value >>> (i * 8)) << 24
        }
        break
      case 2: // vus2i: 65535 becomes 0x7fff8000
        oz = n === V_Single ? V_Pair : V_Quad
        for (i = 0; i < oz >> 1; i++) {
          vi_d[i * 2] = (vi_s[i] & 0xffff) << 15
          vi_d[i * 2 + 1] = (vi_s[i] & 0xffff0000) >>> 1
        }
        break
      case 3: // vs2i
        oz = n === V_Single ? V_Pair : V_Quad
        for (i = 0; i < oz >> 1; i++) {
          vi_d[i * 2] = vi_s[i] << 16
          vi_d[i * 2 + 1] = vi_s[i] & 0xffff0000
        }
        break
    }
    // Saturation does apply.
    ApplyPrefixD(vi_d, 0, oz)
    WriteVector(vi_d, 0, oz, op & 0x7f)
    EatPrefixes()
  }

  // vi2uc, vi2c, vi2us, vi2s
  function Int_Vi2x(op) {
    var n = GetVecSize(op)
    var oz = V_Single
    var type = (op >> 16) & 3
    var i
    var low
    var high
    vfpu_readZero(vi_s, n, (op >> 8) & 0x7f)
    ApplySwizzleS(vi_s, 0, 4)
    if (type < 2) {
      low = 0
      for (i = 0; i < 4; i++) {
        high = vi_s[i]
        // A negative one is 0 in vi2uc, which has a bit more.
        low |=
          (type === 1 ? high >>> 24 : high < 0 ? 0 : high >> 23) << (i * 8)
      }
      vi_d[0] = low
    } else {
      oz = n >= V_Triple ? V_Pair : V_Single
      for (i = 0; i < oz; i++) {
        low = vi_s[i * 2]
        high = vi_s[i * 2 + 1]
        if (type === 2) {
          vi_d[i] =
            (low < 0 ? 0 : low >> 15) | ((high < 0 ? 0 : high >> 15) << 16)
        } else {
          vi_d[i] = (low >>> 16) | (high & 0xffff0000)
        }
      }
    }
    ApplyPrefixD(vi_d, 0, oz)
    WriteVector(vi_d, 0, oz, op & 0x7f)
    EatPrefixes()
  }

  function vfpu_color(c, type) {
    if (type === 1) {
      return (
        ((c >>> 16) & 0xf000) |
        ((c >> 12) & 0x0f00) |
        ((c >> 8) & 0x00f0) |
        ((c >> 4) & 0x000f)
      )
    }
    if (type === 2) {
      return (
        ((c >>> 16) & 0x8000) |
        ((c >> 9) & 0x7c00) |
        ((c >> 6) & 0x03e0) |
        ((c >> 3) & 0x001f)
      )
    }
    return ((c >> 8) & 0xf800) | ((c >> 5) & 0x07e0) | ((c >> 3) & 0x001f)
  }

  // vt4444, vt5551, vt5650
  function Int_ColorConv(op) {
    var type = (op >> 16) & 3
    ReadVector(vi_s, 0, 4, (op >> 8) & 0x7f)
    ApplySwizzleS(vi_s, 0, 4)
    vi_d[0] = vfpu_color(vi_s[0], type) | (vfpu_color(vi_s[1], type) << 16)
    vi_d[1] = vfpu_color(vi_s[2], type) | (vfpu_color(vi_s[3], type) << 16)
    ApplyPrefixD(vi_d, 0, 2)
    WriteVector(
      vi_d,
      0,
      GetVecSize(op) === V_Single ? V_Single : V_Pair,
      op & 0x7f
    )
    EatPrefixes()
  }

  // The end of the instructions with one lane as the result.
  function vfpu_writeSingle(op, d) {
    vi_d[0] = d
    ApplyPrefixD(vi_d, 0, 1)
    WriteVector(vi_d, 0, 1, op & 0x7f)
    EatPrefixes()
  }

  function Int_VDot(op) {
    var n = GetVecSize(op)
    vfpu_readZero(vi_s, n, (op >> 8) & 0x7f)
    ApplySwizzleS(vi_s, 0, 4)
    vfpu_readZero(vi_t, n, (op >> 16) & 0x7f)
    ApplySwizzleT(vi_t, 0, 4)
    vfpu_writeSingle(op, vfpu_dotAt(vi_s, 0, vi_t, 0))
  }

  function Int_VHdp(op) {
    var n = GetVecSize(op)
    var lane = n - 1
    vfpu_readZero(vi_s, n, (op >> 8) & 0x7f)
    vfpu_readZero(vi_t, n, (op >> 16) & 0x7f)
    ApplySwizzleT(vi_t, 0, 4)
    // Like vdot, but the S prefix has the constant 1 in the last lane.
    ApplyPrefixST(
      vi_s,
      0,
      VFPURewritePrefix(
        VFPU_CTRL_SPREFIX,
        3 << (lane * 2),
        (1 << (lane * 2)) | (1 << (12 + lane))
      ),
      4,
      0
    )
    vfpu_writeSingle(op, vfpu_dotAt(vi_s, 0, vi_t, 0))
  }

  function Int_Vbfy(op) {
    var n = GetVecSize(op)
    var second = (op & 0x10000) !== 0
    var i
    vfpu_readZero(vi_s, n, (op >> 8) & 0x7f)
    vfpu_readZero(vi_t, n, (op >> 8) & 0x7f)
    // The S prefix gets the negate flags: z and w in vbfy2, y and w in vbfy1. The
    // T prefix gets the swizzle: zwxy or yxwz.
    ApplyPrefixST(
      vi_s,
      0,
      VFPU_CTRL[VFPU_CTRL_SPREFIX] |
        (second ? VFPU_NEGATE(0, 0, 1, 1) : VFPU_NEGATE(0, 1, 0, 1)),
      n,
      0
    )
    ApplyPrefixST(
      vi_t,
      0,
      VFPURewritePrefix(
        VFPU_CTRL_TPREFIX,
        VFPU_ANY_SWIZZLE(),
        second ? VFPU_SWIZZLE(2, 3, 0, 1) : VFPU_SWIZZLE(1, 0, 3, 2)
      ),
      n,
      0
    )
    for (i = 0; i < n; i++) {
      vi_d[i] = vfpu_add_bits(vi_s[i], vi_t[i])
    }
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  // The order of vfpu_minmax_key. A tie gives the second one.
  function vfpu_min_bits(a, b) {
    return vfpu_minmax_key(a) < vfpu_minmax_key(b) ? a : b
  }

  function vfpu_max_bits(a, b) {
    return vfpu_minmax_key(a) > vfpu_minmax_key(b) ? a : b
  }

  // The operands of the four sorts: S, and S again with a swizzle in T.
  function vfpu_sortOperands(op, swizzle) {
    var n = GetVecSize(op)
    vfpu_readZero(vi_s, n, (op >> 8) & 0x7f)
    ApplySwizzleS(vi_s, 0, n)
    vfpu_readZero(vi_t, n, (op >> 8) & 0x7f)
    ApplyPrefixST(
      vi_t,
      0,
      VFPURewritePrefix(VFPU_CTRL_TPREFIX, VFPU_ANY_SWIZZLE(), swizzle),
      n,
      0
    )
  }

  function vfpu_writeSort(op) {
    var n = GetVecSize(op)
    RetainInvalidSwizzleST(vi_d, n)
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  // Compares (y, x) and (w, z), so a tie keeps the lower lane. vsrt3 and vsrt4
  // compare the other way round.
  function Int_Vsrt1(op) {
    vfpu_sortOperands(op, VFPU_SWIZZLE(1, 0, 3, 2))
    vi_d[0] = vfpu_min_bits(vi_t[0], vi_s[0])
    vi_d[1] = vfpu_max_bits(vi_s[1], vi_t[1])
    vi_d[2] = vfpu_min_bits(vi_t[2], vi_s[2])
    vi_d[3] = vfpu_max_bits(vi_s[3], vi_t[3])
    vfpu_writeSort(op)
  }

  function Int_Vsrt2(op) {
    vfpu_sortOperands(op, VFPU_SWIZZLE(3, 2, 1, 0))
    vi_d[0] = vfpu_min_bits(vi_t[0], vi_s[0])
    vi_d[1] = vfpu_min_bits(vi_t[1], vi_s[1])
    vi_d[2] = vfpu_max_bits(vi_s[2], vi_t[2])
    vi_d[3] = vfpu_max_bits(vi_s[3], vi_t[3])
    vfpu_writeSort(op)
  }

  function Int_Vsrt3(op) {
    vfpu_sortOperands(op, VFPU_SWIZZLE(1, 0, 3, 2))
    vi_d[0] = vfpu_max_bits(vi_s[0], vi_t[0])
    vi_d[1] = vfpu_min_bits(vi_t[1], vi_s[1])
    vi_d[2] = vfpu_max_bits(vi_s[2], vi_t[2])
    vi_d[3] = vfpu_min_bits(vi_t[3], vi_s[3])
    vfpu_writeSort(op)
  }

  function Int_Vsrt4(op) {
    vfpu_sortOperands(op, VFPU_SWIZZLE(3, 2, 1, 0))
    vi_d[0] = vfpu_max_bits(vi_s[0], vi_t[0])
    vi_d[1] = vfpu_max_bits(vi_s[1], vi_t[1])
    vi_d[2] = vfpu_min_bits(vi_t[2], vi_s[2])
    vi_d[3] = vfpu_min_bits(vi_t[3], vi_s[3])
    vfpu_writeSort(op)
  }

  // Half a cross product.
  function Int_Vcrs(op) {
    var n = GetVecSize(op)
    var i
    vfpu_readZero(vi_s, n, (op >> 8) & 0x7f)
    vfpu_readZero(vi_t, n, (op >> 16) & 0x7f)
    // The swizzles are yzx and zxy. A negate still works.
    ApplyPrefixST(
      vi_s,
      0,
      VFPURewritePrefix(
        VFPU_CTRL_SPREFIX,
        VFPU_SWIZZLE(3, 3, 3, 0),
        VFPU_SWIZZLE(1, 2, 0, 0)
      ),
      n,
      0
    )
    ApplyPrefixST(
      vi_t,
      0,
      VFPURewritePrefix(
        VFPU_CTRL_TPREFIX,
        VFPU_SWIZZLE(3, 3, 3, 0),
        VFPU_SWIZZLE(2, 0, 1, 0)
      ),
      n,
      0
    )
    for (i = 0; i < n; i++) {
      vi_d[i] = vfpu_mul_bits(vi_s[i], vi_t[i])
    }
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  function Int_Vdet(op) {
    var n = GetVecSize(op)
    vfpu_readZero(vi_s, n, (op >> 8) & 0x7f)
    ApplySwizzleS(vi_s, 0, 4)
    vfpu_readZero(vi_t, n, (op >> 16) & 0x7f)
    // The T prefix gets the swizzle yx.
    ApplyPrefixST(
      vi_t,
      0,
      VFPURewritePrefix(
        VFPU_CTRL_TPREFIX,
        VFPU_SWIZZLE(3, 3, 0, 0),
        VFPU_SWIZZLE(1, 0, 0, 0)
      ),
      4,
      0
    )
    vi_s[1] ^= 0x80000000
    vfpu_writeSingle(op, vfpu_dotAt(vi_s, 0, vi_t, 0))
  }

  // vfad and vavg are dots with constants.
  function vfpu_dotConstant(op, tprefixRemove, constant) {
    vfpu_readZero(vi_s, GetVecSize(op), (op >> 8) & 0x7f)
    ApplySwizzleS(vi_s, 0, 4)
    ApplyPrefixST(
      vi_t,
      0,
      VFPURewritePrefix(
        VFPU_CTRL_TPREFIX,
        tprefixRemove,
        VFPU_MAKE_CONSTANTS(constant, constant, constant, constant)
      ),
      4,
      0
    )
    vfpu_writeSingle(op, vfpu_dotAt(vi_s, 0, vi_t, 0))
  }

  // An abs in the T prefix changes the constant.
  function Int_Vfad(op) {
    vfpu_dotConstant(op, VFPU_ANY_SWIZZLE(), VFPUConst_ONE)
  }

  function Int_Vavg(op) {
    var n = GetVecSize(op)
    vfpu_dotConstant(
      op,
      VFPU_ANY_SWIZZLE() | VFPU_ABS(1, 1, 1, 1),
      n === V_Single
        ? VFPUConst_ZERO
        : n === V_Pair
          ? VFPUConst_HALF
          : n === V_Triple
            ? VFPUConst_THIRD
            : VFPUConst_FOURTH
    )
  }

  function Int_VScl(op) {
    var n = GetVecSize(op)
    var i
    ReadVector(vi_s, 0, n, (op >> 8) & 0x7f)
    ApplySwizzleS(vi_s, 0, n)
    vfpu_scaleOperand((op >> 16) & 0x7f)
    for (i = 0; i < n; i++) {
      vi_d[i] = vfpu_mul_bits(vi_s[i], vi_t[i])
    }
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  // The seed is in the field of vs.
  function Int_Vrnds(op) {
    vi_s[0] = VI[voffset[(op >> 8) & 0x7f]]
    ApplySwizzleS(vi_s, 0, 1)
    vrnd_init(vi_s[0])
    EatPrefixes()
  }

  // vrndi, vrndf1 (from 1 to 2), vrndf2 (from 2 to 4)
  function Int_VrndX(op) {
    var n = GetVecSize(op)
    var type = (op >> 16) & 0x1f
    var i
    var v
    // The lanes get their values backwards.
    for (i = n - 1; i >= 0; i--) {
      v = vrnd_generate()
      vi_d[i] =
        type === 1 ? v : (type === 2 ? 0x3f800000 : 0x40000000) | (v & 0x7fffff)
    }
    vfpu_lastLanePrefixD(n)
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  // One line of a rotation matrix around one of the three axes.
  function Int_Vrot(op) {
    var vd = op & 0x7f
    var vs = (op >> 8) & 0x7f
    var sz = GetVecSize(op)
    var sineLane = (op >> 18) & 3
    var cosineLane = (op >> 16) & 3
    var cosine
    var sine
    var i
    var t
    var negate = (op & (1 << 20)) !== 0 ? 0x80000000 : 0
    vi_s[0] = VI[voffset[vs]]
    // The cosine ignores the prefixes.
    cosine = vfpu_cos_bits(vi_s[0])
    if (VFPU_CTRL[VFPU_CTRL_SPREFIX] === 0xe4) {
      sine = vfpu_sin_bits(vi_s[0]) ^ negate
    } else {
      ApplyPrefixST(
        vi_s,
        0,
        VFPURewritePrefix(VFPU_CTRL_SPREFIX, VFPU_NEGATE(1, 0, 0, 0), 0),
        1,
        0
      )
      vi_d[0] = vfpu_sin_bits(vi_s[0]) ^ negate
      RetainInvalidSwizzleST(vi_d, V_Single)
      sine = vi_d[0]
    }
    for (i = 0; i < 4; i++) {
      vi_d[i] = i === sineLane || sineLane === cosineLane ? sine : 0
    }
    // If the result overlaps the angle, the cosine is of the sine or zero that
    // was already written over it.
    t = ((sz - 1) << 9) | (vd << 2)
    for (i = 0; i < sz; i++) {
      if (VFPU_VREGS[t + i] === voffset[vs]) {
        cosine = vfpu_cos_bits(vi_d[i])
        break
      }
    }
    vi_d[cosineLane] = cosine
    // The D prefix does not work in the lane of the cosine.
    VFPU_CTRL[VFPU_CTRL_DPREFIX] &= ~(
      (3 << (cosineLane * 2)) |
      (1 << (8 + cosineLane))
    )
    ApplyPrefixD(vi_d, 0, sz)
    WriteVector(vi_d, 0, sz, vd)
    EatPrefixes()
  }

  // vtfm2 to vtfm4, and vhtfm2 to vhtfm4: those have one lane less in the vector
  // than sides in the matrix, and a 1 instead of it.
  function Int_Vtfm(op) {
    var ins = (op >> 23) & 3
    var sz = ins + 1
    var n = GetVecSize(op)
    var i
    var t0
    var t1
    var t2
    var t3
    var remove = 0
    var add = 0
    vfpu_readMatrixZero(vi_s, sz, (op >> 8) & 0x7f)
    vfpu_readZero(vi_t, sz, (op >> 16) & 0x7f)
    t0 = vi_t[0]
    t1 = n > 1 ? vi_t[1] : ins === 1 ? FLOAT_ONE : 0
    t2 = n > 2 ? vi_t[2] : ins === 2 ? FLOAT_ONE : 0
    t3 = n > 3 ? vi_t[3] : ins === 3 ? FLOAT_ONE : 0
    for (i = 0; i < ins; i++) {
      vi_d[i] = vfpu_dot_bits(
        vi_s[i * 4],
        vi_s[i * 4 + 1],
        vi_s[i * 4 + 2],
        vi_s[i * 4 + 3],
        t0,
        t1,
        t2,
        t3
      )
    }
    // The prefixes only apply to the last row. Those zeros and ones come from the
    // T prefix, so an abs changes them.
    ApplySwizzleS(vi_s, ins * 4, 4)
    for (i = n; i < 4; i++) {
      remove |= 3 << (i * 2)
      add |= (1 << (12 + i)) | (i === ins ? 1 << (i * 2) : 0)
    }
    ApplyPrefixST(
      vi_t,
      0,
      VFPURewritePrefix(VFPU_CTRL_TPREFIX, remove, add),
      4,
      0
    )
    vi_d[ins] = vfpu_dotAt(vi_s, ins * 4, vi_t, 0)
    vfpu_lastLanePrefixD(sz)
    ApplyPrefixD(vi_d, 0, sz)
    WriteVector(vi_d, 0, sz, op & 0x7f)
    EatPrefixes()
  }

  // Int_SV
  function Int_lvs(op) {
    VI[voffset[((op >> 16) & 0x1f) | ((op & 3) << 5)]] = int_read32(
      (R[(op >>> 21) & 0x1f] + (((op & 0xfffc) << 16) >> 16)) | 0
    )
  }

  function Int_svs(op) {
    int_write32(
      (R[(op >>> 21) & 0x1f] + (((op & 0xfffc) << 16) >> 16)) | 0,
      VI[voffset[((op >> 16) & 0x1f) | ((op & 3) << 5)]]
    )
  }

  // Int_Mftv: mfv and mfvc, mtv and mtvc
  function Int_mfv(op) {
    var imm = op & 0xff
    var rt = (op >> 16) & 0x1f
    // Some games use rt = 0 and imm = 255 to wait for the VFPU.
    if (rt !== 0) {
      if (imm < 128) {
        R[rt] = VI[voffset[imm]]
      } else if (imm < 128 + 16) {
        R[rt] = VFPU_CTRL[imm - 128]
      }
    }
  }

  function Int_mtv(op) {
    var imm = op & 0xff
    if (imm < 128) {
      VI[voffset[imm]] = R[(op >> 16) & 0x1f]
    } else if (imm < 128 + 16) {
      vfpu_writeCtrl(imm - 128, R[(op >> 16) & 0x1f])
    }
  }

  function Int_Vmfvc(op) {
    var imm = (op >> 8) & 0x7f
    VI[voffset[op & 0x7f]] = imm < 16 ? VFPU_CTRL[imm] : 0
  }

  function Int_Vmtvc(op) {
    var imm = op & 0x7f
    if (imm < 16) {
      vfpu_writeCtrl(imm, VI[voffset[(op >> 8) & 0x7f]])
    }
  }

  function Int_Vcst(op) {
    var n = GetVecSize(op)
    var c = cst_constantBits[(op >> 16) & 0x1f]
    vi_d[0] = c
    vi_d[1] = c
    vi_d[2] = c
    vi_d[3] = c
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  // Reads S and T with their prefixes, for the instructions that work lane by
  // lane.
  function vfpu_readST(op, n) {
    ReadVector(vi_s, 0, n, (op >> 8) & 0x7f)
    ApplySwizzleS(vi_s, 0, n)
    ReadVector(vi_t, 0, n, (op >> 16) & 0x7f)
    ApplySwizzleT(vi_t, 0, n)
  }

  // JS: compares integers in the order of vfpu_minmax_key, where a denormal is a
  // zero (cpu/vfpu/specials).
  function Int_Vcmp(op) {
    var n = GetVecSize(op)
    var cc = 0
    var affected = (1 << n) - 1
    var i
    var a
    var b
    var ordered
    var c
    vfpu_readST(op, n)
    for (i = 0; i < n; i++) {
      a = vfpu_minmax_key(vi_s[i])
      switch (op & 7) {
        case 0: // FL, EZ
          c = (op & 8) !== 0 && a === 0
          break
        case 4: // TR, NZ
          c = (op & 8) === 0 || a !== 0
          break
        default:
          if ((op & 8) !== 0) {
            // EN, EI, ES and the opposites: NaN, inf, any of both
            b = vi_s[i] & 0x7fffffff
            c =
              ((op & 1) !== 0 && b > 0x7f800000) ||
              ((op & 2) !== 0 && b === 0x7f800000)
            c = c !== ((op & 4) !== 0)
          } else {
            // EQ, LT, LE, NE, GE, GT
            b = vfpu_minmax_key(vi_t[i])
            ordered =
              (vi_s[i] & 0x7fffffff) <= 0x7f800000 &&
              (vi_t[i] & 0x7fffffff) <= 0x7f800000
            switch (op & 7) {
              case 1:
                c = ordered && a === b
                break
              case 2:
                c = ordered && a < b
                break
              case 3:
                c = ordered && a <= b
                break
              case 5:
                c = !ordered || a !== b
                break
              case 6:
                c = ordered && a >= b
                break
              default:
                c = ordered && a > b
            }
          }
      }
      if (c) {
        cc |= 1 << i
      }
    }
    // Bit 4 is any of them, and 5 all of them.
    cc |= (cc !== 0 ? 1 << 4 : 0) | (cc === affected ? 1 << 5 : 0)
    affected |= (1 << 4) | (1 << 5)
    VFPU_CTRL[VFPU_CTRL_CC] = (VFPU_CTRL[VFPU_CTRL_CC] & ~affected) | cc
    EatPrefixes()
  }

  // vmin, vmax
  function Int_Vminmax(op) {
    var n = GetVecSize(op)
    var max = ((op >> 23) & 1) !== 0
    var i
    vfpu_readST(op, n)
    for (i = 0; i < n; i++) {
      vi_d[i] = max
        ? vfpu_max_bits(vi_s[i], vi_t[i])
        : vfpu_min_bits(vi_s[i], vi_t[i])
    }
    RetainInvalidSwizzleST(vi_d, n)
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  function Int_Vscmp(op) {
    var n = GetVecSize(op)
    var i
    var a
    vfpu_readST(op, n)
    for (i = 0; i < n; i++) {
      a = vfpu_sub_bits(vi_s[i], vi_t[i])
      if (a === VFPU_NAN) {
        // inf and NaN are just larger numbers, as in vmin and vmax.
        a =
          ((vi_s[i] < 0 ? -(vi_s[i] & 0x7fffffff) : vi_s[i]) -
            (vi_t[i] < 0 ? -(vi_t[i] & 0x7fffffff) : vi_t[i])) |
          0
      }
      vi_d[i] =
        (a & 0x7fffffff) === 0 ? 0 : a < 0 ? FLOAT_MINUS_ONE : FLOAT_ONE
    }
    RetainInvalidSwizzleST(vi_d, n)
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  function vfpu_setCompare(op, less) {
    var n = GetVecSize(op)
    var i
    vfpu_readST(op, n)
    for (i = 0; i < n; i++) {
      vi_d[i] =
        (vi_s[i] & 0x7fffffff) <= 0x7f800000 &&
        (vi_t[i] & 0x7fffffff) <= 0x7f800000 &&
        vfpu_minmax_key(vi_s[i]) < vfpu_minmax_key(vi_t[i]) === less
          ? FLOAT_ONE
          : 0
    }
    RetainInvalidSwizzleST(vi_d, n)
    // The saturation can not matter.
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  function Int_Vsge(op) {
    vfpu_setCompare(op, false)
  }

  function Int_Vslt(op) {
    vfpu_setCompare(op, true)
  }

  function Int_Vcmov(op) {
    var n = GetVecSize(op)
    var tf = (op >> 19) & 1
    var imm3 = (op >> 16) & 7
    var cc = VFPU_CTRL[VFPU_CTRL_CC]
    var i
    ReadVector(vi_s, 0, n, (op >> 8) & 0x7f)
    ApplySwizzleS(vi_s, 0, n)
    // D is read as T, with its prefix.
    ReadVector(vi_d, 0, n, op & 0x7f)
    ApplySwizzleT(vi_d, 0, n)
    for (i = 0; i < n; i++) {
      // 6 is one bit for each lane, and 7 one that is always clear.
      if (((cc >> (imm3 === 6 ? i : imm3)) & 1) !== tf) {
        vi_d[i] = vi_s[i]
      }
    }
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  // Int_VecDo3: vadd, vsub, vmul and vdiv
  function vfpu_writeDo3(op, n) {
    RetainInvalidSwizzleST(vi_d, n)
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  function Int_vadd(op) {
    var n = GetVecSize(op)
    var i
    vfpu_readST(op, n)
    for (i = 0; i < n; i++) {
      vi_d[i] = vfpu_add_bits(vi_s[i], vi_t[i])
    }
    vfpu_writeDo3(op, n)
  }

  function Int_vsub(op) {
    var n = GetVecSize(op)
    var i
    vfpu_readST(op, n)
    for (i = 0; i < n; i++) {
      vi_d[i] = vfpu_sub_bits(vi_s[i], vi_t[i])
    }
    vfpu_writeDo3(op, n)
  }

  function Int_vmul(op) {
    var n = GetVecSize(op)
    var i
    vfpu_readST(op, n)
    for (i = 0; i < n; i++) {
      vi_d[i] = vfpu_mul_bits(vi_s[i], vi_t[i])
    }
    vfpu_writeDo3(op, n)
  }

  // The hardware does not divide the lanes at the same time: the prefixes of the
  // lane x apply to the last one.
  function Int_vdiv(op) {
    var n = GetVecSize(op)
    var i
    ReadVector(vi_s, 0, n, (op >> 8) & 0x7f)
    ReadVector(vi_t, 0, n, (op >> 16) & 0x7f)
    ApplySwizzleS(vi_s, n - 1, 1)
    ApplySwizzleT(vi_t, n - 1, 1)
    for (i = 0; i < n; i++) {
      vi_d[i] = vfpu_div_bits(vi_s[i], vi_t[i])
    }
    if (
      LastLaneSwizzleInvalid(VFPU_CTRL_SPREFIX) ||
      LastLaneSwizzleInvalid(VFPU_CTRL_TPREFIX)
    ) {
      vi_d[n - 1] = 0
    }
    vfpu_lastLanePrefixD(n)
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  // vcrsp.t and vqmul.q
  function Int_CrossQuat(op) {
    var n = GetVecSize(op)
    var s0
    var s1
    var s2
    var s3
    var t0
    var t1
    var t2
    var t3
    var sign = 0x80000000
    vfpu_readZero(vi_s, n, (op >> 8) & 0x7f)
    vfpu_readZero(vi_t, n, (op >> 16) & 0x7f)
    s0 = vi_s[0]
    s1 = vi_s[1]
    s2 = vi_s[2]
    s3 = vi_s[3]
    t0 = vi_t[0]
    t1 = vi_t[1]
    t2 = vi_t[2]
    t3 = vi_t[3]
    if (n === V_Single) {
      // Always zero, without prefixes.
      vi_d[0] = 0
      VFPU_CTRL[VFPU_CTRL_DPREFIX] = 0
    } else {
      // The prefixes only apply to the last lane, whose T prefix gets a swizzle
      // and a negate.
      ApplyPrefixST(
        vi_t,
        0,
        VFPURewritePrefix(
          VFPU_CTRL_TPREFIX,
          VFPU_ANY_SWIZZLE() | VFPU_NEGATE(1, 1, 1, 1),
          n === V_Triple
            ? VFPU_SWIZZLE(1, 0, 3, 2) | VFPU_NEGATE(0, 1, 0, 0)
            : n === V_Quad
              ? VFPU_SWIZZLE(0, 1, 2, 3) | VFPU_NEGATE(1, 1, 1, 0)
              : 0
        ),
        4,
        0
      )
      ApplySwizzleS(vi_s, 0, 4)
      if (n === V_Triple) {
        vi_d[0] = vfpu_dot_bits(s0, s1, s2, s3, 0, t2, t1 ^ sign, 0)
        vi_d[1] = vfpu_dot_bits(s0, s1, s2, s3, t2 ^ sign, 0, t0, 0)
        vi_d[2] = vfpu_dotAt(vi_s, 0, vi_t, 0)
      } else if (n === V_Quad) {
        vi_d[0] = vfpu_dot_bits(s0, s1, s2, s3, t3, t2, t1 ^ sign, t0)
        vi_d[1] = vfpu_dot_bits(s0, s1, s2, s3, t2 ^ sign, t3, t0, t1)
        vi_d[2] = vfpu_dot_bits(s0, s1, s2, s3, t1, t0 ^ sign, t3, t2)
        vi_d[3] = vfpu_dotAt(vi_s, 0, vi_t, 0)
      } else {
        // A pair only has a value if a swizzle or a constant puts one in z.
        vi_d[0] = 0
        vi_d[1] = vfpu_mul_bits(vi_s[2], vi_t[2])
      }
      vfpu_lastLanePrefixD(n)
      ApplyPrefixD(vi_d, 0, n)
    }
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  // The next four change the lane x and copy the others.
  function vfpu_copyRest(n) {
    var i
    for (i = 1; i < n; i++) {
      vi_d[i] = vi_s[i]
    }
  }

  // The binary logarithm: the exponent.
  function Int_Vlgb(op) {
    var n = GetVecSize(op)
    var exp
    ReadVector(vi_s, 0, n, (op >> 8) & 0x7f)
    ApplySwizzleS(vi_s, 0, n)
    exp = (vi_s[0] >> 23) & 0xff
    if (exp === 0xff) {
      vi_d[0] = vi_s[0]
    } else if (exp === 0) {
      vi_d[0] = VFPU_NEG_INFINITY
    } else {
      i_f32[0] = exp - 127
      vi_d[0] = i_s32[0]
    }
    vfpu_copyRest(n)
    RetainInvalidSwizzleST(vi_d, n)
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  // The remainder of a division by a power of two.
  function Int_Vwbn(op) {
    var n = GetVecSize(op)
    var exp = (op >> 16) & 0xff
    var prevExp
    var mantissa
    ReadVector(vi_s, 0, n, (op >> 8) & 0x7f)
    ApplySwizzleS(vi_s, 0, n)
    prevExp = (vi_s[0] >> 23) & 0xff
    mantissa = (vi_s[0] & 0x007fffff) | 0x00800000
    if (prevExp !== 0xff && prevExp !== 0) {
      if (exp > prevExp) {
        mantissa = mantissa >> ((exp - prevExp) & 0xf)
      } else {
        mantissa = mantissa << ((prevExp - exp) & 0xf)
      }
      vi_d[0] =
        (vi_s[0] & 0x80000000) | (mantissa & 0x007fffff) | (exp << 23)
    } else {
      vi_d[0] = vi_s[0] | (exp << 23)
    }
    vfpu_copyRest(n)
    RetainInvalidSwizzleST(vi_d, n)
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  // Replaces the exponent.
  function Int_Vsbn(op) {
    var n = GetVecSize(op)
    var prev
    vfpu_readST(op, n)
    prev = vi_s[0] & 0x7f800000
    if (prev !== 0 && prev !== 0x7f800000) {
      vi_d[0] = (vi_s[0] & 0x807fffff) | (((127 + vi_t[0]) & 0xff) << 23)
    } else {
      vi_d[0] = vi_s[0]
    }
    vfpu_copyRest(n)
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }

  // Makes the exponent 0, which leaves the mantissa.
  function Int_Vsbz(op) {
    var n = GetVecSize(op)
    ReadVector(vi_s, 0, n, (op >> 8) & 0x7f)
    ApplySwizzleS(vi_s, 0, n)
    // NaNs and denormals pass.
    if (
      (vi_s[0] & 0x7fffffff) > 0x7f800000 ||
      (vi_s[0] & 0x7f800000) === 0
    ) {
      vi_d[0] = vi_s[0]
    } else {
      vi_d[0] = 0x3f800000 | (vi_s[0] & 0x007fffff)
    }
    vfpu_copyRest(n)
    ApplyPrefixD(vi_d, 0, n)
    WriteVector(vi_d, 0, n, op & 0x7f)
    EatPrefixes()
  }
