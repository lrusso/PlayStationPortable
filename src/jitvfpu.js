  // Core/MIPS/IR/IRCompVFPU.cpp: the VFPU for the recompiler.
  // JS: what a prefix does is known when the code is made, since it comes from an
  // instruction right before. The common instructions, with the prefixes they
  // are used with, become plain arithmetic on local variables. The ones that are
  // made of dots, and the functions like vsin, call the helpers below, that work
  // on V. The rest goes to the functions of the interpreter.

  // The helpers, as a list of names for the code and functions. They get places
  // in VFPU_VREGS or VFPU_MREGS, or in V, and not floats, that would have to be
  // allocated for a call.
  // JS: made here so that the arrays are constants for the optimizer.
  function jit_vfpuHelpers(V, VI, VREGS, MREGS, fr) {
    // The operands of the dots: a matrix or vector in the first 16, another one
    // after it.
    var X = new Float32Array(32)
    var XI = new Int32Array(X.buffer)
    var scaleIn = new Float64Array(512)
    var scaleOut = new Float64Array(512)
    var FLUSH = 1.1754943157898259e-38 // VFPU_FLUSH
    var i

    for (i = 0; i < 512; i++) {
      scaleIn[i] = Math.pow(2, 279 - i)
      scaleOut[i] = Math.pow(2, i - 277)
    }

    // vfpu_dot_bits with doubles: V[d] = X[i to i + 3] . X[j to j + 3]. The
    // products are exact, and are cut to integers at the scale of the largest
    // exponent, whose inexact ones get their last bit set.
    function dot(d, i, j) {
      var ex = (XI[i] >> 23) & 255
      var ey = (XI[j] >> 23) & 255
      var special = (ex + 1) | (ey + 1)
      var e0 = 0
      var e1 = 0
      var e2 = 0
      var e3 = 0
      var p0 = 0.0
      var p1 = 0.0
      var p2 = 0.0
      var p3 = 0.0
      var high = 0
      var scale
      var sum
      var q
      if (ex !== 0 && ey !== 0) {
        e0 = ex + ey
        p0 = X[i] * X[j]
        high = e0
      }
      ex = (XI[i + 1] >> 23) & 255
      ey = (XI[j + 1] >> 23) & 255
      special |= (ex + 1) | (ey + 1)
      if (ex !== 0 && ey !== 0) {
        e1 = ex + ey
        p1 = X[i + 1] * X[j + 1]
        if (e1 > high) {
          high = e1
        }
      }
      ex = (XI[i + 2] >> 23) & 255
      ey = (XI[j + 2] >> 23) & 255
      special |= (ex + 1) | (ey + 1)
      if (ex !== 0 && ey !== 0) {
        e2 = ex + ey
        p2 = X[i + 2] * X[j + 2]
        if (e2 > high) {
          high = e2
        }
      }
      ex = (XI[i + 3] >> 23) & 255
      ey = (XI[j + 3] >> 23) & 255
      special |= (ex + 1) | (ey + 1)
      if (ex !== 0 && ey !== 0) {
        e3 = ex + ey
        p3 = X[i + 3] * X[j + 3]
        if (e3 > high) {
          high = e3
        }
      }
      if ((special & 256) !== 0) {
        VI[d] = vfpu_dot_bits(
          XI[i],
          XI[i + 1],
          XI[i + 2],
          XI[i + 3],
          XI[j],
          XI[j + 1],
          XI[j + 2],
          XI[j + 3]
        )
        return
      }
      scale = scaleIn[high]
      p0 *= scale
      p1 *= scale
      p2 *= scale
      p3 *= scale
      sum = p0 | 0
      if (e0 === high && sum !== p0) {
        sum = p0 < 0 ? -(-sum | 1) : sum | 1
      }
      q = p1 | 0
      if (e1 === high && q !== p1) {
        q = p1 < 0 ? -(-q | 1) : q | 1
      }
      sum = (sum + q) | 0
      q = p2 | 0
      if (e2 === high && q !== p2) {
        q = p2 < 0 ? -(-q | 1) : q | 1
      }
      sum = (sum + q) | 0
      q = p3 | 0
      if (e3 === high && q !== p3) {
        q = p3 < 0 ? -(-q | 1) : q | 1
      }
      sum = (sum + q) | 0
      // Drops the two extra bits, and rounds to a float.
      if (sum < 0) {
        p0 = (-sum >>> 2) * scaleOut[high]
        V[d] = p0 < FLUSH ? -0 : -fr(p0)
      } else {
        p0 = (sum >>> 2) * scaleOut[high]
        V[d] = p0 < FLUSH ? 0 : fr(p0)
      }
    }

    // dot in place, for 4 and for 3 lanes: V[d] = V[i], V[i + di]... . V[j],
    // V[j + dj]...
    function dot4v(d, i, di, j, dj) {
      var i1 = (i + di) | 0
      var i2 = (i1 + di) | 0
      var i3 = (i2 + di) | 0
      var j1 = (j + dj) | 0
      var j2 = (j1 + dj) | 0
      var j3 = (j2 + dj) | 0
      var ex = 0
      var ey = 0
      var special = 0
      var e0 = 0
      var e1 = 0
      var e2 = 0
      var e3 = 0
      var p0 = 0.0
      var p1 = 0.0
      var p2 = 0.0
      var p3 = 0.0
      var high = 0
      var sum = 0
      var q = 0
      var scale
      ex = (VI[i] >> 23) & 255
      ey = (VI[j] >> 23) & 255
      special |= (ex + 1) | (ey + 1)
      if (ex !== 0 && ey !== 0) {
        e0 = ex + ey
        p0 = V[i] * V[j]
        if (e0 > high) {
          high = e0
        }
      }
      ex = (VI[i1] >> 23) & 255
      ey = (VI[j1] >> 23) & 255
      special |= (ex + 1) | (ey + 1)
      if (ex !== 0 && ey !== 0) {
        e1 = ex + ey
        p1 = V[i1] * V[j1]
        if (e1 > high) {
          high = e1
        }
      }
      ex = (VI[i2] >> 23) & 255
      ey = (VI[j2] >> 23) & 255
      special |= (ex + 1) | (ey + 1)
      if (ex !== 0 && ey !== 0) {
        e2 = ex + ey
        p2 = V[i2] * V[j2]
        if (e2 > high) {
          high = e2
        }
      }
      ex = (VI[i3] >> 23) & 255
      ey = (VI[j3] >> 23) & 255
      special |= (ex + 1) | (ey + 1)
      if (ex !== 0 && ey !== 0) {
        e3 = ex + ey
        p3 = V[i3] * V[j3]
        if (e3 > high) {
          high = e3
        }
      }
      if ((special & 256) !== 0) {
        VI[d] = vfpu_dot_bits(
          VI[i],
          VI[i1],
          VI[i2],
          VI[i3],
          VI[j],
          VI[j1],
          VI[j2],
          VI[j3]
        )
        return
      }
      scale = scaleIn[high]
      p0 *= scale
      q = p0 | 0
      if (e0 === high && q !== p0) {
        q = p0 < 0 ? (q - 1) | 1 : q | 1
      }
      sum = (sum + q) | 0
      p1 *= scale
      q = p1 | 0
      if (e1 === high && q !== p1) {
        q = p1 < 0 ? (q - 1) | 1 : q | 1
      }
      sum = (sum + q) | 0
      p2 *= scale
      q = p2 | 0
      if (e2 === high && q !== p2) {
        q = p2 < 0 ? (q - 1) | 1 : q | 1
      }
      sum = (sum + q) | 0
      p3 *= scale
      q = p3 | 0
      if (e3 === high && q !== p3) {
        q = p3 < 0 ? (q - 1) | 1 : q | 1
      }
      sum = (sum + q) | 0
      if (sum < 0) {
        p0 = (-sum >>> 2) * scaleOut[high]
        V[d] = p0 < FLUSH ? -0 : -fr(p0)
      } else {
        p0 = (sum >>> 2) * scaleOut[high]
        V[d] = p0 < FLUSH ? 0 : fr(p0)
      }
    }

    function dot3v(d, i, di, j, dj) {
      var i1 = (i + di) | 0
      var i2 = (i1 + di) | 0
      var j1 = (j + dj) | 0
      var j2 = (j1 + dj) | 0
      var ex = 0
      var ey = 0
      var special = 0
      var e0 = 0
      var e1 = 0
      var e2 = 0
      var p0 = 0.0
      var p1 = 0.0
      var p2 = 0.0
      var high = 0
      var sum = 0
      var q = 0
      var scale
      ex = (VI[i] >> 23) & 255
      ey = (VI[j] >> 23) & 255
      special |= (ex + 1) | (ey + 1)
      if (ex !== 0 && ey !== 0) {
        e0 = ex + ey
        p0 = V[i] * V[j]
        if (e0 > high) {
          high = e0
        }
      }
      ex = (VI[i1] >> 23) & 255
      ey = (VI[j1] >> 23) & 255
      special |= (ex + 1) | (ey + 1)
      if (ex !== 0 && ey !== 0) {
        e1 = ex + ey
        p1 = V[i1] * V[j1]
        if (e1 > high) {
          high = e1
        }
      }
      ex = (VI[i2] >> 23) & 255
      ey = (VI[j2] >> 23) & 255
      special |= (ex + 1) | (ey + 1)
      if (ex !== 0 && ey !== 0) {
        e2 = ex + ey
        p2 = V[i2] * V[j2]
        if (e2 > high) {
          high = e2
        }
      }
      if ((special & 256) !== 0) {
        VI[d] = vfpu_dot_bits(
          VI[i],
          VI[i1],
          VI[i2],
          0,
          VI[j],
          VI[j1],
          VI[j2],
          0
        )
        return
      }
      scale = scaleIn[high]
      p0 *= scale
      q = p0 | 0
      if (e0 === high && q !== p0) {
        q = p0 < 0 ? (q - 1) | 1 : q | 1
      }
      sum = (sum + q) | 0
      p1 *= scale
      q = p1 | 0
      if (e1 === high && q !== p1) {
        q = p1 < 0 ? (q - 1) | 1 : q | 1
      }
      sum = (sum + q) | 0
      p2 *= scale
      q = p2 | 0
      if (e2 === high && q !== p2) {
        q = p2 < 0 ? (q - 1) | 1 : q | 1
      }
      sum = (sum + q) | 0
      if (sum < 0) {
        p0 = (-sum >>> 2) * scaleOut[high]
        V[d] = p0 < FLUSH ? -0 : -fr(p0)
      } else {
        p0 = (sum >>> 2) * scaleOut[high]
        V[d] = p0 < FLUSH ? 0 : fr(p0)
      }
    }

    // A matrix by a vector, and by a matrix, in place: the result must not be in
    // the registers of the operands. Each one is given by its first register, how
    // far the next one of the column is, and how far the next column is.
    function vtfmv(n, d, dd, s, ds, cs, t, dt) {
      var a
      if (n === 4) {
        for (a = 0; a < 4; a++) {
          dot4v(d, s, ds, t, dt)
          d += dd
          s += cs
        }
      } else {
        for (a = 0; a < 3; a++) {
          dot3v(d, s, ds, t, dt)
          d += dd
          s += cs
        }
      }
    }

    function vmmulv(n, d, dd, cd, s, ds, cs, t, dt, ct) {
      var a
      for (a = 0; a < n; a++) {
        vtfmv(n, d, dd, s, ds, cs, t, dt)
        d += cd
        t += ct
      }
    }

    // n lanes of the vector at t of VREGS go to X from k on, and zeros.
    function load(k, n, t) {
      XI[k] = VI[VREGS[t]]
      XI[k + 1] = n > 1 ? VI[VREGS[t + 1]] : 0
      XI[k + 2] = n > 2 ? VI[VREGS[t + 2]] : 0
      XI[k + 3] = n > 3 ? VI[VREGS[t + 3]] : 0
    }

    function loadMatrix(k, n, t) {
      var j
      for (j = 0; j < n; j++, k += 4, t += 4) {
        XI[k] = VI[MREGS[t]]
        XI[k + 1] = n > 1 ? VI[MREGS[t + 1]] : 0
        XI[k + 2] = n > 2 ? VI[MREGS[t + 2]] : 0
        XI[k + 3] = n > 3 ? VI[MREGS[t + 3]] : 0
      }
    }

    function vdot(n, d, s, t) {
      load(0, n, s)
      load(16, n, t)
      dot(d, 0, 16)
    }

    // The last lane of S is 1.
    function vhdp(n, d, s, t) {
      load(0, n, s)
      load(16, n, t)
      X[n - 1] = 1
      dot(d, 0, 16)
    }

    // With the constant c: vfad and vavg.
    function vsum(n, d, s, c) {
      load(0, n, s)
      XI[16] = c
      XI[17] = c
      XI[18] = c
      XI[19] = c
      dot(d, 0, 16)
    }

    function vdet(d, s, t) {
      load(0, 2, s)
      XI[1] ^= 0x80000000
      XI[16] = VI[VREGS[t + 1]]
      XI[17] = VI[VREGS[t]]
      XI[18] = 0
      XI[19] = 0
      dot(d, 0, 16)
    }

    // d is in VREGS.
    function vcrsp(d, s, t) {
      var t0 = VI[VREGS[t]]
      var t1 = VI[VREGS[t + 1]]
      var t2 = VI[VREGS[t + 2]]
      load(0, 3, s)
      XI[16] = 0
      XI[17] = t2
      XI[18] = t1 ^ 0x80000000
      XI[19] = 0
      XI[20] = t2 ^ 0x80000000
      XI[21] = 0
      XI[22] = t0
      XI[23] = 0
      XI[24] = t1
      XI[25] = t0 ^ 0x80000000
      XI[26] = 0
      XI[27] = t2 // by the 0 that S has there, as the swizzle leaves it
      dot(VREGS[d], 0, 16)
      dot(VREGS[d + 1], 0, 20)
      dot(VREGS[d + 2], 0, 24)
    }

    function vqmul(d, s, t) {
      var t0 = VI[VREGS[t]]
      var t1 = VI[VREGS[t + 1]]
      var t2 = VI[VREGS[t + 2]]
      var t3 = VI[VREGS[t + 3]]
      load(0, 4, s)
      XI[16] = t3
      XI[17] = t2
      XI[18] = t1 ^ 0x80000000
      XI[19] = t0
      XI[20] = t2 ^ 0x80000000
      XI[21] = t3
      XI[22] = t0
      XI[23] = t1
      XI[24] = t1
      XI[25] = t0 ^ 0x80000000
      XI[26] = t3
      XI[27] = t2
      XI[28] = t0 ^ 0x80000000
      XI[29] = t1 ^ 0x80000000
      XI[30] = t2 ^ 0x80000000
      XI[31] = t3
      dot(VREGS[d], 0, 16)
      dot(VREGS[d + 1], 0, 20)
      dot(VREGS[d + 2], 0, 24)
      dot(VREGS[d + 3], 0, 28)
    }

    function vmmul(n, d, s, t) {
      var a
      var b
      loadMatrix(0, n, s)
      loadMatrix(16, n, t)
      for (a = 0; a < n; a++) {
        for (b = 0; b < n; b++) {
          dot(MREGS[d + a * 4 + b], b * 4, 16 + a * 4)
        }
      }
    }

    // A matrix of n sides by a vector of m lanes. If it has one lane less (vhtfm)
    // the last one is a 1.
    function vtfm(n, m, d, s, t) {
      var a
      loadMatrix(0, n, s)
      load(16, m, t)
      if (m === n - 1) {
        X[16 + m] = 1
      }
      for (a = 0; a < n; a++) {
        dot(VREGS[d + a], a * 4, 16)
      }
    }

    // The angle is not one of the registers of the result.
    function vrot(n, d, s, sineLane, cosineLane, negate) {
      var sine = vfpu_sin_bits(VI[s]) ^ (negate << 31)
      var i
      for (i = 0; i < n; i++) {
        VI[VREGS[d + i]] = i === sineLane || sineLane === cosineLane ? sine : 0
      }
      if (cosineLane < n) {
        VI[VREGS[d + cosineLane]] = vfpu_cos_bits(VI[s])
      }
    }

    return [
      ["VDOT", vdot],
      ["VHDP", vhdp],
      ["VSUM", vsum],
      ["VDET", vdet],
      ["VCRSP", vcrsp],
      ["VQMUL", vqmul],
      ["VMMUL", vmmul],
      ["VTFM", vtfm],
      ["DOT4", dot4v],
      ["DOT3", dot3v],
      ["VTV", vtfmv],
      ["VMV", vmmulv],
      ["VROT", vrot],
      // By their number in VFPU4.
      [
        "VU16",
        function (d, s) {
          VI[d] = vfpu_rcp_bits(VI[s])
        },
      ],
      [
        "VU17",
        function (d, s) {
          VI[d] = vfpu_rsqrt_bits(VI[s])
        },
      ],
      [
        "VU18",
        function (d, s) {
          VI[d] = vfpu_sin_bits(VI[s])
        },
      ],
      [
        "VU19",
        function (d, s) {
          VI[d] = vfpu_cos_bits(VI[s])
        },
      ],
      [
        "VU20",
        function (d, s) {
          VI[d] = vfpu_exp2_bits(VI[s])
        },
      ],
      [
        "VU21",
        function (d, s) {
          VI[d] = vfpu_log2_bits(VI[s])
        },
      ],
      [
        "VU22",
        function (d, s) {
          VI[d] = vfpu_sqrt_bits(VI[s])
        },
      ],
      [
        "VU23",
        function (d, s) {
          VI[d] = vfpu_asin_bits(VI[s])
        },
      ],
      [
        "VU24",
        function (d, s) {
          VI[d] = vfpu_rcp_bits(VI[s]) ^ 0x80000000
        },
      ],
      [
        "VU26",
        function (d, s) {
          VI[d] = vfpu_sin_bits(VI[s]) ^ 0x80000000
        },
      ],
      [
        "VU28",
        function (d, s) {
          VI[d] = vfpu_rexp2_bits(VI[s])
        },
      ],
    ]
  }

  // The places of a vector in VFPU_VREGS, and of a matrix in VFPU_MREGS.
  function jit_vector(n, reg) {
    return ((n - 1) << 9) | (reg << 2)
  }

  function jit_matrix(n, reg) {
    return ((n - 1) << 11) | (reg << 4)
  }

  // The values of the lanes of a vector, with an S or T prefix. Returns null if
  // the prefix names a lane that is not in the vector.
  function jit_source(n, reg, prefix) {
    var t = jit_vector(n, reg)
    var values = []
    var lane
    var v
    var i
    for (i = 0; i < n; i++) {
      lane = (prefix >> (i * 2)) & 3
      if (((prefix >> (12 + i)) & 1) !== 0) {
        v =
          vfpuPrefixConstantBits[lane + (((prefix >> (8 + i)) & 1) << 2)] ^
          (((prefix >> (16 + i)) & 1) << 31)
        values.push(jit_constant(v))
      } else {
        if (lane >= n) {
          return null
        }
        v = jit_read(32 + VFPU_VREGS[t + lane])
        if (((prefix >> (8 + i)) & 1) !== 0) {
          v = jit_abs(v)
        }
        if (((prefix >> (16 + i)) & 1) !== 0) {
          v = jit_negate(v)
        }
        values.push(v)
      }
    }
    return values
  }

  // vfpu_sat0 and vfpu_sat1
  function jit_saturateLane(v, mode) {
    var x
    if (mode !== 1 && mode !== 3) {
      return v
    }
    x = jit_f(v)
    return jit_newFloat(
      mode === 1
        ? x + ">0?" + x + "<1?" + x + ":1:" + x + "!==" + x + "?" + x + ":0"
        : x + "<1?" + x + ">-1?" + x + ":-1:" + x + "!==" + x + "?" + x + ":1"
    )
  }

  // Writes the lanes with a D prefix.
  function jit_destination(n, reg, values, prefix) {
    var t = jit_vector(n, reg)
    var i
    for (i = 0; i < n; i++) {
      if (((prefix >> (8 + i)) & 1) === 0) {
        jit_write(
          32 + VFPU_VREGS[t + i],
          jit_saturateLane(values[i], (prefix >> (i * 2)) & 3)
        )
      }
    }
  }

  function jit_eatPrefixes() {
    jit_state.s = 0xe4
    jit_state.t = 0xe4
    jit_state.d = 0
  }

  // The helpers read V: what they need has to be there. from has places of
  // VFPU_VREGS or VFPU_MREGS.
  function jit_flushLanes(table, at, n) {
    var i
    for (i = 0; i < n; i++) {
      if (jit_state.dirty[32 + table[at + i]]) {
        jit_store(32 + table[at + i])
      }
    }
  }

  function jit_forgetLanes(table, at, n) {
    var i
    for (i = 0; i < n; i++) {
      jit_forget(32 + table[at + i], 32 + table[at + i])
    }
  }

  // "first,step" of the registers of a vector, or null if they do not follow one
  // another evenly.
  function jit_layout(table, at, n) {
    var step = table[at + 1] - table[at]
    var i
    for (i = 2; i < n; i++) {
      if (table[at + i] - table[at + i - 1] !== step) {
        return null
      }
    }
    return table[at] + "," + step
  }

  // "first,step,columns" of a matrix, or null.
  function jit_matrixLayout(n, at) {
    var column = VFPU_MREGS[at + 4] - VFPU_MREGS[at]
    var first = jit_layout(VFPU_MREGS, at, n)
    var i
    var j
    for (i = 1; i < n; i++) {
      for (j = 0; j < n; j++) {
        if (
          VFPU_MREGS[at + i * 4 + j] - VFPU_MREGS[at + i * 4 + j - 4] !==
          column
        ) {
          return null
        }
      }
    }
    return first === null ? null : first + "," + column
  }

  // Whether two vectors or matrices (in columns of 4 places) share a register.
  function jit_overlap(table, at, columns, table2, at2, columns2, n) {
    var i
    var j
    for (i = 0; i < columns * 4; i++) {
      for (j = 0; j < columns2 * 4; j++) {
        if (
          (i & 3) < n &&
          (j & 3) < n &&
          table[at + i] === table2[at2 + j]
        ) {
          return true
        }
      }
    }
    return false
  }

  function jit_flushMatrix(n, at) {
    var i
    for (i = 0; i < n; i++) {
      jit_flushLanes(VFPU_MREGS, at + i * 4, n)
    }
  }

  // One VFPU instruction.
  function jit_vfpu(op, top, rs, rt, imm) {
    var n = GetVecSize(op)
    var vd = op & 0x7f
    var vs = (op >> 8) & 0x7f
    var vt = (op >> 16) & 0x7f
    var sub = (op >>> 23) & 7
    var done = false
    var i
    var t
    switch (top) {
      case 50: // lv.s
        jit_loadFloat(32 + voffset[rt | ((op & 3) << 5)], rs, imm & ~3)
        return
      case 58: // sv.s
        jit_storeFloat(32 + voffset[rt | ((op & 3) << 5)], rs, imm & ~3)
        return
      case 54: // lv.q
        t = jit_vector(4, rt | ((op & 1) << 5))
        for (i = 0; i < 4; i++) {
          jit_loadFloat(32 + VFPU_VREGS[t + i], rs, (imm & ~3) + i * 4)
        }
        return
      case 62: // sv.q
        t = jit_vector(4, rt | ((op & 1) << 5))
        for (i = 0; i < 4; i++) {
          jit_storeFloat(32 + VFPU_VREGS[t + i], rs, (imm & ~3) + i * 4)
        }
        return
      case 53: // lvl.q, lvr.q
      case 61: // svl.q, svr.q
        done = jit_unalignedVFPU(top, rs, rt | ((op & 1) << 5), imm)
        if (done) {
          return
        }
        break
      case 18:
        done = jit_moveVFPU(op, rs, rt)
        break
      case 55:
        done = true
        if (sub < 2) {
          jit_state.s = op & 0xfffff
          return
        }
        if (sub < 4) {
          jit_state.t = op & 0xfffff
          return
        }
        if (sub < 6) {
          jit_state.d = op & 0xfff
          return
        }
        i_f32[0] = (op << 16) >> 16
        jit_destination(
          1,
          vt,
          [
            jit_constant(sub === 6 ? i_s32[0] : vfpu_h2f(op & 0xffff)),
          ],
          jit_state.d
        )
        break
      case 63: // vflush
        if (op >>> 16 !== 0xffff) {
          jit_eatPrefixes()
        }
        return
      case 24:
        done = sub !== 2 && jit_arithmetic(op, n, vd, vs, vt, sub)
        break
      case 25:
        done =
          sub === 0
            ? jit_arithmetic(op, n, vd, vs, vt, 3)
            : jit_products(n, vd, vs, vt, sub)
        break
      case 27:
        done = jit_comparisons(op, n, vd, vs, vt, sub)
        break
      case 52:
        done = jit_vfpu4(op, n, vd, vs, (op >>> 16) & 31, (op >>> 21) & 31)
        break
      case 60:
        done = jit_matrices(op, n, vd, vs, vt, (op >>> 21) & 31)
        break
    }
    if (done) {
      if ((int_info[int_index(op)].flags & OUT_EAT_PREFIX) !== 0) {
        jit_eatPrefixes()
      }
    } else {
      jit_fallback(op)
    }
  }

  // mfv, mtv; mfvc of a prefix, that is known here and not in VFPU_CTRL.
  function jit_moveVFPU(op, rs, rt) {
    var imm = op & 0xff
    var n = 32 + voffset[imm & 127]
    if (imm >= 128) {
      if (rs === 3 && imm < 131) {
        jit_setConstant(
          rt,
          imm === 128 ? jit_state.s : imm === 129 ? jit_state.t : jit_state.d
        )
        return true
      }
      return false
    }
    if (rs === 3) {
      if (rt !== 0) {
        jit_set(rt, jit_i(jit_read(n)))
      }
    } else {
      jit_write(
        n,
        jit_state.c[rt] !== null
          ? jit_constant(jit_state.c[rt])
          : jit_newBits("r" + rt)
      )
    }
    return true
  }

  // Both prefixes are the default, and the result has no mask.
  function jit_isPlain() {
    return (
      jit_state.s === 0xe4 && jit_state.t === 0xe4 && jit_state.d < 0x100
    )
  }

  // There are no prefixes at all.
  function jit_noPrefix() {
    return jit_isPlain() && jit_state.d === 0
  }

  // vadd, vsub, vmul (sub 3) and vdiv (sub 7)
  function jit_arithmetic(op, n, vd, vs, vt, sub) {
    var values = []
    var sign = sub === 0 ? "+" : sub === 1 ? "-" : sub === 3 ? "*" : "/"
    var a
    var b
    var i
    if (sub === 7 && n !== 1 && !jit_noPrefix()) {
      return false
    }
    a = jit_source(n, vs, jit_state.s)
    b = jit_source(n, vt, jit_state.t)
    if (a === null || b === null) {
      return false
    }
    for (i = 0; i < n; i++) {
      values.push(jit_newFloat("fr(" + jit_f(a[i]) + sign + jit_f(b[i]) + ")"))
    }
    jit_destination(n, vd, values, jit_state.d)
    return true
  }

  // lvl.q and svl.q go down from the address to the start of its 16 bytes, from
  // the last lane on, and lvr.q and svr.q go up to the end, from the first one.
  function jit_unalignedVFPU(top, rs, reg, imm) {
    var t = jit_vector(4, reg)
    var right = (imm & 2) !== 0
    var close = ""
    var texts = []
    var index
    var lane
    var v
    var i
    if (!jit_fast) {
      return false
    }
    index = jit_temp("i")
    jit_emit(index + "=" + jit_index(rs, imm & ~3, 2) + ";")
    for (i = 0; i < 4; i++) {
      lane = 32 + VFPU_VREGS[t + (right ? i : 3 - i)]
      v = "[" + index + (right ? "+" : "-") + i + "]"
      if (top === 61) {
        texts.push(
          jit_hasFloat(jit_read(lane))
            ? "HF32" + v + "=" + jit_f(jit_read(lane)) + ";"
            : "H32" + v + "=" + jit_i(jit_read(lane)) + ";"
        )
      } else if (i === 0) {
        jit_write(lane, jit_newBits("H32" + v + "|0"))
      } else {
        jit_write(
          lane,
          jit_newBits(
            "(" +
              index +
              "&3)" +
              (right ? "<" + (4 - i) : ">" + (i - 1)) +
              "?H32" +
              v +
              "|0:" +
              jit_i(jit_read(lane))
          )
        )
      }
    }
    // The lanes after the end of the 16 bytes are not stored.
    for (i = 0; i < texts.length; i++) {
      if (i > 0) {
        jit_emit(
          "if((" + index + "&3)" + (right ? "<" + (4 - i) : ">" + (i - 1)) + "){"
        )
        close += "}"
      }
      jit_emit(texts[i])
    }
    if (close !== "") {
      jit_emit(close)
    }
    return true
  }

  // vdot, vscl, vhdp, vcrs and vdet
  function jit_products(n, vd, vs, vt, sub) {
    var values = []
    var s = jit_vector(n, vs)
    var t = jit_vector(n, vt)
    var a
    var b
    var i
    switch (sub) {
      case 1: // vdot
      case 4: // vhdp
        if (!jit_isPlain()) {
          return false
        }
        jit_flushLanes(VFPU_VREGS, s, n)
        jit_flushLanes(VFPU_VREGS, t, n)
        a = jit_layout(VFPU_VREGS, s, n)
        b = jit_layout(VFPU_VREGS, t, n)
        if (sub === 1 && n > 2 && a !== null && b !== null) {
          jit_emit(
            "DOT" + n + "(" + voffset[vd] + "," + a + "," + b + ");"
          )
          jit_finishSingle(vd)
          return true
        }
        jit_emit(
          (sub === 1 ? "VDOT(" : "VHDP(") +
            n +
            "," +
            voffset[vd] +
            "," +
            s +
            "," +
            t +
            ");"
        )
        jit_finishSingle(vd)
        return true
      case 2: // vscl
        if (jit_state.t !== 0xe4) {
          return false
        }
        a = jit_source(n, vs, jit_state.s)
        if (a === null) {
          return false
        }
        b = jit_f(jit_read(32 + voffset[vt]))
        for (i = 0; i < n; i++) {
          values.push(jit_newFloat("fr(" + jit_f(a[i]) + "*" + b + ")"))
        }
        jit_destination(n, vd, values, jit_state.d)
        return true
      case 5: // vcrs
        if (n !== 3 || jit_state.s !== 0xe4 || jit_state.t !== 0xe4) {
          return false
        }
        a = jit_source(3, vs, 0xe4)
        b = jit_source(3, vt, 0xe4)
        for (i = 0; i < 3; i++) {
          values.push(
            jit_newFloat(
              "fr(" + jit_f(a[(i + 1) % 3]) + "*" + jit_f(b[(i + 2) % 3]) + ")"
            )
          )
        }
        jit_destination(3, vd, values, jit_state.d)
        return true
      case 6: // vdet
        if (n !== 2 || !jit_isPlain()) {
          return false
        }
        jit_flushLanes(VFPU_VREGS, s, n)
        jit_flushLanes(VFPU_VREGS, t, n)
        jit_emit("VDET(" + voffset[vd] + "," + s + "," + t + ");")
        jit_finishSingle(vd)
        return true
    }
    return false
  }

  // After a helper that wrote one lane.
  function jit_finishSingle(vd) {
    var n = 32 + voffset[vd]
    jit_forget(n, n)
    if ((jit_state.d & 1) !== 0) {
      jit_write(n, jit_saturateLane(jit_read(n), jit_state.d & 3))
    }
  }

  // vcmp, vmin, vmax, vsge and vslt
  function jit_comparisons(op, n, vd, vs, vt, sub) {
    var a = jit_source(n, vs, jit_state.s)
    var b = jit_source(n, vt, jit_state.t)
    var values = []
    var x
    var y
    var i
    if (a === null || b === null) {
      return false
    }
    switch (sub) {
      case 0:
        jit_vcmp(op & 15, n, a, b)
        return true
      case 2: // vmin
      case 3: // vmax
        for (i = 0; i < n; i++) {
          x = jit_i(a[i])
          y = jit_i(b[i])
          values.push(
            jit_newBits(
              "MK(" +
                x +
                (sub === 2 ? ")<MK(" : ")>MK(") +
                y +
                ")?" +
                x +
                ":" +
                y
            )
          )
        }
        jit_destination(n, vd, values, jit_state.d)
        return true
      case 6: // vsge
      case 7: // vslt
        for (i = 0; i < n; i++) {
          values.push(
            jit_newFloat(
              jit_f(a[i]) + (sub === 6 ? ">=" : "<") + jit_f(b[i]) + "?1:0"
            )
          )
        }
        jit_destination(n, vd, values, jit_state.d & 0xf00)
        return true
    }
    return false
  }

  function jit_vcmp(condition, n, a, b) {
    var all = (1 << n) - 1
    var text = ""
    var name
    var c
    var x
    var i
    for (i = 0; i < n; i++) {
      switch (condition) {
        case 0: // FL
          c = "false"
          break
        case 4: // TR
          c = "true"
          break
        case 8: // EZ
          c = jit_f(a[i]) + "===0"
          break
        case 12: // NZ
          c = jit_f(a[i]) + "!==0"
          break
        case 9: // EN
        case 13: // NN
          x = jit_f(a[i])
          c = x + (condition === 9 ? "!==" : "===") + x
          break
        case 10: // EI
        case 14: // NI
          c =
            "(" +
            jit_i(a[i]) +
            "&2147483647)" +
            (condition === 10 ? "===" : "!==") +
            "2139095040"
          break
        case 11: // ES
        case 15: // NS
          c =
            "(" +
            jit_i(a[i]) +
            "&2139095040)" +
            (condition === 11 ? "===" : "!==") +
            "2139095040"
          break
        default:
          c =
            jit_f(a[i]) +
            ["", "===", "<", "<=", "", "!==", ">=", ">"][condition] +
            jit_f(b[i])
      }
      if (n === 1) {
        // Any and all are the same thing.
        jit_emit("cc=cc&-50|(" + c + "?49:0);")
        jit_state.cc = c
        return
      }
      text += (i === 0 ? "" : "|") + "(" + c + "?" + (1 << i) + ":0)"
    }
    name = jit_temp("i")
    jit_emit(
      name +
        "=" +
        text +
        ";cc=cc&" +
        ~(all | 48) +
        "|" +
        name +
        "|(" +
        name +
        "!==0?16:0)|(" +
        name +
        "===" +
        all +
        "?32:0);"
    )
    jit_state.cc = null
  }

  // The primary opcode 52. type is the field at 21, and kind the one at 16.
  function jit_vfpu4(op, n, vd, vs, kind, type) {
    var values = []
    var a = null
    var x
    var i
    if (type === 0) {
      return jit_vv2op(n, vd, vs, kind)
    }
    if (type === 1) {
      return jit_conversions(n, vd, vs, kind)
    }
    if (type === 2) {
      return jit_vfpu9(op, n, vd, vs, kind)
    }
    if (type === 3) {
      // vcst
      for (i = 0; i < n; i++) {
        values.push(jit_constant(cst_constantBits[kind]))
      }
      jit_destination(n, vd, values, jit_state.d)
      return true
    }
    if (type > 21) {
      return false
    }
    a = jit_source(n, vs, jit_state.s)
    if (a === null) {
      return false
    }
    if (type === 21) {
      return jit_vcmov(op, n, vd, a)
    }
    for (i = 0; i < n; i++) {
      if (type === 20) {
        // vi2f
        values.push(
          jit_newFloat("fr(" + jit_i(a[i]) + "*" + Math.pow(2, -kind) + ")")
        )
      } else {
        // vf2in, vf2iz, vf2iu, vf2id
        x = jit_temp("t")
        jit_emit(
          x +
            "=" +
            (type === 18 ? "ce(" : type === 19 ? "fl(" : "(") +
            jit_f(a[i]) +
            "*" +
            Math.pow(2, kind) +
            ");"
        )
        if (type === 16) {
          x = jit_roundEven(x)
        }
        values.push(jit_newBits(jit_saturate(x)))
      }
    }
    jit_destination(
      n,
      vd,
      values,
      type === 20 ? jit_state.d : jit_state.d & 0xf00
    )
    return true
  }

  function jit_vcmov(op, n, vd, a) {
    var tf = (op >> 19) & 1
    var imm3 = (op >> 16) & 7
    var values = []
    var old
    var bit
    var c
    var i
    if (jit_state.t !== 0xe4) {
      return false
    }
    old = jit_source(n, vd, 0xe4)
    for (i = 0; i < n; i++) {
      bit = imm3 === 6 ? i : imm3
      if (bit === 7) {
        // Always clear.
        values.push(tf === 1 ? a[i] : old[i])
        continue
      }
      c =
        jit_state.cc !== null && (bit === 0 || bit === 4 || bit === 5)
          ? "(" + jit_state.cc + ")"
          : "(cc&" + (1 << bit) + ")!==0"
      if (jit_hasFloat(a[i]) || jit_hasFloat(old[i])) {
        values.push(
          jit_newFloat(
            c +
              "?" +
              jit_f(tf === 0 ? a[i] : old[i]) +
              ":" +
              jit_f(tf === 0 ? old[i] : a[i])
          )
        )
      } else {
        values.push(
          jit_newBits(
            c +
              "?" +
              jit_i(tf === 0 ? a[i] : old[i]) +
              ":" +
              jit_i(tf === 0 ? old[i] : a[i])
          )
        )
      }
    }
    jit_destination(n, vd, values, jit_state.d)
    return true
  }

  function jit_vv2op(n, vd, vs, kind) {
    var values = []
    var s = jit_vector(n, vs)
    var d = jit_vector(n, vd)
    var prefix = jit_state.s
    var one
    var i
    if (kind === 3 || kind === 6 || kind === 7) {
      // vidt, vzero, vone
      if (prefix !== 0xe4) {
        return false
      }
      for (i = 0; i < n; i++) {
        one =
          kind === 7 ||
          (kind === 3 && (vd & (n >= 3 ? 3 : 1)) === (i & (n >= 3 ? 3 : 1)))
        values.push(jit_constant(one ? FLOAT_ONE : 0))
      }
      jit_destination(n, vd, values, jit_state.d)
      return true
    }
    if (kind < 16) {
      // vmov, vabs, vneg, vsat0, vsat1
      values = jit_source(
        n,
        vs,
        kind === 1 ? prefix | 0xf00 : kind === 2 ? prefix | 0xf0000 : prefix
      )
      if (values === null) {
        return false
      }
      if (kind >= 4) {
        for (i = 0; i < n; i++) {
          values[i] = jit_saturateLane(values[i], kind === 4 ? 1 : 3)
        }
      }
      jit_destination(
        n,
        vd,
        values,
        kind === 5 ? jit_state.d & 0xf00 : jit_state.d
      )
      return true
    }
    if (n === 1 ? !jit_isPlain() : !jit_noPrefix()) {
      return false
    }
    // One lane at a time: a result can not go over an operand still to be read.
    if (n !== 1 && vd !== vs && GetVectorOverlap(vd, n, vs, n) !== 0) {
      return false
    }
    jit_flushLanes(VFPU_VREGS, s, n)
    for (i = 0; i < n; i++) {
      jit_emit(
        "VU" +
          kind +
          "(" +
          VFPU_VREGS[d + i] +
          "," +
          VFPU_VREGS[s + i] +
          ");"
      )
    }
    if (n === 1) {
      jit_finishSingle(vd)
    } else {
      jit_forgetLanes(VFPU_VREGS, d, n)
    }
    return true
  }

  // Between integers and floats of other sizes (VFPU7).
  function jit_conversions(n, vd, vs, kind) {
    var values = []
    var a
    var x
    var i
    var out
    if (kind < 24 || jit_state.s !== 0xe4) {
      return false
    }
    a = jit_source(n, vs, 0xe4)
    switch (kind) {
      case 24: // vuc2ifs
      case 25: // vc2i
        x = jit_i(a[0])
        for (i = 0; i < 4; i++) {
          values.push(
            jit_newBits(
              kind === 24
                ? "im(" + x + ">>>" + i * 8 + "&255,16843009)>>>1"
                : x + "<<" + (24 - i * 8) + "&-16777216"
            )
          )
        }
        jit_destination(4, vd, values, jit_state.d)
        return true
      case 26: // vus2i
      case 27: // vs2i
        out = n === 1 ? 2 : 4
        for (i = 0; i < out >> 1; i++) {
          x = jit_i(a[i])
          if (kind === 26) {
            values.push(jit_newBits("(" + x + "&65535)<<15"))
            values.push(jit_newBits("(" + x + "&-65536)>>>1"))
          } else {
            values.push(jit_newBits(x + "<<16"))
            values.push(jit_newBits(x + "&-65536"))
          }
        }
        jit_destination(out, vd, values, jit_state.d)
        return true
      case 28: // vi2uc
      case 29: // vi2c
        out = ""
        for (i = 0; i < n; i++) {
          x = jit_i(a[i])
          out +=
            (i === 0 ? "" : "|") +
            (kind === 29
              ? "(" + x + ">>>24)<<" + i * 8
              : "(" + x + "<0?0:" + x + ">>23)<<" + i * 8)
        }
        jit_destination(1, vd, [jit_newBits(out)], jit_state.d)
        return true
      case 30: // vi2us
      case 31: // vi2s
        if ((n & 1) !== 0) {
          return false
        }
        for (i = 0; i < n; i += 2) {
          x = jit_i(a[i])
          out = jit_i(a[i + 1])
          values.push(
            jit_newBits(
              kind === 30
                ? "(" +
                    x +
                    "<0?0:" +
                    x +
                    ">>15)|(" +
                    out +
                    "<0?0:" +
                    out +
                    ">>15)<<16"
                : x + ">>>16|" + out + "&-65536"
            )
          )
        }
        jit_destination(n >> 1, vd, values, jit_state.d)
        return true
    }
    return false
  }

  function jit_vfpu9(op, n, vd, vs, kind) {
    var values = []
    var s = jit_vector(n, vs)
    var other
    var minus
    var a
    var x
    var i
    if (kind === 16) {
      // vmfvc of a prefix
      i = (op >> 8) & 0x7f
      if (i > 2) {
        return false
      }
      jit_write(
        32 + voffset[vd],
        jit_constant(i === 0 ? jit_state.s : i === 1 ? jit_state.t : jit_state.d)
      )
      return true
    }
    if (kind === 6 || kind === 7) {
      // vfad, vavg
      if (!jit_isPlain()) {
        return false
      }
      jit_flushLanes(VFPU_VREGS, s, n)
      jit_emit(
        "VSUM(" +
          n +
          "," +
          voffset[vd] +
          "," +
          s +
          "," +
          vfpuPrefixConstantBits[kind === 6 ? 1 : [0, 3, 5, 6][n - 1]] +
          ");"
      )
      jit_finishSingle(vd)
      return true
    }
    if (kind > 10 || jit_state.s !== 0xe4 || jit_state.t !== 0xe4) {
      return false
    }
    a = jit_source(n, vs, 0xe4)
    switch (kind) {
      case 2: // vbfy1
      case 3: // vbfy2
        if (n !== 4 && (kind === 3 || n !== 2)) {
          return false
        }
        for (i = 0; i < n; i++) {
          other = kind === 2 ? i ^ 1 : i ^ 2
          minus = other < i
          values.push(
            jit_newFloat(
              "fr(" +
                jit_f(a[minus ? other : i]) +
                (minus ? "-" : "+") +
                jit_f(a[minus ? i : other]) +
                ")"
            )
          )
        }
        break
      case 4: // vocp
        for (i = 0; i < n; i++) {
          values.push(jit_newFloat("fr(1-" + jit_f(a[i]) + ")"))
        }
        break
      case 5: // vsocp
        if (n > 2) {
          return false
        }
        for (i = 0; i < n; i++) {
          values.push(
            jit_saturateLane(jit_newFloat("fr(1-" + jit_f(a[i]) + ")"), 1)
          )
          values.push(jit_saturateLane(a[i], 1))
        }
        jit_destination(n * 2, vd, values, jit_state.d & 0xf00)
        return true
      case 10: // vsgn
        for (i = 0; i < n; i++) {
          x = jit_i(a[i])
          values.push(
            jit_newFloat("(" + x + "&2139095040)===0?0:" + x + "<0?-1:1")
          )
        }
        break
      default:
        return false
    }
    jit_destination(n, vd, values, jit_state.d)
    return true
  }

  // The primary opcode 60.
  function jit_matrices(op, n, vd, vs, vt, type) {
    var d = jit_matrix(n, vd)
    var s = jit_matrix(n, vs)
    var t = jit_matrix(n, vt)
    var kind = (op >> 16) & 15
    var values = []
    var scale
    var a
    var b
    var c
    var i
    var j
    if (!jit_noPrefix()) {
      return false
    }
    if (type < 4) {
      // vmmul
      jit_flushMatrix(n, s)
      jit_flushMatrix(n, t)
      a = jit_matrixLayout(n, d)
      b = jit_matrixLayout(n, s)
      c = jit_matrixLayout(n, t)
      if (
        n > 2 &&
        a !== null &&
        b !== null &&
        c !== null &&
        !jit_overlap(VFPU_MREGS, d, n, VFPU_MREGS, s, n, n) &&
        !jit_overlap(VFPU_MREGS, d, n, VFPU_MREGS, t, n, n)
      ) {
        jit_emit("VMV(" + n + "," + a + "," + b + "," + c + ");")
      } else {
        jit_emit("VMMUL(" + n + "," + d + "," + s + "," + t + ");")
      }
      for (i = 0; i < n; i++) {
        jit_forgetLanes(VFPU_MREGS, d + i * 4, n)
      }
      return true
    }
    if (type < 16) {
      // vtfm2 to vtfm4, vhtfm2 to vhtfm4: from the size of the matrix, j
      j = (type >> 2) + 1
      if (n !== j && n !== j - 1) {
        return false
      }
      s = jit_matrix(j, vs)
      t = jit_vector(j, vt)
      d = jit_vector(j, vd)
      jit_flushMatrix(j, s)
      jit_flushLanes(VFPU_VREGS, t, n)
      a = jit_layout(VFPU_VREGS, d, j)
      b = jit_matrixLayout(j, s)
      c = jit_layout(VFPU_VREGS, t, j)
      if (
        n === j &&
        n > 2 &&
        a !== null &&
        b !== null &&
        c !== null &&
        !jit_overlap(VFPU_VREGS, d, 1, VFPU_MREGS, s, n, n) &&
        !jit_overlap(VFPU_VREGS, d, 1, VFPU_VREGS, t, 1, n)
      ) {
        jit_emit("VTV(" + n + "," + a + "," + b + "," + c + ");")
      } else {
        jit_emit(
          "VTFM(" + j + "," + n + "," + d + "," + s + "," + t + ");"
        )
      }
      jit_forgetLanes(VFPU_VREGS, d, j)
      return true
    }
    if (type < 20 || (type === 28 && kind === 0)) {
      // vmscl, vmmov
      scale = type < 20 ? jit_f(jit_read(32 + voffset[vt])) : null
      for (i = 0; i < n * 4; i++) {
        if ((i & 3) < n) {
          values[i] = jit_read(32 + VFPU_MREGS[s + i])
          if (scale !== null) {
            values[i] = jit_newFloat(
              "fr(" + jit_f(values[i]) + "*" + scale + ")"
            )
          }
        }
      }
    } else if (type < 24) {
      // vcrsp, vqmul
      if (n < 3) {
        return false
      }
      s = jit_vector(n, vs)
      t = jit_vector(n, vt)
      d = jit_vector(n, vd)
      jit_flushLanes(VFPU_VREGS, s, n)
      jit_flushLanes(VFPU_VREGS, t, n)
      jit_emit(
        (n === 3 ? "VCRSP(" : "VQMUL(") + d + "," + s + "," + t + ");"
      )
      jit_forgetLanes(VFPU_VREGS, d, n)
      return true
    } else if (type === 28) {
      // vmidt, vmzero, vmone
      for (i = 0; i < n * 4; i++) {
        values[i] = jit_constant(
          kind === 7 || (kind === 3 && i >> 2 === (i & 3)) ? FLOAT_ONE : 0
        )
      }
    } else if (type === 29) {
      return jit_vrot(op, n, vd, vs)
    } else {
      return false
    }
    for (i = 0; i < n * 4; i++) {
      if ((i & 3) < n) {
        jit_write(32 + VFPU_MREGS[d + i], values[i])
      }
    }
    return true
  }

  function jit_vrot(op, n, vd, vs) {
    var d = jit_vector(n, vd)
    var s = voffset[vs]
    var i
    for (i = 0; i < n; i++) {
      if (VFPU_VREGS[d + i] === s) {
        return false
      }
    }
    if (jit_state.dirty[32 + s]) {
      jit_store(32 + s)
    }
    jit_emit(
      "VROT(" +
        n +
        "," +
        d +
        "," +
        s +
        "," +
        ((op >> 18) & 3) +
        "," +
        ((op >> 16) & 3) +
        "," +
        ((op >> 20) & 1) +
        ");"
    )
    jit_forgetLanes(VFPU_VREGS, d, n)
    return true
  }
