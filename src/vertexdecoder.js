  // GPU/Common/VertexDecoderCommon.cpp and .h: turns the vertices of the PSP, in
  // any of their formats, into one the shaders can read.
  //
  // JS: instead of the vertex JITs (VertexDecoderArm64.cpp...) the source of a
  // function in JavaScript is written for each vertex type, once. Where the page
  // forbids that (a Content-Security-Policy), VertexDecoder_DecodeSteps does the
  // same with the steps of the interpreter. The options are those of GLES:
  // 8-bit normals stay as such, and the decoder skins. The doubled texture
  // coordinates of the HD remasters are left out.
  //
  // The decoded vertex is, in this order and only with what the type has: uv (2
  // floats), color (RGBA8888), normal (4 s8, 4 s16 or 3 floats) and position (3
  // floats). It is always a whole number of words.
  var DEC_NONE = 0
  var DEC_FLOAT_1 = 1
  var DEC_FLOAT_2 = 2
  var DEC_FLOAT_3 = 3
  var DEC_FLOAT_4 = 4
  var DEC_S8_3 = 5
  var DEC_S16_3 = 6
  var DEC_U8_1 = 7
  var DEC_U8_2 = 8
  var DEC_U8_3 = 9
  var DEC_U8_4 = 10
  var DEC_U16_1 = 11
  var DEC_U16_2 = 12
  var DEC_U16_3 = 13
  var DEC_U16_4 = 14

  var vtx_tcsize = [0, 2, 4, 8]
  var vtx_tcalign = [0, 1, 2, 4]
  var vtx_colsize = [0, 0, 0, 0, 2, 2, 2, 4]
  var vtx_colalign = [0, 0, 0, 0, 2, 2, 2, 4]
  var vtx_nrmsize = [0, 3, 6, 12]
  var vtx_nrmalign = [0, 1, 2, 4]
  // No position is read as 3 bytes that are not used.
  var vtx_possize = [3, 3, 6, 12]
  var vtx_posalign = [1, 1, 2, 4]
  var vtx_wtsize = [0, 1, 2, 4]
  var vtx_wtalign = [0, 1, 2, 4]

  // The matrix that the steps of the weights leave for the next ones.
  var vtx_skinMatrix = new Float32Array(12)

  // What GetIndexBounds returns.
  var indexLowerBound = 0
  var indexUpperBound = 0

  // A buffer of ours with the views that the decoders use, both to read (instead
  // of the memory of the PSP) and to write.
  function VertexBuffer(bytes) {
    this.buffer = new ArrayBuffer(bytes)
    this.S8 = new Int8Array(this.buffer)
    this.U8 = new Uint8Array(this.buffer)
    this.S16 = new Int16Array(this.buffer)
    this.U16 = new Uint16Array(this.buffer)
    this.S32 = new Int32Array(this.buffer)
    this.F32 = new Float32Array(this.buffer)
  }

  function UVScale() {
    this.uScale = 1
    this.vScale = 1
    this.uOff = 0
    this.vOff = 0
  }

  function DecFmtSize(fmt) {
    switch (fmt) {
      case DEC_NONE:
        return 0
      case DEC_FLOAT_2:
      case DEC_S16_3:
      case DEC_U16_3:
      case DEC_U16_4:
        return 8
      case DEC_FLOAT_3:
        return 12
      case DEC_FLOAT_4:
        return 16
      default:
        return 4
    }
  }

  function DecVtxFormat() {
    this.w0fmt = 0
    this.w0off = 0
    this.w1fmt = 0
    this.w1off = 0
    this.uvfmt = 0
    this.uvoff = 0
    this.c0fmt = 0
    this.c0off = 0
    this.c1fmt = 0
    this.c1off = 0
    this.nrmfmt = 0
    this.nrmoff = 0
    this.posoff = 0
    this.cpuLit = 0
    this.cpuLitOff = 0
    this.stride = 0
    this.id = 0
  }

  DecVtxFormat.prototype.ComputeID = function () {
    this.id =
      this.w0fmt |
      (this.w1fmt << 4) |
      (this.uvfmt << 8) |
      (this.c0fmt << 12) |
      (this.c1fmt << 16) |
      (this.nrmfmt << 20) |
      ((this.cpuLit ? 1 : 0) << 24)
  }

  DecVtxFormat.prototype.InitializeFromID = function (id) {
    this.id = id
    this.w0fmt = id & 0xf
    this.w1fmt = (id >> 4) & 0xf
    this.uvfmt = (id >> 8) & 0xf
    this.c0fmt = (id >> 12) & 0xf
    this.c1fmt = (id >> 16) & 0xf
    this.nrmfmt = (id >> 20) & 0xf
    this.cpuLit = (id >> 24) & 1
    this.w0off = 0
    this.w1off = this.w0off + DecFmtSize(this.w0fmt)
    this.uvoff = this.w1off + DecFmtSize(this.w1fmt)
    this.c0off = this.uvoff + DecFmtSize(this.uvfmt)
    this.c1off = this.c0off + DecFmtSize(this.c0fmt)
    this.nrmoff = this.c1off + DecFmtSize(this.c1fmt)
    this.posoff = this.nrmoff + DecFmtSize(this.nrmfmt)
    this.cpuLitOff = 0
    this.stride = this.posoff + 12
  }

  // inds: an address. The result is in indexLowerBound and indexUpperBound.
  // JS: 16 and 32-bit indices are read aligned.
  function GetIndexBounds(inds, count, vertType) {
    var idx = vertType & GE_VTYPE_IDX_MASK
    var lowerBound = 0xffff
    var upperBound = 0
    var heap = HEAPU16
    var step = 1
    var value
    var p
    var end
    if (idx === 0) {
      indexLowerBound = 0
      indexUpperBound = count > 0 ? (count - 1) & 0xffff : 0
      return
    }
    p = Memory_Offset(inds)
    if (idx === GE_VTYPE_IDX_8BIT) {
      heap = HEAPU8
      lowerBound = 0xff
    } else {
      p = p >> 1
      if (idx === GE_VTYPE_IDX_32BIT) {
        // The PSP ignores the upper 16 bits.
        p = p & ~1
        step = 2
      }
    }
    end = p + count * step
    for (; p < end; p += step) {
      value = heap[p]
      if (value > upperBound) {
        upperBound = value
      }
      if (value < lowerBound) {
        lowerBound = value
      }
    }
    indexLowerBound = lowerBound
    indexUpperBound = upperBound
  }

  function IsValidIndexedDrawRange(vertexAddr, indexAddr, count, vertType, vertexSize) {
    var idx = vertType & GE_VTYPE_IDX_MASK
    var indexShift = (idx >> GE_VTYPE_IDX_SHIFT) - 1
    var maxIndex = idx === GE_VTYPE_IDX_8BIT ? 0xff : 0xffff
    if (!Memory_IsValidRange(indexAddr, count << indexShift)) {
      return false
    }
    // This usually saves looking at the indices.
    if (Memory_IsValidRange(vertexAddr, (maxIndex + 1) * vertexSize)) {
      return true
    }
    if (count <= 0) {
      return true
    }
    GetIndexBounds(indexAddr, count, vertType)
    return Memory_IsValidRange(vertexAddr, (indexUpperBound + 1) * vertexSize)
  }

  // Checks that the indices of a draw, and every vertex they can reach, are in
  // valid memory.
  function IsValidDrawRange(vertexAddr, indexAddr, count, vertType, vertexSize) {
    if ((vertType & GE_VTYPE_IDX_MASK) === 0) {
      return Memory_IsValidRange(vertexAddr, count * vertexSize)
    }
    return IsValidIndexedDrawRange(vertexAddr, indexAddr, count, vertType, vertexSize)
  }

  // The decoder depends on the UV generation mode, so that goes on top.
  function GetVertTypeID(vertType, uvGenMode) {
    return (vertType & 0xffffff) | (uvGenMode << 24)
  }

  function VertTypeIDUVGenMode(vertType) {
    return (vertType >> 24) & 3
  }

  function VertexDecoder() {
    this.fmt_ = 0
    this.decFmt = new DecVtxFormat()
    this.throughmode = false
    this.skinInDecode = false
    this.size = 0
    this.onesize_ = 0
    this.weightoff = 0
    this.tcoff = 0
    this.coloff = 0
    this.nrmoff = 0
    this.posoff = 0
    this.tc = 0
    this.col = 0
    this.nrm = 0
    this.pos = 0
    this.weighttype = 0
    this.idx = 0
    this.morphcount = 0
    this.nweights = 0
    this.biggest = 0
    // Whether the texture coordinates are multiplied by the scale of the texture.
    this.prescale = false
    this.jitted_ = null
  }

  VertexDecoder.prototype.VertexType = function () {
    return this.fmt_
  }

  VertexDecoder.prototype.GetDecVtxFmt = function () {
    return this.decFmt
  }

  // The size of a vertex of the PSP, with all its morph targets.
  VertexDecoder.prototype.VertexSize = function () {
    return this.size
  }

  VertexDecoder.prototype.SetVertexType = function (fmt) {
    var decFmt = this.decFmt
    var decOff = 0
    var size = 0
    var biggest = 0
    var mode = VertTypeIDUVGenMode(fmt)
    this.fmt_ = fmt
    this.throughmode = (fmt & GE_VTYPE_THROUGH) !== 0
    this.tc = fmt & 3
    this.col = (fmt >> 2) & 7
    this.nrm = (fmt >> 5) & 3
    this.pos = (fmt >> 7) & 3
    this.weighttype = (fmt >> 9) & 3
    this.idx = (fmt >> 11) & 3
    this.morphcount = ((fmt >> 18) & 7) + 1
    this.nweights = ((fmt >> 14) & 7) + 1
    this.skinInDecode = this.weighttype !== 0

    if (this.weighttype) {
      this.weightoff = size
      size += vtx_wtsize[this.weighttype] * this.nweights
      biggest = Math.max(biggest, vtx_wtalign[this.weighttype])
    }

    if (this.tc) {
      size = alignUp(size, vtx_tcalign[this.tc])
      this.tcoff = size
      size += vtx_tcsize[this.tc]
      biggest = Math.max(biggest, vtx_tcalign[this.tc])
      this.prescale =
        !this.throughmode &&
        (mode === GE_TEXMAP_TEXTURE_COORDS || mode === GE_TEXMAP_UNKNOWN)
      decFmt.uvfmt = DEC_FLOAT_2
      decFmt.uvoff = decOff
      decOff += DecFmtSize(decFmt.uvfmt)
    }

    if (this.col) {
      if (vtx_colalign[this.col]) {
        size = alignUp(size, vtx_colalign[this.col])
      }
      this.coloff = size
      size += vtx_colsize[this.col]
      biggest = Math.max(biggest, vtx_colalign[this.col])
      decFmt.c0fmt = DEC_U8_4
      decFmt.c0off = decOff
      decOff += DecFmtSize(decFmt.c0fmt)
    }

    if (this.nrm) {
      size = alignUp(size, vtx_nrmalign[this.nrm])
      this.nrmoff = size
      size += vtx_nrmsize[this.nrm]
      biggest = Math.max(biggest, vtx_nrmalign[this.nrm])
      if (this.skinInDecode || this.morphcount !== 1 || this.nrm === 3) {
        decFmt.nrmfmt = DEC_FLOAT_3
      } else {
        decFmt.nrmfmt = this.nrm === 1 ? DEC_S8_3 : DEC_S16_3
      }
      decFmt.nrmoff = decOff
      decOff += DecFmtSize(decFmt.nrmfmt)
    }

    // There is always a position.
    size = alignUp(size, vtx_posalign[this.pos])
    this.posoff = size
    size += vtx_possize[this.pos]
    biggest = Math.max(biggest, vtx_posalign[this.pos])
    decFmt.posoff = decOff
    decOff += 12

    decFmt.stride = decOff
    decFmt.ComputeID()

    size = alignUp(size, biggest)
    this.biggest = biggest
    this.onesize_ = size
    this.size = size * this.morphcount

    if (!this.pos) {
      ERROR_LOG("G3D", "Vertices without position found (and ignored): (%08x)", fmt)
    }
    this.jitted_ = VertexDecoder_Compile(this)
  }

  // dst: a VertexBuffer, from the byte dstOff on. startPtr: an address, or an
  // offset in host if that VertexBuffer is given.
  VertexDecoder.prototype.DecodeVerts = function (
    dst,
    dstOff,
    startPtr,
    uvScale,
    count,
    host
  ) {
    var out = dstOff >> 2
    var p
    if (!(count > 0)) {
      return
    }
    if ((startPtr & (this.biggest - 1)) !== 0) {
      // Bad alignment. Zero the vertices to be safe.
      fillArray(dst.S32, 0, out, out + count * (this.decFmt.stride >> 2))
      return
    }
    if (this.jitted_) {
      if (host) {
        this.jitted_(
          host.S8,
          host.U8,
          host.S16,
          host.U16,
          host.S32,
          host.F32,
          startPtr,
          dst.F32,
          dst.S32,
          out,
          count,
          uvScale,
          gstate_c,
          gstate_boneMatrix
        )
      } else {
        p = Memory_Offset(startPtr)
        this.jitted_(
          HEAP8,
          HEAPU8,
          HEAP16,
          HEAPU16,
          HEAP32,
          HEAPF32,
          p,
          dst.F32,
          dst.S32,
          out,
          count,
          uvScale,
          gstate_c,
          gstate_boneMatrix
        )
      }
    } else {
      VertexDecoder_DecodeSteps(
        this,
        dst,
        out,
        host ? startPtr : Memory_Offset(startPtr),
        uvScale,
        count,
        host || {
          S8: HEAP8,
          U8: HEAPU8,
          S16: HEAP16,
          U16: HEAPU16,
          S32: HEAP32,
          F32: HEAPF32,
        }
      )
    }
  }

  // The code generator --------------------------------------------------------

  // The source to read a component: type 1 to 3 (8, 16 bits, float) at the byte
  // off of the vertex p.
  function VertexDecoder_Load(type, isSigned, off) {
    var at = off ? "p+" + off : "p"
    if (type === 1) {
      return (isSigned ? "S8[" : "U8[") + at + "]"
    }
    if (type === 2) {
      return (isSigned ? "S16[" : "U16[") + "(" + at + ")>>1]"
    }
    return "F32[(" + at + ")>>2]"
  }

  // The component i of an attribute, with its morph targets added up.
  function VertexDecoder_LoadMorph(dec, type, isSigned, off, i) {
    var one = vtx_wtsize[type]
    var s
    var n
    if (dec.morphcount === 1) {
      return VertexDecoder_Load(type, isSigned, off + i * one)
    }
    s = "("
    for (n = 0; n < dec.morphcount; n++) {
      s +=
        (n ? "+" : "") +
        VertexDecoder_Load(type, isSigned, off + n * dec.onesize_ + i * one) +
        "*M" +
        n
    }
    return s + ")"
  }

  // The sums of the colors are truncated, so they are done with the precision of
  // a float: 0.3 + 0.7 has to be 1.
  function VertexDecoder_ColorMorph(dec, shift, mask, scale) {
    var s = ""
    var n
    var v
    for (n = 0; n < dec.morphcount; n++) {
      if (dec.col === 7) {
        v = "U8[p+" + (dec.coloff + n * dec.onesize_ + (shift >> 3)) + "]"
      } else {
        v =
          "(U16[(p+" +
          (dec.coloff + n * dec.onesize_) +
          ")>>1]>>" +
          shift +
          "&" +
          mask +
          ")"
      }
      v = "R(" + v + "*M" + n + (scale === 1 ? "" : "*" + scale) + ")"
      s = n ? "R(" + s + "+" + v + ")" : v
    }
    return s
  }

  function VertexDecoder_CompileColor(dec) {
    var out = "DI[o+" + (dec.decFmt.c0off >> 2) + "]="
    var load = "v=U16[(p+" + dec.coloff + ")>>1];"
    var s
    if (dec.col < 4) {
      // Invalid. The C++ leaves what there was.
      return out + "0;\n"
    }
    if (dec.morphcount === 1) {
      switch (dec.col) {
        case 4:
          return (
            load +
            out +
            "(v&31)<<3|(v&28)>>2|(v&2016)<<5|(v&1536)>>1|(v&63488)<<8|(v&57344)<<3|-16777216;\n"
          )
        case 5:
          return (
            load +
            "a&=v;v=(v&31)<<3|(v&992)<<6|(v&31744)<<9|(v&32768)<<16;" +
            out +
            "v&16777215|(v>>5&460551)|(v>>31)<<24;\n"
          )
        case 6:
          return (
            load +
            "a&=v;v=v&15|(v&240)<<4|(v&3840)<<8|(v&61440)<<12;" +
            out +
            "v|v<<4;\n"
          )
        default:
          return "v=S32[(p+" + dec.coloff + ")>>2];a&=v;" + out + "v;\n"
      }
    }
    switch (dec.col) {
      case 4:
        s =
          "q=" +
          VertexDecoder_ColorMorph(dec, 0, 31, "8.225806451612904") +
          ";g=" +
          VertexDecoder_ColorMorph(dec, 5, 63, "4.0476190476190474") +
          ";b=" +
          VertexDecoder_ColorMorph(dec, 11, 31, "8.225806451612904") +
          ";t=255;"
        break
      case 5:
        s =
          "q=" +
          VertexDecoder_ColorMorph(dec, 0, 31, "8.225806451612904") +
          ";g=" +
          VertexDecoder_ColorMorph(dec, 5, 31, "8.225806451612904") +
          ";b=" +
          VertexDecoder_ColorMorph(dec, 10, 31, "8.225806451612904") +
          ";t=" +
          VertexDecoder_ColorMorph(dec, 15, 1, "255") +
          ";"
        break
      case 6:
        s =
          "q=" +
          VertexDecoder_ColorMorph(dec, 0, 15, "17") +
          ";g=" +
          VertexDecoder_ColorMorph(dec, 4, 15, "17") +
          ";b=" +
          VertexDecoder_ColorMorph(dec, 8, 15, "17") +
          ";t=" +
          VertexDecoder_ColorMorph(dec, 12, 15, "17") +
          ";"
        break
      default:
        s =
          "q=" +
          VertexDecoder_ColorMorph(dec, 0, 255, 1) +
          ";g=" +
          VertexDecoder_ColorMorph(dec, 8, 255, 1) +
          ";b=" +
          VertexDecoder_ColorMorph(dec, 16, 255, 1) +
          ";t=" +
          VertexDecoder_ColorMorph(dec, 24, 255, 1) +
          ";"
    }
    if (dec.col !== 4) {
      s += "if(!(t>=255))a=0;"
    }
    return (
      s +
      "q=q<0?0:q>255?255:q|0;g=g<0?0:g>255?255:g|0;" +
      "b=b<0?0:b>255?255:b|0;t=t<0?0:t>255?255:t|0;" +
      out +
      "q|g<<8|b<<16|t<<24;\n"
    )
  }

  // The arguments of the function: the views to read from and the byte to start
  // at; the views to write to and the word to start at; the number of vertices;
  // the UVScale, gstate_c and the bones.
  function VertexDecoder_Source(dec) {
    var fmt = dec.decFmt
    var head = "var e=p+n*" + dec.size + ",R=Math.fround,a=-1,v=0"
    var body = ""
    var tail = ""
    var scale
    var i
    var j
    var s
    var off
    var nrm
    var morph = dec.morphcount !== 1

    if (typeof Math["fround"] !== "function") {
      head = "var e=p+n*" + dec.size + ",a=-1,v=0"
    }
    if (morph) {
      for (i = 0; i < dec.morphcount; i++) {
        head += ",M" + i + "=c.morphWeights[" + i + "]"
      }
      head += ",q=0,g=0,b=0,t=0"
    }

    if (dec.weighttype) {
      scale = ["", "*0.0078125", "*0.000030517578125", ""][dec.weighttype]
      for (j = 0; j < dec.nweights; j++) {
        head += ",w" + j + "=0"
        for (i = 0; i < 12; i++) {
          head += ",B" + (j * 12 + i) + "=B[" + (j * 12 + i) + "]"
        }
        body +=
          "w" +
          j +
          "=" +
          VertexDecoder_Load(
            dec.weighttype,
            false,
            dec.weightoff + j * vtx_wtsize[dec.weighttype]
          ) +
          scale +
          ";"
      }
      body += "\n"
      for (i = 0; i < 12; i++) {
        head += ",m" + i + "=0"
        s = ""
        for (j = 0; j < dec.nweights; j++) {
          s += (j ? "+" : "") + "w" + j + "*B" + (j * 12 + i)
        }
        body += "m" + i + "=" + s + ";\n"
      }
    }

    if (dec.tc) {
      off = fmt.uvoff >> 2
      head += ",u0=0,u1=0"
      if (dec.throughmode && dec.tc !== 1) {
        // The morph targets are not looked at. The largest and smallest are kept.
        for (i = 0; i < 2; i++) {
          s = "u" + i
          head +=
            dec.tc === 2
              ? ",l" + i + "=c.vertBounds." + (i ? "minV" : "minU")
              : ",l" + i + "=65535"
          head +=
            dec.tc === 2
              ? ",h" + i + "=c.vertBounds." + (i ? "maxV" : "maxU")
              : ",h" + i + "=0"
          body +=
            s +
            "=" +
            VertexDecoder_Load(
              dec.tc,
              false,
              dec.tcoff + i * vtx_wtsize[dec.tc]
            ) +
            ";DF[o+" +
            (off + i) +
            "]=" +
            s +
            ";"
          if (dec.tc === 2 || !morph) {
            body +=
              "if(" + s + "<l" + i + ")l" + i + "=" + s + ";" +
              "if(" + s + ">h" + i + ")h" + i + "=" + s + ";"
          }
        }
        body += "\n"
        if (dec.tc === 2) {
          tail +=
            "c.vertBounds.minU=l0;c.vertBounds.minV=l1;" +
            "c.vertBounds.maxU=h0;c.vertBounds.maxV=h1;\n"
        } else if (!morph) {
          tail +=
            "l0=(l0>0?l0:0)|0;l1=(l1>0?l1:0)|0;" +
            "h0=Math.ceil(h0<65535?h0:65535);h1=Math.ceil(h1<65535?h1:65535);\n" +
            "if(l0<c.vertBounds.minU)c.vertBounds.minU=l0;" +
            "if(l1<c.vertBounds.minV)c.vertBounds.minV=l1;" +
            "if(h0>c.vertBounds.maxU)c.vertBounds.maxU=h0;" +
            "if(h1>c.vertBounds.maxV)c.vertBounds.maxV=h1;\n"
        }
      } else {
        scale = ["", "0.0078125", "0.000030517578125", "1"][dec.tc]
        if (dec.prescale) {
          head +=
            ",s0=uv.uScale*" +
            scale +
            ",s1=uv.vScale*" +
            scale +
            ",o0=uv.uOff,o1=uv.vOff"
        }
        for (i = 0; i < 2; i++) {
          s = dec.throughmode
            ? VertexDecoder_Load(dec.tc, false, dec.tcoff + i * vtx_wtsize[dec.tc])
            : VertexDecoder_LoadMorph(dec, dec.tc, false, dec.tcoff, i)
          body += "DF[o+" + (off + i) + "]=" + s
          if (dec.prescale) {
            body += "*s" + i + "+o" + i
          } else if (dec.tc !== 3) {
            body += "*" + scale
          }
          body += ";"
        }
        body += "\n"
      }
    }

    if (dec.col) {
      body += VertexDecoder_CompileColor(dec)
      if (dec.morphcount !== 1) {
        tail += "if(!a)c.vertexFullAlpha=false;\n"
      } else if (dec.col === 5) {
        tail += "if(!(a&32768))c.vertexFullAlpha=false;\n"
      } else if (dec.col === 6) {
        tail += "if((a&61440)!==61440)c.vertexFullAlpha=false;\n"
      } else if (dec.col === 7) {
        tail += "if(a>>>24!==255)c.vertexFullAlpha=false;\n"
      }
    }

    scale = ["", "*0.0078125", "*0.000030517578125", ""]
    if (dec.nrm) {
      off = fmt.nrmoff >> 2
      nrm = dec.nrmoff
      if (fmt.nrmfmt === DEC_S8_3) {
        body +=
          "DI[o+" + off + "]=" +
          "U8[p+" + nrm + "]|U8[p+" + (nrm + 1) + "]<<8|U8[p+" + (nrm + 2) + "]<<16;\n"
      } else if (fmt.nrmfmt === DEC_S16_3) {
        body +=
          "DI[o+" + off + "]=" +
          "U16[(p+" + nrm + ")>>1]|U16[(p+" + (nrm + 2) + ")>>1]<<16;" +
          "DI[o+" + (off + 1) + "]=U16[(p+" + (nrm + 4) + ")>>1];\n"
      } else if (dec.skinInDecode) {
        head += ",x=0,y=0,z=0"
        body +=
          "x=" + VertexDecoder_LoadMorph(dec, dec.nrm, true, nrm, 0) + scale[dec.nrm] +
          ";y=" + VertexDecoder_LoadMorph(dec, dec.nrm, true, nrm, 1) + scale[dec.nrm] +
          ";z=" + VertexDecoder_LoadMorph(dec, dec.nrm, true, nrm, 2) + scale[dec.nrm] +
          ";\n"
        for (i = 0; i < 3; i++) {
          body +=
            "DF[o+" + (off + i) + "]=x*m" + i + "+y*m" + (3 + i) + "+z*m" + (6 + i) + ";"
        }
        body += "\n"
      } else {
        for (i = 0; i < 3; i++) {
          body +=
            "DF[o+" + (off + i) + "]=" +
            VertexDecoder_LoadMorph(dec, dec.nrm, true, nrm, i) + scale[dec.nrm] + ";"
        }
        body += "\n"
      }
    }

    off = fmt.posoff >> 2
    if (!dec.pos) {
      // Invalid positions are culled: these are.
      for (i = 0; i < 3; i++) {
        body += "DF[o+" + (off + i) + "]=Infinity;"
      }
    } else if (dec.throughmode) {
      if (dec.pos === 1) {
        // 8-bit positions are always 0, depth included.
        for (i = 0; i < 3; i++) {
          body += "DF[o+" + (off + i) + "]=0;"
        }
      } else if (dec.pos === 2) {
        body +=
          "DF[o+" + off + "]=" + VertexDecoder_Load(2, true, dec.posoff) +
          ";DF[o+" + (off + 1) + "]=" + VertexDecoder_Load(2, true, dec.posoff + 2) +
          ";DF[o+" + (off + 2) + "]=" + VertexDecoder_Load(2, false, dec.posoff + 4) + ";"
      } else {
        // The depth is an integer: truncated, and clamped to 16 bits.
        head += ",Z=0"
        body +=
          "DF[o+" + off + "]=" + VertexDecoder_Load(3, true, dec.posoff) +
          ";DF[o+" + (off + 1) + "]=" + VertexDecoder_Load(3, true, dec.posoff + 4) +
          ";Z=" + VertexDecoder_Load(3, true, dec.posoff + 8) +
          ";DF[o+" + (off + 2) + "]=Z>=65535?65535:Z>0?Z|0:0;"
      }
    } else if (dec.skinInDecode) {
      if (!dec.nrm) {
        head += ",x=0,y=0,z=0"
      }
      body +=
        "x=" + VertexDecoder_LoadMorph(dec, dec.pos, true, dec.posoff, 0) + scale[dec.pos] +
        ";y=" + VertexDecoder_LoadMorph(dec, dec.pos, true, dec.posoff, 1) + scale[dec.pos] +
        ";z=" + VertexDecoder_LoadMorph(dec, dec.pos, true, dec.posoff, 2) + scale[dec.pos] +
        ";\n"
      for (i = 0; i < 3; i++) {
        body +=
          "DF[o+" + (off + i) + "]=x*m" + i + "+y*m" + (3 + i) + "+z*m" + (6 + i) +
          "+m" + (9 + i) + ";"
      }
    } else if (dec.pos === 3 && !morph) {
      // NaN and infinity have to come out finite: the viewport scale can zero
      // them later, as the PSP does.
      head += ",x=0"
      for (i = 0; i < 3; i++) {
        body +=
          "x=" + VertexDecoder_Load(3, true, dec.posoff + i * 4) +
          ";DF[o+" + (off + i) + "]=x-x===0?x:0;"
      }
    } else {
      for (i = 0; i < 3; i++) {
        body +=
          "DF[o+" + (off + i) + "]=" +
          VertexDecoder_LoadMorph(dec, dec.pos, true, dec.posoff, i) + scale[dec.pos] + ";"
      }
    }

    s =
      '"use strict";\n' +
      head +
      ";\nfor(;p<e;p+=" + dec.size + ",o+=" + (fmt.stride >> 2) + "){\n" +
      body +
      "\n}\n" +
      tail
    if (typeof Math["fround"] !== "function") {
      s = s.replace('"use strict";\n', '"use strict";var f1=new Float32Array(1);function R(x){f1[0]=x;return f1[0]}\n')
    }
    return s
  }

  var vtx_canCompile = true

  function VertexDecoder_Compile(dec) {
    var source
    if (!vtx_canCompile) {
      return null
    }
    source = VertexDecoder_Source(dec)
    try {
      return new Function("S8,U8,S16,U16,S32,F32,p,DF,DI,o,n,uv,c,B", source)
    } catch (e) {
      WARN_LOG("G3D", "Vertex decoder not compiled (%08x): %s", dec.fmt_, String(e))
      vtx_canCompile = false
    }
    return null
  }

  // The interpreter -----------------------------------------------------------

  // A component of the vertex at the byte p of the views of src.
  function VertexDecoder_Read(src, type, isSigned, p) {
    if (type === 1) {
      return (isSigned ? src.S8[p] : src.U8[p]) / 128
    }
    if (type === 2) {
      return (isSigned ? src.S16[p >> 1] : src.U16[p >> 1]) / 32768
    }
    return src.F32[p >> 2]
  }

  function VertexDecoder_ReadMorph(dec, src, type, isSigned, p) {
    var sum = 0
    var n
    if (dec.morphcount === 1) {
      return VertexDecoder_Read(src, type, isSigned, p)
    }
    for (n = 0; n < dec.morphcount; n++) {
      sum +=
        VertexDecoder_Read(src, type, isSigned, p + n * dec.onesize_) *
        gstate_c.morphWeights[n]
    }
    return sum
  }

  function VertexDecoder_ClampU8(f) {
    return f < 0 ? 0 : f > 255 ? 255 : f | 0
  }

  // Step_WeightsU8Skin, U16 and Float.
  function VertexDecoder_ComputeSkinMatrix(dec, src, p) {
    var m = vtx_skinMatrix
    var size = vtx_wtsize[dec.weighttype]
    var i
    var j
    var sum
    for (i = 0; i < 12; i++) {
      sum = 0
      for (j = 0; j < dec.nweights; j++) {
        sum +=
          VertexDecoder_Read(src, dec.weighttype, false, p + dec.weightoff + j * size) *
          gstate_boneMatrix[j * 12 + i]
      }
      m[i] = sum
    }
  }

  function VertexDecoder_StepTc(dec, src, p, dst, out, uvScale) {
    var size = vtx_wtsize[dec.tc]
    var bounds = gstate_c.vertBounds
    var type = dec.tc
    var u
    var v
    p += dec.tcoff
    if (dec.throughmode) {
      u = VertexDecoder_Read(src, type, false, p)
      v = VertexDecoder_Read(src, type, false, p + size)
      if (type === 2) {
        u *= 32768
        v *= 32768
        bounds.minU = Math.min(bounds.minU, u)
        bounds.maxU = Math.max(bounds.maxU, u)
        bounds.minV = Math.min(bounds.minV, v)
        bounds.maxV = Math.max(bounds.maxV, v)
      } else if (type === 3 && dec.morphcount === 1) {
        // UpdateFloatThroughBounds
        bounds.minU = u < bounds.minU ? (u > 0 ? u | 0 : 0) : bounds.minU
        bounds.minV = v < bounds.minV ? (v > 0 ? v | 0 : 0) : bounds.minV
        bounds.maxU = u > bounds.maxU ? Math.ceil(Math.min(u, 65535)) : bounds.maxU
        bounds.maxV = v > bounds.maxV ? Math.ceil(Math.min(v, 65535)) : bounds.maxV
      }
    } else {
      u = VertexDecoder_ReadMorph(dec, src, type, false, p)
      v = VertexDecoder_ReadMorph(dec, src, type, false, p + size)
      if (dec.prescale) {
        u = u * uvScale.uScale + uvScale.uOff
        v = v * uvScale.vScale + uvScale.vOff
      }
    }
    dst.F32[out] = u
    dst.F32[out + 1] = v
  }

  function VertexDecoder_StepColor(dec, src, p, dst, out) {
    var sum = [0, 0, 0, 0]
    var scale = [1, 1, 1, 1]
    var bits
    var c
    var i
    var n
    var w
    var shift
    p += dec.coloff
    if (dec.col < 4) {
      dst.S32[out] = 0
      return
    }
    bits = [
      [5, 6, 5, 0],
      [5, 5, 5, 1],
      [4, 4, 4, 4],
      [8, 8, 8, 8],
    ][dec.col - 4]
    for (n = 0; n < dec.morphcount; n++) {
      w = dec.morphcount === 1 ? 1 : gstate_c.morphWeights[n]
      c = dec.col === 7 ? src.S32[p >> 2] : src.U16[p >> 1]
      shift = 0
      for (i = 0; i < 4; i++) {
        if (dec.morphcount === 1) {
          // The upper bits repeated in the lower ones.
          scale[i] = (c >>> shift) & ((1 << bits[i]) - 1)
          if (bits[i] === 1) {
            sum[i] = scale[i] * 255
          } else if (bits[i] === 0) {
            sum[i] = 255
          } else {
            sum[i] =
              ((scale[i] << (8 - bits[i])) | (scale[i] >> (2 * bits[i] - 8))) & 255
          }
        } else if (bits[i]) {
          scale[i] = 255 / ((1 << bits[i]) - 1)
          sum[i] = fround(
            sum[i] +
              fround(((c >>> shift) & ((1 << bits[i]) - 1)) * w * scale[i])
          )
        } else {
          sum[i] = 255
        }
        shift += bits[i]
      }
      p += dec.onesize_
    }
    if (!(sum[3] >= 255)) {
      gstate_c.vertexFullAlpha = false
    }
    dst.S32[out] =
      VertexDecoder_ClampU8(sum[0]) |
      (VertexDecoder_ClampU8(sum[1]) << 8) |
      (VertexDecoder_ClampU8(sum[2]) << 16) |
      (VertexDecoder_ClampU8(sum[3]) << 24)
  }

  function VertexDecoder_StepNormal(dec, src, p, dst, out) {
    var m = vtx_skinMatrix
    var size = vtx_wtsize[dec.nrm]
    var x
    var y
    var z
    p += dec.nrmoff
    if (dec.decFmt.nrmfmt === DEC_S8_3) {
      dst.S32[out] = src.U8[p] | (src.U8[p + 1] << 8) | (src.U8[p + 2] << 16)
      return
    }
    if (dec.decFmt.nrmfmt === DEC_S16_3) {
      dst.S32[out] = src.U16[p >> 1] | (src.U16[(p + 2) >> 1] << 16)
      dst.S32[out + 1] = src.U16[(p + 4) >> 1]
      return
    }
    x = VertexDecoder_ReadMorph(dec, src, dec.nrm, true, p)
    y = VertexDecoder_ReadMorph(dec, src, dec.nrm, true, p + size)
    z = VertexDecoder_ReadMorph(dec, src, dec.nrm, true, p + size * 2)
    if (dec.skinInDecode) {
      // Norm3ByMatrix43
      dst.F32[out] = x * m[0] + y * m[3] + z * m[6]
      dst.F32[out + 1] = x * m[1] + y * m[4] + z * m[7]
      dst.F32[out + 2] = x * m[2] + y * m[5] + z * m[8]
    } else {
      dst.F32[out] = x
      dst.F32[out + 1] = y
      dst.F32[out + 2] = z
    }
  }

  function VertexDecoder_StepPos(dec, src, p, dst, out) {
    var m = vtx_skinMatrix
    var size = vtx_wtsize[dec.pos]
    var x
    var y
    var z
    p += dec.posoff
    if (!dec.pos) {
      x = y = z = Infinity
    } else if (dec.throughmode) {
      if (dec.pos === 1) {
        x = y = z = 0
      } else if (dec.pos === 2) {
        x = src.S16[p >> 1]
        y = src.S16[(p + 2) >> 1]
        z = src.U16[(p + 4) >> 1]
      } else {
        x = src.F32[p >> 2]
        y = src.F32[(p + 4) >> 2]
        z = src.F32[(p + 8) >> 2]
        z = z >= 65535 ? 65535 : z > 0 ? z | 0 : 0
      }
    } else {
      x = VertexDecoder_ReadMorph(dec, src, dec.pos, true, p)
      y = VertexDecoder_ReadMorph(dec, src, dec.pos, true, p + size)
      z = VertexDecoder_ReadMorph(dec, src, dec.pos, true, p + size * 2)
      if (dec.skinInDecode) {
        // Vec3ByMatrix43
        dst.F32[out] = x * m[0] + y * m[3] + z * m[6] + m[9]
        dst.F32[out + 1] = x * m[1] + y * m[4] + z * m[7] + m[10]
        dst.F32[out + 2] = x * m[2] + y * m[5] + z * m[8] + m[11]
        return
      }
      if (dec.pos === 3 && dec.morphcount === 1) {
        x = x - x === 0 ? x : 0
        y = y - y === 0 ? y : 0
        z = z - z === 0 ? z : 0
      }
    }
    dst.F32[out] = x
    dst.F32[out + 1] = y
    dst.F32[out + 2] = z
  }

  function VertexDecoder_DecodeSteps(dec, dst, out, p, uvScale, count, src) {
    var fmt = dec.decFmt
    var stride = fmt.stride >> 2
    for (; count > 0; count--) {
      if (dec.weighttype) {
        VertexDecoder_ComputeSkinMatrix(dec, src, p)
      }
      if (dec.tc) {
        VertexDecoder_StepTc(dec, src, p, dst, out + (fmt.uvoff >> 2), uvScale)
      }
      if (dec.col) {
        VertexDecoder_StepColor(dec, src, p, dst, out + (fmt.c0off >> 2))
      }
      if (dec.nrm) {
        VertexDecoder_StepNormal(dec, src, p, dst, out + (fmt.nrmoff >> 2))
      }
      VertexDecoder_StepPos(dec, src, p, dst, out + (fmt.posoff >> 2))
      p += dec.size
      out += stride
    }
  }
