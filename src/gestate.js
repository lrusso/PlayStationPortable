  // GPU/ge_constants.h, GPU/GPUDefinitions.h, GPU/GPU.h, GPU/GPUState.h and
  // GPUState.cpp, GPU/Common/ShaderCommon.h, GPU/Math3D.h: the state of the GE.
  //
  //   gstate[cmd]        the last word of each command (its top byte is cmd)
  //   gstate_worldMatrix, viewMatrix, projMatrix, tgenMatrix, boneMatrix
  //                      Float32Array; with an I at the end, the same as Int32
  //   gstate_getX()      the accessors of GEState
  //   gstate_c           the fields of GPUStateCache. Its methods are gstate_*
  //                      functions too: gstate_Dirty(bits), gstate_Clean(bits),
  //                      gstate_IsDirty(bits), gstate_Use(flags) (any of them),
  //                      gstate_SetTextureSolidAlpha(x)...
  //   gpuStats           { perFrame, totals }
  //
  // The values of an enum class have its name in front: ClipInfoFlags_Valid.
  //
  // The constants were made from the headers by a script.

  // GECommand
  var GE_CMD_NOP = 0x0
  var GE_CMD_VADDR = 0x1
  var GE_CMD_IADDR = 0x2
  var GE_CMD_PRIM = 0x4
  var GE_CMD_BEZIER = 0x5
  var GE_CMD_SPLINE = 0x6
  var GE_CMD_BOUNDINGBOX = 0x7
  var GE_CMD_JUMP = 0x8
  var GE_CMD_BJUMP = 0x9
  var GE_CMD_CALL = 0xa
  var GE_CMD_RET = 0xb
  var GE_CMD_END = 0xc
  var GE_CMD_SIGNAL = 0xe
  var GE_CMD_FINISH = 0xf
  var GE_CMD_BASE = 0x10
  var GE_CMD_VERTEXTYPE = 0x12
  var GE_CMD_OFFSETADDR = 0x13
  var GE_CMD_ORIGIN = 0x14
  var GE_CMD_REGION1 = 0x15
  var GE_CMD_REGION2 = 0x16
  var GE_CMD_LIGHTINGENABLE = 0x17
  var GE_CMD_LIGHTENABLE0 = 0x18
  var GE_CMD_LIGHTENABLE1 = 0x19
  var GE_CMD_LIGHTENABLE2 = 0x1a
  var GE_CMD_LIGHTENABLE3 = 0x1b
  var GE_CMD_DEPTHCLIPENABLE = 0x1c
  var GE_CMD_CULLFACEENABLE = 0x1d
  var GE_CMD_TEXTUREMAPENABLE = 0x1e
  var GE_CMD_FOGENABLE = 0x1f
  var GE_CMD_DITHERENABLE = 0x20
  var GE_CMD_ALPHABLENDENABLE = 0x21
  var GE_CMD_ALPHATESTENABLE = 0x22
  var GE_CMD_ZTESTENABLE = 0x23
  var GE_CMD_STENCILTESTENABLE = 0x24
  var GE_CMD_ANTIALIASENABLE = 0x25
  var GE_CMD_PATCHCULLENABLE = 0x26
  var GE_CMD_COLORTESTENABLE = 0x27
  var GE_CMD_LOGICOPENABLE = 0x28
  var GE_CMD_BONEMATRIXNUMBER = 0x2a
  var GE_CMD_BONEMATRIXDATA = 0x2b
  var GE_CMD_MORPHWEIGHT0 = 0x2c
  var GE_CMD_MORPHWEIGHT1 = 0x2d
  var GE_CMD_MORPHWEIGHT2 = 0x2e
  var GE_CMD_MORPHWEIGHT3 = 0x2f
  var GE_CMD_MORPHWEIGHT4 = 0x30
  var GE_CMD_MORPHWEIGHT5 = 0x31
  var GE_CMD_MORPHWEIGHT6 = 0x32
  var GE_CMD_MORPHWEIGHT7 = 0x33
  var GE_CMD_PATCHDIVISION = 0x36
  var GE_CMD_PATCHPRIMITIVE = 0x37
  var GE_CMD_PATCHFACING = 0x38
  var GE_CMD_WORLDMATRIXNUMBER = 0x3a
  var GE_CMD_WORLDMATRIXDATA = 0x3b
  var GE_CMD_VIEWMATRIXNUMBER = 0x3c
  var GE_CMD_VIEWMATRIXDATA = 0x3d
  var GE_CMD_PROJMATRIXNUMBER = 0x3e
  var GE_CMD_PROJMATRIXDATA = 0x3f
  var GE_CMD_TGENMATRIXNUMBER = 0x40
  var GE_CMD_TGENMATRIXDATA = 0x41
  var GE_CMD_VIEWPORTXSCALE = 0x42
  var GE_CMD_VIEWPORTYSCALE = 0x43
  var GE_CMD_VIEWPORTZSCALE = 0x44
  var GE_CMD_VIEWPORTXCENTER = 0x45
  var GE_CMD_VIEWPORTYCENTER = 0x46
  var GE_CMD_VIEWPORTZCENTER = 0x47
  var GE_CMD_TEXSCALEU = 0x48
  var GE_CMD_TEXSCALEV = 0x49
  var GE_CMD_TEXOFFSETU = 0x4a
  var GE_CMD_TEXOFFSETV = 0x4b
  var GE_CMD_OFFSETX = 0x4c
  var GE_CMD_OFFSETY = 0x4d
  var GE_CMD_SHADEMODE = 0x50
  var GE_CMD_REVERSENORMAL = 0x51
  var GE_CMD_MATERIALUPDATE = 0x53
  var GE_CMD_MATERIALEMISSIVE = 0x54
  var GE_CMD_MATERIALAMBIENT = 0x55
  var GE_CMD_MATERIALDIFFUSE = 0x56
  var GE_CMD_MATERIALSPECULAR = 0x57
  var GE_CMD_MATERIALALPHA = 0x58
  var GE_CMD_MATERIALSPECULARCOEF = 0x5b
  var GE_CMD_AMBIENTCOLOR = 0x5c
  var GE_CMD_AMBIENTALPHA = 0x5d
  var GE_CMD_LIGHTMODE = 0x5e
  var GE_CMD_LIGHTTYPE0 = 0x5f
  var GE_CMD_LIGHTTYPE1 = 0x60
  var GE_CMD_LIGHTTYPE2 = 0x61
  var GE_CMD_LIGHTTYPE3 = 0x62
  var GE_CMD_LX0 = 0x63
  var GE_CMD_LY0 = 0x64
  var GE_CMD_LZ0 = 0x65
  var GE_CMD_LX1 = 0x66
  var GE_CMD_LY1 = 0x67
  var GE_CMD_LZ1 = 0x68
  var GE_CMD_LX2 = 0x69
  var GE_CMD_LY2 = 0x6a
  var GE_CMD_LZ2 = 0x6b
  var GE_CMD_LX3 = 0x6c
  var GE_CMD_LY3 = 0x6d
  var GE_CMD_LZ3 = 0x6e
  var GE_CMD_LDX0 = 0x6f
  var GE_CMD_LDY0 = 0x70
  var GE_CMD_LDZ0 = 0x71
  var GE_CMD_LDX1 = 0x72
  var GE_CMD_LDY1 = 0x73
  var GE_CMD_LDZ1 = 0x74
  var GE_CMD_LDX2 = 0x75
  var GE_CMD_LDY2 = 0x76
  var GE_CMD_LDZ2 = 0x77
  var GE_CMD_LDX3 = 0x78
  var GE_CMD_LDY3 = 0x79
  var GE_CMD_LDZ3 = 0x7a
  var GE_CMD_LKA0 = 0x7b
  var GE_CMD_LKB0 = 0x7c
  var GE_CMD_LKC0 = 0x7d
  var GE_CMD_LKA1 = 0x7e
  var GE_CMD_LKB1 = 0x7f
  var GE_CMD_LKC1 = 0x80
  var GE_CMD_LKA2 = 0x81
  var GE_CMD_LKB2 = 0x82
  var GE_CMD_LKC2 = 0x83
  var GE_CMD_LKA3 = 0x84
  var GE_CMD_LKB3 = 0x85
  var GE_CMD_LKC3 = 0x86
  var GE_CMD_LKS0 = 0x87
  var GE_CMD_LKS1 = 0x88
  var GE_CMD_LKS2 = 0x89
  var GE_CMD_LKS3 = 0x8a
  var GE_CMD_LKO0 = 0x8b
  var GE_CMD_LKO1 = 0x8c
  var GE_CMD_LKO2 = 0x8d
  var GE_CMD_LKO3 = 0x8e
  var GE_CMD_LAC0 = 0x8f
  var GE_CMD_LDC0 = 0x90
  var GE_CMD_LSC0 = 0x91
  var GE_CMD_LAC1 = 0x92
  var GE_CMD_LDC1 = 0x93
  var GE_CMD_LSC1 = 0x94
  var GE_CMD_LAC2 = 0x95
  var GE_CMD_LDC2 = 0x96
  var GE_CMD_LSC2 = 0x97
  var GE_CMD_LAC3 = 0x98
  var GE_CMD_LDC3 = 0x99
  var GE_CMD_LSC3 = 0x9a
  var GE_CMD_CULL = 0x9b
  var GE_CMD_FRAMEBUFPTR = 0x9c
  var GE_CMD_FRAMEBUFWIDTH = 0x9d
  var GE_CMD_ZBUFPTR = 0x9e
  var GE_CMD_ZBUFWIDTH = 0x9f
  var GE_CMD_TEXADDR0 = 0xa0
  var GE_CMD_TEXADDR1 = 0xa1
  var GE_CMD_TEXADDR2 = 0xa2
  var GE_CMD_TEXADDR3 = 0xa3
  var GE_CMD_TEXADDR4 = 0xa4
  var GE_CMD_TEXADDR5 = 0xa5
  var GE_CMD_TEXADDR6 = 0xa6
  var GE_CMD_TEXADDR7 = 0xa7
  var GE_CMD_TEXBUFWIDTH0 = 0xa8
  var GE_CMD_TEXBUFWIDTH1 = 0xa9
  var GE_CMD_TEXBUFWIDTH2 = 0xaa
  var GE_CMD_TEXBUFWIDTH3 = 0xab
  var GE_CMD_TEXBUFWIDTH4 = 0xac
  var GE_CMD_TEXBUFWIDTH5 = 0xad
  var GE_CMD_TEXBUFWIDTH6 = 0xae
  var GE_CMD_TEXBUFWIDTH7 = 0xaf
  var GE_CMD_CLUTADDR = 0xb0
  var GE_CMD_CLUTADDRUPPER = 0xb1
  var GE_CMD_TRANSFERSRC = 0xb2
  var GE_CMD_TRANSFERSRCW = 0xb3
  var GE_CMD_TRANSFERDST = 0xb4
  var GE_CMD_TRANSFERDSTW = 0xb5
  var GE_CMD_TEXSIZE0 = 0xb8
  var GE_CMD_TEXSIZE1 = 0xb9
  var GE_CMD_TEXSIZE2 = 0xba
  var GE_CMD_TEXSIZE3 = 0xbb
  var GE_CMD_TEXSIZE4 = 0xbc
  var GE_CMD_TEXSIZE5 = 0xbd
  var GE_CMD_TEXSIZE6 = 0xbe
  var GE_CMD_TEXSIZE7 = 0xbf
  var GE_CMD_TEXMAPMODE = 0xc0
  var GE_CMD_TEXSHADELS = 0xc1
  var GE_CMD_TEXMODE = 0xc2
  var GE_CMD_TEXFORMAT = 0xc3
  var GE_CMD_LOADCLUT = 0xc4
  var GE_CMD_CLUTFORMAT = 0xc5
  var GE_CMD_TEXFILTER = 0xc6
  var GE_CMD_TEXWRAP = 0xc7
  var GE_CMD_TEXLEVEL = 0xc8
  var GE_CMD_TEXFUNC = 0xc9
  var GE_CMD_TEXENVCOLOR = 0xca
  var GE_CMD_TEXFLUSH = 0xcb
  var GE_CMD_TEXSYNC = 0xcc
  var GE_CMD_FOG1 = 0xcd
  var GE_CMD_FOG2 = 0xce
  var GE_CMD_FOGCOLOR = 0xcf
  var GE_CMD_TEXLODSLOPE = 0xd0
  var GE_CMD_FRAMEBUFPIXFORMAT = 0xd2
  var GE_CMD_CLEARMODE = 0xd3
  var GE_CMD_SCISSOR1 = 0xd4
  var GE_CMD_SCISSOR2 = 0xd5
  var GE_CMD_MINZ = 0xd6
  var GE_CMD_MAXZ = 0xd7
  var GE_CMD_COLORTEST = 0xd8
  var GE_CMD_COLORREF = 0xd9
  var GE_CMD_COLORTESTMASK = 0xda
  var GE_CMD_ALPHATEST = 0xdb
  var GE_CMD_STENCILTEST = 0xdc
  var GE_CMD_STENCILOP = 0xdd
  var GE_CMD_ZTEST = 0xde
  var GE_CMD_BLENDMODE = 0xdf
  var GE_CMD_BLENDFIXEDA = 0xe0
  var GE_CMD_BLENDFIXEDB = 0xe1
  var GE_CMD_DITH0 = 0xe2
  var GE_CMD_DITH1 = 0xe3
  var GE_CMD_DITH2 = 0xe4
  var GE_CMD_DITH3 = 0xe5
  var GE_CMD_LOGICOP = 0xe6
  var GE_CMD_ZWRITEDISABLE = 0xe7
  var GE_CMD_MASKRGB = 0xe8
  var GE_CMD_MASKALPHA = 0xe9
  var GE_CMD_TRANSFERSTART = 0xea
  var GE_CMD_TRANSFERSRCPOS = 0xeb
  var GE_CMD_TRANSFERDSTPOS = 0xec
  var GE_CMD_TRANSFERSIZE = 0xee
  var GE_CMD_VSCX = 0xf0
  var GE_CMD_VSCY = 0xf1
  var GE_CMD_VSCZ = 0xf2
  var GE_CMD_VTCS = 0xf3
  var GE_CMD_VTCT = 0xf4
  var GE_CMD_VTCQ = 0xf5
  var GE_CMD_VCV = 0xf6
  var GE_CMD_VAP = 0xf7
  var GE_CMD_VFC = 0xf8
  var GE_CMD_VSCV = 0xf9
  var GE_CMD_UNKNOWN_03 = 0x3
  var GE_CMD_UNKNOWN_0D = 0xd
  var GE_CMD_UNKNOWN_11 = 0x11
  var GE_CMD_UNKNOWN_29 = 0x29
  var GE_CMD_UNKNOWN_34 = 0x34
  var GE_CMD_UNKNOWN_35 = 0x35
  var GE_CMD_UNKNOWN_39 = 0x39
  var GE_CMD_UNKNOWN_4E = 0x4e
  var GE_CMD_UNKNOWN_4F = 0x4f
  var GE_CMD_UNKNOWN_52 = 0x52
  var GE_CMD_UNKNOWN_59 = 0x59
  var GE_CMD_UNKNOWN_5A = 0x5a
  var GE_CMD_UNKNOWN_B6 = 0xb6
  var GE_CMD_UNKNOWN_B7 = 0xb7
  var GE_CMD_UNKNOWN_D1 = 0xd1
  var GE_CMD_UNKNOWN_ED = 0xed
  var GE_CMD_UNKNOWN_EF = 0xef
  var GE_CMD_UNKNOWN_FA = 0xfa
  var GE_CMD_UNKNOWN_FB = 0xfb
  var GE_CMD_UNKNOWN_FC = 0xfc
  var GE_CMD_UNKNOWN_FD = 0xfd
  var GE_CMD_UNKNOWN_FE = 0xfe
  var GE_CMD_NOP_FF = 0xff

  // GEVertexType
  var GE_VTYPE_TRANSFORM = 0x0
  var GE_VTYPE_THROUGH = 0x800000
  var GE_VTYPE_THROUGH_MASK = 0x800000
  var GE_VTYPE_TC_NONE = 0x0
  var GE_VTYPE_TC_8BIT = 0x1
  var GE_VTYPE_TC_16BIT = 0x2
  var GE_VTYPE_TC_FLOAT = 0x3
  var GE_VTYPE_TC_MASK = 0x3
  var GE_VTYPE_TC_SHIFT = 0x0
  var GE_VTYPE_COL_NONE = 0x0
  var GE_VTYPE_COL_565 = 0x10
  var GE_VTYPE_COL_5551 = 0x14
  var GE_VTYPE_COL_4444 = 0x18
  var GE_VTYPE_COL_8888 = 0x1c
  var GE_VTYPE_COL_MASK = 0x1c
  var GE_VTYPE_COL_SHIFT = 0x2
  var GE_VTYPE_NRM_NONE = 0x0
  var GE_VTYPE_NRM_8BIT = 0x20
  var GE_VTYPE_NRM_16BIT = 0x40
  var GE_VTYPE_NRM_FLOAT = 0x60
  var GE_VTYPE_NRM_MASK = 0x60
  var GE_VTYPE_NRM_SHIFT = 0x5
  var GE_VTYPE_POS_8BIT = 0x80
  var GE_VTYPE_POS_16BIT = 0x100
  var GE_VTYPE_POS_FLOAT = 0x180
  var GE_VTYPE_POS_MASK = 0x180
  var GE_VTYPE_POS_SHIFT = 0x7
  var GE_VTYPE_WEIGHT_NONE = 0x0
  var GE_VTYPE_WEIGHT_8BIT = 0x200
  var GE_VTYPE_WEIGHT_16BIT = 0x400
  var GE_VTYPE_WEIGHT_FLOAT = 0x600
  var GE_VTYPE_WEIGHT_MASK = 0x600
  var GE_VTYPE_WEIGHT_SHIFT = 0x9
  var GE_VTYPE_WEIGHTCOUNT_MASK = 0x1c000
  var GE_VTYPE_WEIGHTCOUNT_SHIFT = 0xe
  var GE_VTYPE_MORPHCOUNT_MASK = 0x1c0000
  var GE_VTYPE_MORPHCOUNT_SHIFT = 0x12
  var GE_VTYPE_IDX_NONE = 0x0
  var GE_VTYPE_IDX_8BIT = 0x800
  var GE_VTYPE_IDX_16BIT = 0x1000
  var GE_VTYPE_IDX_32BIT = 0x1800
  var GE_VTYPE_IDX_MASK = 0x1800
  var GE_VTYPE_IDX_SHIFT = 11

  // GEMatrixType
  var GE_MTX_BONE0 = 0
  var GE_MTX_BONE1 = 1
  var GE_MTX_BONE2 = 2
  var GE_MTX_BONE3 = 3
  var GE_MTX_BONE4 = 4
  var GE_MTX_BONE5 = 5
  var GE_MTX_BONE6 = 6
  var GE_MTX_BONE7 = 7
  var GE_MTX_WORLD = 8
  var GE_MTX_VIEW = 9
  var GE_MTX_PROJECTION = 10
  var GE_MTX_TEXGEN = 11

  // GEComparison
  var GE_COMP_NEVER = 0
  var GE_COMP_ALWAYS = 1
  var GE_COMP_EQUAL = 2
  var GE_COMP_NOTEQUAL = 3
  var GE_COMP_LESS = 4
  var GE_COMP_LEQUAL = 5
  var GE_COMP_GREATER = 6
  var GE_COMP_GEQUAL = 7

  // GEShadeMode
  var GE_SHADE_FLAT = 0
  var GE_SHADE_GOURAUD = 1

  // GELightType
  var GE_LIGHTTYPE_DIRECTIONAL = 0
  var GE_LIGHTTYPE_POINT = 1
  var GE_LIGHTTYPE_SPOT = 2
  var GE_LIGHTTYPE_UNKNOWN = 3

  // GELightColorSetting
  var GE_LIGHTCOLOR_AMBIENT = 0
  var GE_LIGHTCOLOR_DIFFUSE = 1
  var GE_LIGHTCOLOR_SPECULAR = 2

  // GELightComputation
  var GE_LIGHTCOMP_ONLYDIFFUSE = 0
  var GE_LIGHTCOMP_BOTH = 1
  var GE_LIGHTCOMP_ONLYPOWDIFFUSE = 2

  // GETextureFormat
  var GE_TFMT_5650 = 0
  var GE_TFMT_5551 = 1
  var GE_TFMT_4444 = 2
  var GE_TFMT_8888 = 3
  var GE_TFMT_CLUT4 = 4
  var GE_TFMT_CLUT8 = 5
  var GE_TFMT_CLUT16 = 6
  var GE_TFMT_CLUT32 = 7
  var GE_TFMT_DXT1 = 8
  var GE_TFMT_DXT3 = 9
  var GE_TFMT_DXT5 = 10

  // GEBufferFormat
  var GE_FORMAT_565 = 0
  var GE_FORMAT_5551 = 1
  var GE_FORMAT_4444 = 2
  var GE_FORMAT_8888 = 3
  var GE_FORMAT_DEPTH16 = 4
  var GE_FORMAT_CLUT8 = 5
  var GE_FORMAT_INVALID = 255

  // GEPaletteFormat
  var GE_CMODE_16BIT_BGR5650 = 0
  var GE_CMODE_16BIT_ABGR5551 = 1
  var GE_CMODE_16BIT_ABGR4444 = 2
  var GE_CMODE_32BIT_ABGR8888 = 3

  // GETexLevelMode
  var GE_TEXLEVEL_MODE_AUTO = 0
  var GE_TEXLEVEL_MODE_CONST = 1
  var GE_TEXLEVEL_MODE_SLOPE = 2
  var GE_TEXLEVEL_MODE_UNKNOWN = 3

  // GEMaterialColorSetting
  var GE_MATERIALCOLOR_EMISSIVE = 0
  var GE_MATERIALCOLOR_AMBIENT = 1
  var GE_MATERIALCOLOR_DIFFUSE = 2
  var GE_MATERIALCOLOR_SPECULAR = 3

  // GEBlendMode
  var GE_BLENDMODE_MUL_AND_ADD = 0
  var GE_BLENDMODE_MUL_AND_SUBTRACT = 1
  var GE_BLENDMODE_MUL_AND_SUBTRACT_REVERSE = 2
  var GE_BLENDMODE_MIN = 3
  var GE_BLENDMODE_MAX = 4
  var GE_BLENDMODE_ABSDIFF = 5

  // GEBlendSrcFactor
  var GE_SRCBLEND_DSTCOLOR = 0
  var GE_SRCBLEND_INVDSTCOLOR = 1
  var GE_SRCBLEND_SRCALPHA = 2
  var GE_SRCBLEND_INVSRCALPHA = 3
  var GE_SRCBLEND_DSTALPHA = 4
  var GE_SRCBLEND_INVDSTALPHA = 5
  var GE_SRCBLEND_DOUBLESRCALPHA = 6
  var GE_SRCBLEND_DOUBLEINVSRCALPHA = 7
  var GE_SRCBLEND_DOUBLEDSTALPHA = 8
  var GE_SRCBLEND_DOUBLEINVDSTALPHA = 9
  var GE_SRCBLEND_FIXA = 10

  // GEBlendDstFactor
  var GE_DSTBLEND_SRCCOLOR = 0
  var GE_DSTBLEND_INVSRCCOLOR = 1
  var GE_DSTBLEND_SRCALPHA = 2
  var GE_DSTBLEND_INVSRCALPHA = 3
  var GE_DSTBLEND_DSTALPHA = 4
  var GE_DSTBLEND_INVDSTALPHA = 5
  var GE_DSTBLEND_DOUBLESRCALPHA = 6
  var GE_DSTBLEND_DOUBLEINVSRCALPHA = 7
  var GE_DSTBLEND_DOUBLEDSTALPHA = 8
  var GE_DSTBLEND_DOUBLEINVDSTALPHA = 9
  var GE_DSTBLEND_FIXB = 10

  // GETexFunc
  var GE_TEXFUNC_MODULATE = 0
  var GE_TEXFUNC_DECAL = 1
  var GE_TEXFUNC_BLEND = 2
  var GE_TEXFUNC_REPLACE = 3
  var GE_TEXFUNC_ADD = 4
  var GE_TEXFUNC_UNKNOWN1 = 5
  var GE_TEXFUNC_UNKNOWN2 = 6
  var GE_TEXFUNC_UNKNOWN3 = 7

  // GEStencilOp
  var GE_STENCILOP_KEEP = 0
  var GE_STENCILOP_ZERO = 1
  var GE_STENCILOP_REPLACE = 2
  var GE_STENCILOP_INVERT = 3
  var GE_STENCILOP_INCR = 4
  var GE_STENCILOP_DECR = 5

  // GETextureFiltering
  var GE_TFILT_NEAREST = 0
  var GE_TFILT_LINEAR = 1
  var GE_TFILT_NEAREST_MIPMAP_NEAREST = 4
  var GE_TFILT_LINEAR_MIPMAP_NEAREST = 5
  var GE_TFILT_NEAREST_MIPMAP_LINEAR = 6
  var GE_TFILT_LINEAR_MIPMAP_LINEAR = 7

  // GETexMapMode
  var GE_TEXMAP_TEXTURE_COORDS = 0
  var GE_TEXMAP_TEXTURE_MATRIX = 1
  var GE_TEXMAP_ENVIRONMENT_MAP = 2
  var GE_TEXMAP_UNKNOWN = 3

  // GETexProjMapMode
  var GE_PROJMAP_POSITION = 0
  var GE_PROJMAP_UV = 1
  var GE_PROJMAP_NORMALIZED_NORMAL = 2
  var GE_PROJMAP_NORMAL = 3

  // GEPrimitiveType
  var GE_PRIM_POINTS = 0
  var GE_PRIM_LINES = 1
  var GE_PRIM_LINE_STRIP = 2
  var GE_PRIM_TRIANGLES = 3
  var GE_PRIM_TRIANGLE_STRIP = 4
  var GE_PRIM_TRIANGLE_FAN = 5
  var GE_PRIM_RECTANGLES = 6
  var GE_PRIM_KEEP_PREVIOUS = 7
  var GE_PRIM_INVALID = -1

  // GELogicOp
  var GE_LOGIC_CLEAR = 0
  var GE_LOGIC_AND = 1
  var GE_LOGIC_AND_REVERSE = 2
  var GE_LOGIC_COPY = 3
  var GE_LOGIC_AND_INVERTED = 4
  var GE_LOGIC_NOOP = 5
  var GE_LOGIC_XOR = 6
  var GE_LOGIC_OR = 7
  var GE_LOGIC_NOR = 8
  var GE_LOGIC_EQUIV = 9
  var GE_LOGIC_INVERTED = 10
  var GE_LOGIC_OR_REVERSE = 11
  var GE_LOGIC_COPY_INVERTED = 12
  var GE_LOGIC_OR_INVERTED = 13
  var GE_LOGIC_NAND = 14
  var GE_LOGIC_SET = 15

  // GEPatchPrimType
  var GE_PATCHPRIM_TRIANGLES = 0
  var GE_PATCHPRIM_LINES = 1
  var GE_PATCHPRIM_POINTS = 2
  var GE_PATCHPRIM_UNKNOWN = 3

  // GECullMode
  var GE_CULL_CW = 0
  var GE_CULL_CCW = 1

  var GE_CLEARMODE_COLOR = 0x100
  var GE_CLEARMODE_ALPHA = 0x200
  var GE_CLEARMODE_Z = 0x400
  var GE_CLEARMODE_ALL = 0x700
  var GE_IMM_ANTIALIAS = 0x800
  var GE_IMM_CLIPMASK = 0x3f000
  var GE_IMM_SHADING = 0x40000
  var GE_IMM_CULLENABLE = 0x80000
  var GE_IMM_CULLFACE = 0x100000
  var GE_IMM_TEXTURE = 0x200000
  var GE_IMM_FOG = 0x400000
  var GE_IMM_DITHER = 0x800000

  // DisplayListDrawSyncStatus
  var PSP_GE_LIST_COMPLETED = 0
  var PSP_GE_LIST_QUEUED = 1
  var PSP_GE_LIST_DRAWING = 2
  var PSP_GE_LIST_STALLING = 3
  var PSP_GE_LIST_PAUSED = 4

  // DisplayListState
  var PSP_GE_DL_STATE_NONE = 0
  var PSP_GE_DL_STATE_QUEUED = 1
  var PSP_GE_DL_STATE_RUNNING = 2
  var PSP_GE_DL_STATE_COMPLETED = 3
  var PSP_GE_DL_STATE_PAUSED = 4

  // GPUInvalidationType
  var GPU_INVALIDATE_ALL = 0
  var GPU_INVALIDATE_HINT = 1
  var GPU_INVALIDATE_SAFE = 2
  var GPU_INVALIDATE_FORCE = 3

  // SignalBehavior
  var PSP_GE_SIGNAL_NONE = 0x0
  var PSP_GE_SIGNAL_HANDLER_SUSPEND = 0x1
  var PSP_GE_SIGNAL_HANDLER_CONTINUE = 0x2
  var PSP_GE_SIGNAL_HANDLER_PAUSE = 0x3
  var PSP_GE_SIGNAL_SYNC = 0x8
  var PSP_GE_SIGNAL_JUMP = 0x10
  var PSP_GE_SIGNAL_CALL = 0x11
  var PSP_GE_SIGNAL_RET = 0x12
  var PSP_GE_SIGNAL_RJUMP = 0x13
  var PSP_GE_SIGNAL_RCALL = 0x14
  var PSP_GE_SIGNAL_OJUMP = 0x15
  var PSP_GE_SIGNAL_OCALL = 0x16
  var PSP_GE_SIGNAL_RTBP0 = 0x20
  var PSP_GE_SIGNAL_RTBP1 = 0x21
  var PSP_GE_SIGNAL_RTBP2 = 0x22
  var PSP_GE_SIGNAL_RTBP3 = 0x23
  var PSP_GE_SIGNAL_RTBP4 = 0x24
  var PSP_GE_SIGNAL_RTBP5 = 0x25
  var PSP_GE_SIGNAL_RTBP6 = 0x26
  var PSP_GE_SIGNAL_RTBP7 = 0x27
  var PSP_GE_SIGNAL_OTBP0 = 0x28
  var PSP_GE_SIGNAL_OTBP1 = 0x29
  var PSP_GE_SIGNAL_OTBP2 = 0x2a
  var PSP_GE_SIGNAL_OTBP3 = 0x2b
  var PSP_GE_SIGNAL_OTBP4 = 0x2c
  var PSP_GE_SIGNAL_OTBP5 = 0x2d
  var PSP_GE_SIGNAL_OTBP6 = 0x2e
  var PSP_GE_SIGNAL_OTBP7 = 0x2f
  var PSP_GE_SIGNAL_RCBP = 0x30
  var PSP_GE_SIGNAL_OCBP = 0x38
  var PSP_GE_SIGNAL_BREAK1 = 0xf0
  var PSP_GE_SIGNAL_BREAK2 = 0xff

  // GPURunState
  var GPUSTATE_RUNNING = 0
  var GPUSTATE_DONE = 1
  var GPUSTATE_STALL = 2
  var GPUSTATE_INTERRUPT = 3
  var GPUSTATE_ERROR = 4

  // GPUSyncType
  var GPU_SYNC_DRAW = 0
  var GPU_SYNC_LIST = 1

  // WriteStencil
  var WriteStencil_NEEDS_CLEAR = 1
  var WriteStencil_STENCIL_IS_ZERO = 2
  var WriteStencil_IGNORE_ALPHA = 4

  // GPUCopyFlag
  var GPUCopyFlag_NONE = 0
  var GPUCopyFlag_FORCE_SRC_MATCH_MEM = 1
  var GPUCopyFlag_FORCE_DST_MATCH_MEM = 2
  var GPUCopyFlag_MEMSET = 4
  var GPUCopyFlag_DEPTH_REQUESTED = 8
  var GPUCopyFlag_DEBUG_NOTIFIED = 16
  var GPUCopyFlag_DISALLOW_CREATE_VFB = 32

  // DrawType
  var DRAW_UNKNOWN = 0
  var DRAW_PRIM = 1
  var DRAW_SPLINE = 2
  var DRAW_BEZIER = 3

  // Command flags
  var FLAG_FLUSHBEFOREONCHANGE = 2
  var FLAG_EXECUTE = 4
  var FLAG_EXECUTEONCHANGE = 8
  var FLAG_READS_PC = 16
  var FLAG_WRITES_PC = 32
  var FLAG_DIRTYONCHANGE = 64

  // ClipInfoFlags
  var ClipInfoFlags_Empty = 0
  var ClipInfoFlags_Valid = 1
  var ClipInfoFlags_SoftClipCull = 2
  var ClipInfoFlags_FlatZ = 4
  var ClipInfoFlags_DepthClamp = 8
  var ClipInfoFlags_DepthClampFragment = 16
  var ClipInfoFlags_MinMaxZClip = 32
  var ClipInfoFlags_MinMaxZDiscard = 64
  var ClipInfoFlags_CpuCull = 128
  var ClipInfoFlags_CpuLit = 256
  var ClipInfoFlags_MinMaxZCheck = 512
  var ClipInfoFlags_NoNearClip = 1024

  // RasterChannel
  var RASTER_COLOR = 0
  var RASTER_DEPTH = 1

  // SkipDrawReasonFlags
  var SKIPDRAW_SKIPFRAME = 1
  var SKIPDRAW_NON_DISPLAYED_FB = 2
  var SKIPDRAW_BAD_FB_TEXTURE = 4
  var SKIPDRAW_WINDOW_MINIMIZED = 8

  // ShaderDepalMode
  var ShaderDepalMode_OFF = 0
  var ShaderDepalMode_NORMAL = 1
  var ShaderDepalMode_SMOOTHED = 2
  var ShaderDepalMode_CLUT8 = 3

  // Bits of gstate_c.useFlags
  var GPU_USE_DUALSOURCE_BLEND = 0x1
  var GPU_USE_LIGHT_UBERSHADER = 0x2
  var GPU_USE_FRAGMENT_TEST_CACHE = 0x4
  var GPU_USE_VS_RANGE_CULLING = 0x8
  var GPU_USE_BLEND_MINMAX = 0x10
  var GPU_USE_LOGIC_OP = 0x20
  var GPU_USE_SHADER_LOD_BIAS = 0x40
  var GPU_USE_SCREEN_LINEAR_COLOR = 0x80
  var GPU_USE_ANISOTROPY = 0x100
  var GPU_USE_CLEAR_RAM_HACK = 0x200
  var GPU_USE_FRAGMENT_DEPTH_WRITE = 0x400
  var GPU_USE_ZERO_TO_ONE_DEPTH = 0x800
  var GPU_USE_16BIT_FORMATS = 0x2000
  var GPU_USE_DEPTH_CLAMP = 0x4000
  var GPU_USE_SAMPLER_LOD_CONTROL = 0x8000
  var GPU_USE_DEPTH_TEXTURE = 0x10000
  var GPU_USE_FRAMEBUFFER_ARRAYS = 0x80000
  var GPU_USE_FRAMEBUFFER_FETCH = 0x100000
  var GPU_USE_FULL_PRECISION_IN_FRAGMENT = 0x200000
  var GPU_ROUND_FRAGMENT_DEPTH_TO_16BIT = 0x400000
  var GPU_ROUND_DEPTH_TO_16BIT = 0x800000
  var GPU_USE_CLIP_DISTANCE = 0x1000000
  var GPU_USE_CULL_DISTANCE = 0x2000000
  var GPU_USE_SHADER_BLENDING = 0x4000000
  var GPU_USE_NONBUFFERED_FLIP = 0x8000000
  var GPU_USE_PRE_ROTATION = 0x10000000
  var GPU_USE_VIRTUAL_REALITY = 0x20000000
  var GPU_USE_SINGLE_PASS_STEREO = 0x40000000
  var GPU_USE_SIMPLE_STEREO_PERSPECTIVE = -2147483648

  // SubmitType
  var SubmitType_DRAW = 0
  var SubmitType_BEZIER = 1
  var SubmitType_SPLINE = 2

  // DoLightComputation
  var LIGHT_OFF = 0
  var LIGHT_SHADE = 1
  var LIGHT_FULL = 2

  // Vertex attributes (ShaderCommon.h)
  var ATTR_POSITION = 0
  var ATTR_TEXCOORD = 1
  var ATTR_NORMAL = 2
  var ATTR_CPU_LIT0 = 3
  var ATTR_CPU_LIT1 = 4
  var ATTR_COLOR0 = 5
  var ATTR_COLOR1 = 6
  var ATTR_COUNT = 7

  // The dirty bits (ShaderCommon.h).
  // JS: they are 42 in a u64 there. Here they fit in 31 bits, since those that
  // the same commands set, or are cheap to send, share one. The uniforms are all
  // cleaned together, so sharing only sends some of them more often.
  var DIRTY_PROJMATRIX = 1 << 0
  var DIRTY_FRAMEBUFFER_DIM = 1 << 1
  var DIRTY_VIEWPORT_UNIFORMS = 1 << 1
  var DIRTY_RASTER_OFFSET = 1 << 1 // also minZ and maxZ
  var DIRTY_FOGCOLOR = 1 << 2
  var DIRTY_FOGCOEF = 1 << 2
  var DIRTY_TEXENV = 1 << 3
  var DIRTY_TEX_ALPHA_MUL = 1 << 3
  var DIRTY_ALPHACOLORREF = 1 << 4
  var DIRTY_ALPHACOLORMASK = 1 << 4
  var DIRTY_STENCILREPLACEVALUE = 1 << 5
  var DIRTY_COLORWRITEMASK = 1 << 5
  var DIRTY_LIGHT0 = 1 << 6
  var DIRTY_LIGHT1 = 1 << 7
  var DIRTY_LIGHT2 = 1 << 8
  var DIRTY_LIGHT3 = 1 << 9
  var DIRTY_LIGHT_CONTROL = 1 << 10
  var DIRTY_MATDIFFUSE = 1 << 11
  var DIRTY_MATSPECULAR = 1 << 11
  var DIRTY_MATEMISSIVE = 1 << 11
  var DIRTY_AMBIENT = 1 << 12
  var DIRTY_MATAMBIENTALPHA = 1 << 12
  var DIRTY_SHADERBLEND = 1 << 13 // only for blending in the shader
  var DIRTY_MIPBIAS = 1 << 13
  var DIRTY_UVSCALEOFFSET = 1 << 14
  var DIRTY_TEXCLAMP = 1 << 14
  var DIRTY_WORLDMATRIX = 1 << 15
  var DIRTY_VIEWMATRIX = 1 << 16
  var DIRTY_TEXMATRIX = 1 << 17
  var DIRTY_DEPAL = 1 << 18
  var DIRTY_ALL_UNIFORMS = 0x7ffff

  // Not uniforms
  var DIRTY_VIEW_PROJ_MATRIX = 1 << 19
  var DIRTY_WORLD_VIEW_PROJ_MATRIX = 1 << 20
  var DIRTY_CULL_MATRIX = 1 << 21
  var DIRTY_FRAMEBUF = 1 << 22
  // The definition of the texture changed (address...): look it up again.
  var DIRTY_TEXTURE_IMAGE = 1 << 23
  var DIRTY_TEXTURE_PARAMS = 1 << 24
  // Render state
  var DIRTY_DEPTHSTENCIL_STATE = 1 << 25
  var DIRTY_RASTER_STATE = 1 << 26
  var DIRTY_VIEWPORTSCISSOR_STATE = 1 << 27
  var DIRTY_VERTEXSHADER_STATE = 1 << 28
  var DIRTY_FRAGMENTSHADER_STATE = 1 << 29
  var DIRTY_BLEND_STATE = 1 << 30
  var DIRTY_ALL_RENDER_STATE =
    DIRTY_BLEND_STATE |
    DIRTY_DEPTHSTENCIL_STATE |
    DIRTY_RASTER_STATE |
    DIRTY_VIEWPORTSCISSOR_STATE |
    DIRTY_VERTEXSHADER_STATE |
    DIRTY_FRAGMENTSHADER_STATE |
    DIRTY_TEXTURE_IMAGE |
    DIRTY_TEXTURE_PARAMS
  var DIRTY_ALL = 0x7fffffff

  // ge_constants.h: functions
  function IsGeBufferFormat16BitColor(fmt) {
    return fmt < 3
  }

  function IsClutFormat(tfmt) {
    return (tfmt & 12) === 4
  }

  function IsDXTFormat(tfmt) {
    return tfmt >= 8 && tfmt <= 10
  }

  function IsTextureFormatBufferCompatible(tfmt) {
    return tfmt < 4
  }

  function IsBufferFormat16Bit(bfmt) {
    return bfmt < 3
  }

  function IsTextureFormat16Bit(tfmt) {
    return tfmt < 3
  }

  function BufferFormatBytesPerPixel(format) {
    // 2 is right for depth as well as the 16-bit colors.
    return format === GE_FORMAT_8888 ? 4 : format === GE_FORMAT_CLUT8 ? 1 : 2
  }

  function TextureFormatMatchesBufferFormat(fmt, bfmt) {
    return fmt < 4 && fmt === bfmt
  }

  function TextureFormatToBufferFormat(bfmt) {
    return bfmt
  }

  function PatchPrimToPrim(type) {
    return type === GE_PATCHPRIM_TRIANGLES
      ? GE_PRIM_TRIANGLES
      : type === GE_PATCHPRIM_LINES
        ? GE_PRIM_LINES
        : GE_PRIM_POINTS
  }

  // GPUCommon.h
  function IsTrianglePrim(prim) {
    return prim > GE_PRIM_LINE_STRIP && prim !== GE_PRIM_RECTANGLES
  }

  function vertTypeIsSkinningEnabled(vertType) {
    return (vertType & GE_VTYPE_WEIGHT_MASK) !== 0
  }

  function vertTypeGetNumBoneWeights(vertType) {
    return 1 + ((vertType >> GE_VTYPE_WEIGHTCOUNT_SHIFT) & 7)
  }

  function vertTypeGetWeightMask(vertType) {
    return vertType & GE_VTYPE_WEIGHT_MASK
  }

  // GPU.h: the 24-bit floats of the GE are the top of a 32-bit one.
  function getFloat24(data) {
    i_s32[0] = data << 8
    return i_f32[0]
  }

  function toFloat24(f) {
    i_f32[0] = f
    return i_u32[0] >>> 8
  }

  function roundToFloat24(f) {
    i_f32[0] = f
    i_s32[0] = (i_s32[0] & 0xffffff00) + 0x80
    return i_f32[0]
  }

  function truncateToFloat24(f) {
    i_f32[0] = f
    i_s32[0] = i_s32[0] & 0xffffff00
    return i_f32[0]
  }

  function DrawnBounds() {
    this.x1 = 0
    this.y1 = 0
    this.x2 = 0
    this.y2 = 0
  }

  DrawnBounds.prototype.IsEmpty = function () {
    return this.x1 >= this.x2 || this.y1 >= this.y2
  }

  DrawnBounds.prototype.Clear = function () {
    this.x1 = this.y1 = this.x2 = this.y2 = 0
  }

  DrawnBounds.prototype.Add = function (other) {
    if (other.IsEmpty()) {
      return
    }
    if (this.IsEmpty()) {
      this.x1 = other.x1
      this.y1 = other.y1
      this.x2 = other.x2
      this.y2 = other.y2
      return
    }
    this.x1 = Math.min(this.x1, other.x1)
    this.y1 = Math.min(this.y1, other.y1)
    this.x2 = Math.max(this.x2, other.x2)
    this.y2 = Math.max(this.y2, other.y2)
  }

  DrawnBounds.prototype.Intersects = function (other) {
    return (
      !this.IsEmpty() &&
      !other.IsEmpty() &&
      this.x1 < other.x2 &&
      other.x1 < this.x2 &&
      this.y1 < other.y2 &&
      other.y1 < this.y2
    )
  }

  var gpuStats = { perFrame: null, totals: null }

  function gpuStats_ResetFrame() {
    var k
    if (gpuStats.perFrame) {
      for (k in gpuStats.perFrame) {
        gpuStats.perFrame[k] = 0
      }
      return
    }
    gpuStats.perFrame = {
      numEnqueue: 0,
      numUpdateStall: 0,
      numDrawSyncs: 0,
      numListSyncs: 0,
      numGEInterrupts: 0,
      numDrawCalls: 0,
      numVertexDecodes: 0,
      numCulledDraws: 0,
      numFlushes: 0,
      numSoftTransformedDraws: 0,
      numSoftClippedTriangles: 0,
      numBBOXJumps: 0,
      numVertsSubmitted: 0,
      numVertsDecoded: 0,
      numVertsDrawn: 0,
      numTextureInvalidations: 0,
      numTexturesChanged: 0,
      numTextureInvalidationsByFramebuffer: 0,
      numTexturesHashed: 0,
      numTextureDataBytesHashed: 0,
      numTexturesDecoded: 0,
      numVideoTextures: 0,
      numFramebufferEvaluations: 0,
      numFBOsCreated: 0,
      numBlockingReadbacks: 0,
      numReadbacks: 0,
      numUploads: 0,
      numCachedUploads: 0,
      numDepal: 0,
      numClears: 0,
      numDepthCopies: 0,
      numReinterpretCopies: 0,
      numColorCopies: 0,
      numCopiesForShaderBlend: 0,
      numCopiesForSelfTex: 0,
      numBlockTransfers: 0,
      numReplacerTrackedTex: 0,
      numCachedReplacedTextures: 0,
      numClutTextures: 0,
      msProcessingDisplayLists: 0,
      msPrepareDepth: 0,
      msCullDepth: 0,
      msRasterizeDepth: 0,
      msRasterTimeAvailable: 0,
      vertexGPUCycles: 0,
      otherGPUCycles: 0,
      numDepthRasterPrims: 0,
      numDepthRasterEarlySize: 0,
      numDepthRasterNoPixels: 0,
      numDepthRasterTooSmall: 0,
      numDepthRasterZCulled: 0,
      numDepthEarlyBoxCulled: 0,
    }
  }

  function gpuStats_Reset() {
    gpuStats_ResetFrame()
    gpuStats.totals = { numFlips: 0, numPipelinesCreated: 0 }
  }
  gpuStats_Reset()

  // The state. gstate_matrices has the five matrices one after the other, as in
  // GEState.
  var gstate = new Uint32Array(256)
  var gstate_matrices = new Float32Array(148)
  var gstate_worldMatrix = gstate_matrices.subarray(0, 12) // 4x3
  var gstate_viewMatrix = gstate_matrices.subarray(12, 24) // 4x3
  var gstate_projMatrix = gstate_matrices.subarray(24, 40) // 4x4
  var gstate_tgenMatrix = gstate_matrices.subarray(40, 52) // 4x3
  var gstate_boneMatrix = gstate_matrices.subarray(52, 148) // eight 4x3
  var gstate_matricesI = new Int32Array(gstate_matrices.buffer)
  var gstate_worldMatrixI = gstate_matricesI.subarray(0, 12)
  var gstate_viewMatrixI = gstate_matricesI.subarray(12, 24)
  var gstate_projMatrixI = gstate_matricesI.subarray(24, 40)
  var gstate_tgenMatrixI = gstate_matricesI.subarray(40, 52)
  var gstate_boneMatrixI = gstate_matricesI.subarray(52, 148)
  // We ignore the high bits of the framebuffer in fbwidth - even 0x08000000
  // renders to vRAM.
  // The top bits of mirroring are also not respected, so we mask them away.

  function gstate_getFrameBufRawAddress() {
    return gstate[0x9c] & 0x1ffff0 // fbptr
  }

  // 0x44000000 is uncached VRAM.
  function gstate_getFrameBufAddress() {
    return 0x44000000 | gstate_getFrameBufRawAddress()
  }

  function gstate_FrameBufFormat() {
    return gstate[0xd2] & 3 // framebufpixformat
  }

  function gstate_FrameBufStride() {
    return gstate[0x9d] & 0x7fc // fbwidth
  }

  function gstate_getDepthBufRawAddress() {
    return gstate[0x9e] & 0x1ffff0 // zbptr
  }

  function gstate_getDepthBufAddress() {
    return 0x44600000 | gstate_getDepthBufRawAddress()
  }

  function gstate_DepthBufStride() {
    return gstate[0x9f] & 0x7fc // zbwidth
  }

  // Pixel Pipeline
  function gstate_isModeClear() {
    return (gstate[0xd3] & 1) !== 0 // clearmode
  }

  function gstate_isFogEnabled() {
    return (gstate[0x1f] & 1) !== 0 // fogEnable
  }

  function gstate_getFogCoef1() {
    return getFloat24(gstate[0xcd]) // fog1
  }

  function gstate_getFogCoef2() {
    return getFloat24(gstate[0xce]) // fog2
  }

  // Cull
  function gstate_isCullEnabled() {
    return (gstate[0x1d] & 1) !== 0 // cullfaceEnable
  }

  function gstate_getCullMode() {
    return gstate[0x9b] & 1 // cullmode
  }

  // Color Mask
  function gstate_isClearModeColorMask() {
    return (gstate[0xd3] & 0x100) !== 0 // clearmode
  }

  function gstate_isClearModeAlphaMask() {
    return (gstate[0xd3] & 0x200) !== 0 // clearmode
  }

  function gstate_isClearModeDepthMask() {
    return (gstate[0xd3] & 0x400) !== 0 // clearmode
  }

  function gstate_getClearModeColorMask() {
    // clearmode
    return (
      (((gstate[0xd3] & 0x100) ? 0 : 0xffffff) |
        ((gstate[0xd3] & 0x200) ? 0 : 0xff000000)) >>>
      0
    )
  }

  // Blend
  function gstate_getBlendFuncA() {
    return gstate[0xdf] & 0xf // blend
  }

  function gstate_getBlendFuncB() {
    return (gstate[0xdf] >> 4) & 0xf // blend
  }

  function gstate_getFixA() {
    return gstate[0xe0] & 0xffffff // blendfixa
  }

  function gstate_getFixB() {
    return gstate[0xe1] & 0xffffff // blendfixb
  }

  function gstate_getBlendEq() {
    return (gstate[0xdf] >> 8) & 0x7 // blend
  }

  function gstate_isAlphaBlendEnabled() {
    return (gstate[0x21] & 1) !== 0 // alphaBlendEnable
  }

  // AntiAlias
  function gstate_isAntiAliasEnabled() {
    return (gstate[0x25] & 1) !== 0 // antiAliasEnable
  }

  // Dither
  function gstate_isDitherEnabled() {
    return (gstate[0x20] & 1) !== 0 // ditherEnable
  }

  // Color Mask
  function gstate_getColorMask() {
    // pmskc, pmska
    return ((gstate[0xe8] & 0xffffff) | ((gstate[0xe9] & 0xff) << 24)) >>> 0
  }

  function gstate_getStencilWriteMask() {
    return gstate[0xe9] & 0xff // pmska
  }

  function gstate_isLogicOpEnabled() {
    return (gstate[0x28] & 1) !== 0 // logicOpEnable
  }

  function gstate_getLogicOp() {
    return gstate[0xe6] & 0xf // lop
  }

  // Depth Test
  function gstate_isDepthTestEnabled() {
    return (gstate[0x23] & 1) !== 0 // zTestEnable
  }

  function gstate_isDepthWriteEnabled() {
    return !(gstate[0xe7] & 1) // zmsk
  }

  function gstate_getDepthTestFunction() {
    return gstate[0xde] & 0x7 // ztestfunc
  }

  function gstate_getDepthRangeMin() {
    return gstate[0xd6] & 0xffff // minz
  }

  function gstate_getDepthRangeMax() {
    return gstate[0xd7] & 0xffff // maxz
  }

  // Stencil Test
  function gstate_isStencilTestEnabled() {
    return (gstate[0x24] & 1) !== 0 // stencilTestEnable
  }

  function gstate_getStencilTestFunction() {
    return gstate[0xdc] & 0x7 // stenciltest
  }

  function gstate_getStencilTestRef() {
    return (gstate[0xdc] >> 8) & 0xff // stenciltest
  }

  function gstate_getStencilTestMask() {
    return (gstate[0xdc] >> 16) & 0xff // stenciltest
  }

  function gstate_getStencilOpSFail() {
    return gstate[0xdd] & 0x7 // stencilop
  }

  function gstate_getStencilOpZFail() {
    return (gstate[0xdd] >> 8) & 0x7 // stencilop
  }

  function gstate_getStencilOpZPass() {
    return (gstate[0xdd] >> 16) & 0x7 // stencilop
  }

  // Alpha Test
  function gstate_isAlphaTestEnabled() {
    return (gstate[0x22] & 1) !== 0 // alphaTestEnable
  }

  function gstate_getAlphaTestFunction() {
    return gstate[0xdb] & 0x7 // alphatest
  }

  function gstate_getAlphaTestRef() {
    return (gstate[0xdb] >> 8) & 0xff // alphatest
  }

  function gstate_getAlphaTestMask() {
    return (gstate[0xdb] >> 16) & 0xff // alphatest
  }

  // Color Test
  function gstate_isColorTestEnabled() {
    return (gstate[0x27] & 1) !== 0 // colorTestEnable
  }

  function gstate_getColorTestFunction() {
    return gstate[0xd8] & 0x3 // colortest
  }

  function gstate_getColorTestRef() {
    return gstate[0xd9] & 0xffffff // colorref
  }

  function gstate_getColorTestMask() {
    return gstate[0xda] & 0xffffff // colortestmask
  }

  // Texturing
  function gstate_getTextureAddress(level) {
    // texaddr, texbufwidth
    return (
      (gstate[0xa0 + level] & 0xfffff0) |
      ((gstate[0xa8 + level] << 8) & 0x0f000000)
    )
  }

  function gstate_getTextureWidth(level) {
    return 1 << (gstate[0xb8 + level] & 0xf) // texsize
  }

  function gstate_getTextureHeight(level) {
    return 1 << ((gstate[0xb8 + level] >> 8) & 0xf) // texsize
  }

  function gstate_getTextureDimension(level) {
    return gstate[0xb8 + level] & 0xf0f // texsize
  }

  function gstate_getTexLevelMode() {
    return gstate[0xc8] & 0x3 // texlevel
  }

  function gstate_getTexLevelOffset16() {
    return (gstate[0xc8] << 8) >> 24 // texlevel
  }

  function gstate_isTextureMapEnabled() {
    return (gstate[0x1e] & 1) !== 0 // textureMapEnable
  }

  function gstate_getTextureFunction() {
    return gstate[0xc9] & 0x7 // texfunc
  }

  function gstate_isColorDoublingEnabled() {
    return (gstate[0xc9] & 0x10000) !== 0 // texfunc
  }

  function gstate_isTextureAlphaUsed() {
    return (gstate[0xc9] & 0x100) !== 0 // texfunc
  }

  function gstate_getTextureFormat() {
    return gstate[0xc3] & 0xf // texformat
  }

  function gstate_isTextureFormatIndexed() {
    return (gstate[0xc3] & 4) !== 0 // texformat
  }

  function gstate_getTextureEnvColRGB() {
    return gstate[0xca] & 0x00ffffff // texenvcolor
  }

  function gstate_getClutAddress() {
    // clutaddr, clutaddrupper
    return (gstate[0xb0] & 0x00fffff0) | ((gstate[0xb1] << 8) & 0x0f000000)
  }

  function gstate_getClutLoadBytes() {
    return gstate_getClutLoadBlocks() * 32
  }

  function gstate_getClutPaletteFormat() {
    return gstate[0xc5] & 3 // clutformat
  }

  function gstate_getClutIndexShift() {
    return (gstate[0xc5] >> 2) & 0x1f // clutformat
  }

  function gstate_getClutIndexMask() {
    return (gstate[0xc5] >> 8) & 0xff // clutformat
  }

  function gstate_getClutIndexStartPos() {
    return ((gstate[0xc5] >> 16) & 0x1f) << 4 // clutformat
  }

  function gstate_isClutIndexSimple() {
    return (gstate[0xc5] & 0xfffffc) === 0xff00 // clutformat
  }

  function gstate_isTextureSwizzled() {
    return (gstate[0xc2] & 1) !== 0 // texmode
  }

  function gstate_isClutSharedForMipmaps() {
    return (gstate[0xc2] & 0x100) === 0 // texmode
  }

  function gstate_isMipmapEnabled() {
    return (gstate[0xc6] & 4) !== 0 // texfilter
  }

  function gstate_isMipmapFilteringEnabled() {
    return (gstate[0xc6] & 2) !== 0 // texfilter
  }

  function gstate_isMinifyFilteringEnabled() {
    return (gstate[0xc6] & 1) !== 0 // texfilter
  }

  function gstate_isMagnifyFilteringEnabled() {
    return ((gstate[0xc6] >> 8) & 1) !== 0 // texfilter
  }

  function gstate_getTextureMaxLevel() {
    return (gstate[0xc2] >> 16) & 0x7 // texmode
  }

  function gstate_getTextureLodSlope() {
    return getFloat24(gstate[0xd0]) // texlodslope
  }

  // Lighting
  function gstate_isLightingEnabled() {
    return (gstate[0x17] & 1) !== 0 // lightingEnable
  }

  function gstate_isLightChanEnabled(chan) {
    return (gstate[0x18 + chan] & 1) !== 0 // lightEnable
  }

  function gstate_getLightComputation(chan) {
    return gstate[0x5f + chan] & 0x3 // ltype
  }

  function gstate_isUsingPoweredDiffuseLight(chan) {
    return gstate_getLightComputation(chan) === GE_LIGHTCOMP_ONLYPOWDIFFUSE
  }

  function gstate_isUsingSpecularLight(chan) {
    return gstate_getLightComputation(chan) === GE_LIGHTCOMP_BOTH
  }

  function gstate_isUsingSecondaryColor() {
    return (gstate[0x5e] & 1) !== 0 // lmode
  }

  function gstate_getLightType(chan) {
    return (gstate[0x5f + chan] >> 8) & 3 // ltype
  }

  function gstate_isDirectionalLight(chan) {
    return gstate_getLightType(chan) === GE_LIGHTTYPE_DIRECTIONAL
  }

  function gstate_isPointLight(chan) {
    return gstate_getLightType(chan) === GE_LIGHTTYPE_POINT
  }

  function gstate_isSpotLight(chan) {
    return gstate_getLightType(chan) >= GE_LIGHTTYPE_SPOT
  }

  function gstate_getShadeMode() {
    return gstate[0x50] & 1 // shademodel
  }

  function gstate_getAmbientA() {
    return gstate[0x5d] & 0xff // ambientalpha
  }

  function gstate_getAmbientRGBA() {
    // ambientcolor, ambientalpha
    return ((gstate[0x5c] & 0xffffff) | ((gstate[0x5d] & 0xff) << 24)) >>> 0
  }

  function gstate_getMaterialUpdate() {
    return gstate[0x53] & 7 // materialupdate
  }

  function gstate_getMaterialAmbientR() {
    return gstate[0x55] & 0xff // materialambient
  }

  function gstate_getMaterialAmbientG() {
    return (gstate[0x55] >> 8) & 0xff // materialambient
  }

  function gstate_getMaterialAmbientB() {
    return (gstate[0x55] >> 16) & 0xff // materialambient
  }

  function gstate_getMaterialAmbientA() {
    return gstate[0x58] & 0xff // materialalpha
  }

  function gstate_getMaterialAmbientRGBA() {
    // materialambient, materialalpha
    return ((gstate[0x55] & 0x00ffffff) | (gstate[0x58] << 24)) >>> 0
  }

  function gstate_getMaterialDiffuse() {
    return gstate[0x56] & 0xffffff // materialdiffuse
  }

  function gstate_getMaterialEmissive() {
    return gstate[0x54] & 0xffffff // materialemissive
  }

  function gstate_getMaterialSpecular() {
    return gstate[0x57] & 0xffffff // materialspecular
  }

  function gstate_getMaterialSpecularCoef() {
    return getFloat24(gstate[0x5b]) // materialspecularcoef
  }

  function gstate_getLightAmbientColor(chan) {
    return gstate[0x8f + chan * 3] & 0xffffff // lcolor
  }

  function gstate_getDiffuseColor(chan) {
    return gstate[0x90 + chan * 3] & 0xffffff // lcolor
  }

  function gstate_getSpecularColor(chan) {
    return gstate[0x91 + chan * 3] & 0xffffff // lcolor
  }

  function gstate_getPatchDivisionU() {
    return gstate[0x36] & 0x7f // patchdivision
  }

  function gstate_getPatchDivisionV() {
    return (gstate[0x36] >> 8) & 0x7f // patchdivision
  }

  // UV gen
  function gstate_getUVGenMode() {
    return gstate[0xc0] & 3 // texmapmode
  }

  function gstate_getUVProjMode() {
    return (gstate[0xc0] >> 8) & 3 // texmapmode
  }

  function gstate_getUVLS0() {
    return gstate[0xc1] & 0x3 // texshade
  }

  function gstate_getUVLS1() {
    return (gstate[0xc1] >> 8) & 0x3 // texshade
  }

  function gstate_isTexCoordClampedS() {
    return (gstate[0xc7] & 1) !== 0 // texwrap
  }

  function gstate_isTexCoordClampedT() {
    return ((gstate[0xc7] >> 8) & 1) !== 0 // texwrap
  }

  function gstate_getScissorX1() {
    return gstate[0xd4] & 0x3ff // scissor1
  }

  function gstate_getScissorY1() {
    return (gstate[0xd4] >> 10) & 0x3ff // scissor1
  }

  function gstate_getScissorX2() {
    return gstate[0xd5] & 0x3ff // scissor2
  }

  function gstate_getScissorY2() {
    return (gstate[0xd5] >> 10) & 0x3ff // scissor2
  }

  // When drawing, these registers do weird stuff. Must be set to 0 for normal
  // behavior.
  function gstate_getRegionRateX() {
    return 0x100 + (gstate[0x15] & 0x3ff) // region1
  }

  function gstate_getRegionRateY() {
    return 0x100 + ((gstate[0x15] >> 10) & 0x3ff) // region1
  }

  // However when testing for bbox culling, these do act like X1/X2.
  function gstate_getRegionX1() {
    return gstate[0x15] & 0x3ff // region1
  }

  function gstate_getRegionY1() {
    return (gstate[0x15] >> 10) & 0x3ff // region1
  }

  function gstate_getRegionX2() {
    return gstate[0x16] & 0x3ff // region2
  }

  function gstate_getRegionY2() {
    return (gstate[0x16] >> 10) & 0x3ff // region2
  }

  function gstate_isDepthClipEnabled() {
    return (gstate[0x1c] & 1) !== 0 // depthClipEnable
  }

  // Half the dimensions, and the center.
  function gstate_getViewportXScale() {
    return getFloat24(gstate[0x42]) // viewportxscale
  }

  function gstate_getViewportYScale() {
    return getFloat24(gstate[0x43]) // viewportyscale
  }

  function gstate_getViewportZScale() {
    return getFloat24(gstate[0x44]) // viewportzscale
  }

  function gstate_getViewportXCenter() {
    return getFloat24(gstate[0x45]) // viewportxcenter
  }

  function gstate_getViewportYCenter() {
    return getFloat24(gstate[0x46]) // viewportycenter
  }

  function gstate_getViewportZCenter() {
    return getFloat24(gstate[0x47]) // viewportzcenter
  }

  // Fixed 12.4 point.
  function gstate_getOffsetX16() {
    return gstate[0x4c] & 0xffff // offsetx
  }

  function gstate_getOffsetY16() {
    return gstate[0x4d] & 0xffff // offsety
  }

  function gstate_getOffsetX() {
    return gstate_getOffsetX16() / 16
  }

  function gstate_getOffsetY() {
    return gstate_getOffsetY16() / 16
  }

  // Vertex type
  function gstate_isModeThrough() {
    return (gstate[0x12] & GE_VTYPE_THROUGH) !== 0 // vertType
  }

  function gstate_areNormalsReversed() {
    return (gstate[0x51] & 1) !== 0 // reversenormals
  }

  function gstate_isSkinningEnabled() {
    // vertType
    return (gstate[0x12] & GE_VTYPE_WEIGHT_MASK) !== GE_VTYPE_WEIGHT_NONE
  }

  function gstate_getNumMorphWeights() {
    // vertType
    return (
      ((gstate[0x12] & GE_VTYPE_MORPHCOUNT_MASK) >> GE_VTYPE_MORPHCOUNT_SHIFT) + 1
    )
  }

  function gstate_getPatchPrimitiveType() {
    return gstate[0x37] & 3 // patchprimitive
  }

  function gstate_isPatchNormalsReversed() {
    return (gstate[0x38] & 1) !== 0 // patchfacing
  }

  // Transfers
  function gstate_getTransferSrcAddress() {
    // transfersrc, transfersrcw
    return ((gstate[0xb2] & 0xfffff0) | ((gstate[0xb3] & 0xff0000) << 8)) >>> 0
  }

  function gstate_getTransferSrcX() {
    return gstate[0xeb] & 0x3ff // transfersrcpos
  }

  function gstate_getTransferSrcY() {
    return (gstate[0xeb] >> 10) & 0x3ff // transfersrcpos
  }

  function gstate_getTransferDstAddress() {
    // transferdst, transferdstw
    return ((gstate[0xb4] & 0xfffff0) | ((gstate[0xb5] & 0xff0000) << 8)) >>> 0
  }

  function gstate_getTransferDstX() {
    return gstate[0xec] & 0x3ff // transferdstpos
  }

  function gstate_getTransferDstY() {
    return (gstate[0xec] >> 10) & 0x3ff // transferdstpos
  }

  function gstate_getTransferWidth() {
    return (gstate[0xee] & 0x3ff) + 1 // transfersize
  }

  function gstate_getTransferHeight() {
    return ((gstate[0xee] >> 10) & 0x3ff) + 1 // transfersize
  }

  function gstate_getTransferBpp() {
    return (gstate[0xea] & 1) ? 4 : 2 // transferstart
  }

  function gstate_getDitherValue(x, y) {
    // 8 to 15 are -8 to -1.
    return ((gstate[0xe2 + (y & 3)] >> ((x & 3) * 4)) << 28) >> 28 // dithmtx
  }

  function gstate_getClutLoadBlocks() {
    // The PSP only supports 0x3F, but Misshitsu no Sacrifice has extra color
    // data. 0x40 would be 0, which would be a no-op, so we allow it.
    if ((gstate[0xc4] & 0x7f) === 0x40) {
      return 0x40
    }
    return gstate[0xc4] & 0x3f // loadclut
  }

  function gstate_transformClutIndex(index) {
    // We need to wrap any entries beyond the first 1024 bytes.
    var mask =
      gstate_getClutPaletteFormat() === GE_CMODE_32BIT_ABGR8888 ? 0xff : 0x1ff
    return (
      ((index >>> gstate_getClutIndexShift()) & gstate_getClutIndexMask()) |
      (gstate_getClutIndexStartPos() & mask)
    )
  }

  // Bits 0xf800 are ignored, > 0x400 is treated as 0.
  function gstate_getTransferSrcStride() {
    var stride = gstate[0xb3] & 0x7f8 // transfersrcw
    return stride > 0x400 ? 0 : stride
  }

  function gstate_getTransferDstStride() {
    var stride = gstate[0xb5] & 0x7f8 // transferdstw
    return stride > 0x400 ? 0 : stride
  }

  // In out, three floats.
  function gstate_getViewportScale(out) {
    out[0] = gstate_getViewportXScale()
    out[1] = gstate_getViewportYScale()
    out[2] = gstate_getViewportZScale()
  }

  function gstate_getViewportOffset(out) {
    out[0] = gstate_getViewportXCenter()
    out[1] = gstate_getViewportYCenter()
    out[2] = gstate_getViewportZCenter()
  }

  // GPUStateCache
  var gstate_c = {
    useFlags: 0,
    vertexAddr: 0,
    indexAddr: 0,
    offsetAddr: 0,
    dirty: 0,
    usingDepth: false, // for deferred depth copies
    clearingDepth: false,
    textureSolidAlpha: false,
    vertexFullAlpha: false,
    textureSyncTimeDomain: 0,
    skipDrawReason: 0,
    needShaderTexClamp: false,
    textureIsArray: false,
    textureIsFramebuffer: false,
    textureIsVideo: false,
    videoRows: 0,
    videoColumns: 0,
    useFlagsChanged: false,
    morphWeights: new Float32Array(8),
    curTextureWidth: 0,
    curTextureHeight: 0,
    actualTextureHeight: 0,
    // Only applied when needShaderTexClamp is true.
    curTextureXOffset: 0,
    curTextureYOffset: 0,
    curTextureIs3D: false,
    truncateBilinear: false,
    viewproj: new Float32Array(16),
    worldviewproj: new Float32Array(16),
    cullMatrix: new Float32Array(16),
    viewportNearPlaneMatchesOutput: false,
    viewportZPlanesOnClipPlanes: false,
    vertBounds: { minU: 0, minV: 0, maxU: 0, maxV: 0 },
    // Where the self-texturing draws since the last flush write, in the pixels
    // of the render target. Empty when x1 >= x2.
    queuedSelfTextureDraws: new DrawnBounds(),
    // What was drawn over the render target since the self-texturing copy was
    // taken, not counting queued draws.
    drawnSinceSelfTextureCopy: new DrawnBounds(),
    depthEqualNeedsShader: false,
    shaderDepthEqual: false,
    framebufFormat: 0,
    blueToAlpha: false,
    dstSquared: false,
    cameraHacksActive: false,
    cameraOffsetActive: false,
    cameraChanged: false,
    curRTWidth: 0,
    curRTHeight: 0,
    curRTRenderWidth: 0,
    curRTRenderHeight: 0,
    curRTOffsetX: 0,
    curRTOffsetY: 0,
    submitType: SubmitType_DRAW,
    spline_num_points_u: 0,
    shaderDepalMode: ShaderDepalMode_OFF,
    depalTextureFormat: 0,
    depalPixelMapped: false,
    depalSmoothClut8: false,
    nextDepalLockedByte: 0,
    depalLockedByte: 0,
  }

  // GPUStateCache::Reset
  function gstate_c_Reset() {
    var k
    for (k in gstate_c) {
      if (typeof gstate_c[k] === "number") {
        gstate_c[k] = 0
      } else if (typeof gstate_c[k] === "boolean") {
        gstate_c[k] = false
      }
    }
    fillArray(gstate_c.morphWeights, 0)
    fillArray(gstate_c.viewproj, 0)
    fillArray(gstate_c.worldviewproj, 0)
    fillArray(gstate_c.cullMatrix, 0)
    gstate_c.vertBounds.minU = 0
    gstate_c.vertBounds.minV = 0
    gstate_c.vertBounds.maxU = 0
    gstate_c.vertBounds.maxV = 0
    gstate_c.queuedSelfTextureDraws.Clear()
    gstate_c.drawnSinceSelfTextureCopy.Clear()
  }

  // Whether any of the flags is on.
  function gstate_Use(flags) {
    return (gstate_c.useFlags & flags) !== 0
  }

  // Whether all of them are.
  function gstate_UseAll(flags) {
    return (gstate_c.useFlags & flags) === flags
  }

  function gstate_GetDirtyUniforms() {
    return gstate_c.dirty & DIRTY_ALL_UNIFORMS
  }

  function gstate_Dirty(what) {
    gstate_c.dirty |= what
  }

  function gstate_CleanUniforms() {
    gstate_c.dirty &= ~DIRTY_ALL_UNIFORMS
  }

  function gstate_Clean(what) {
    gstate_c.dirty &= ~what
  }

  function gstate_IsDirty(what) {
    return (gstate_c.dirty & what) !== 0
  }

  function gstate_AdvanceVerts(vertType, count, bytesRead) {
    var idx = vertType & GE_VTYPE_IDX_MASK
    if (idx !== 0) {
      gstate_c.indexAddr =
        (gstate_c.indexAddr + (count << ((idx >> GE_VTYPE_IDX_SHIFT) - 1))) | 0
    } else {
      gstate_c.vertexAddr = (gstate_c.vertexAddr + bytesRead) | 0
    }
  }

  function gstate_SetTextureSolidAlpha(solidAlpha) {
    if (solidAlpha !== gstate_c.textureSolidAlpha) {
      gstate_c.textureSolidAlpha = solidAlpha
      gstate_c.dirty |= DIRTY_FRAGMENTSHADER_STATE | DIRTY_TEX_ALPHA_MUL
    }
  }

  function gstate_SetNeedShaderTexclamp(need) {
    if (need !== gstate_c.needShaderTexClamp) {
      gstate_c.needShaderTexClamp = need
      gstate_c.dirty |= DIRTY_FRAGMENTSHADER_STATE
      if (need) {
        gstate_c.dirty |= DIRTY_TEXCLAMP
      }
    }
  }

  function gstate_SetTruncateBilinear(truncate) {
    if (truncate !== gstate_c.truncateBilinear) {
      gstate_c.truncateBilinear = truncate
      gstate_c.dirty |= DIRTY_FRAGMENTSHADER_STATE
    }
  }

  function gstate_SetTextureIs3D(is3D) {
    if (is3D !== gstate_c.curTextureIs3D) {
      gstate_c.curTextureIs3D = is3D
      gstate_c.dirty |= DIRTY_FRAGMENTSHADER_STATE | (is3D ? DIRTY_MIPBIAS : 0)
    }
  }

  function gstate_SetTextureIsArray(isArrayTexture) {
    // Vulkan only
    if (gstate_c.textureIsArray !== isArrayTexture) {
      gstate_c.textureIsArray = isArrayTexture
      gstate_c.dirty |= DIRTY_FRAGMENTSHADER_STATE
    }
  }

  function gstate_SetTextureIsVideo(isVideo) {
    gstate_c.textureIsVideo = isVideo
  }

  function gstate_SetTextureIsFramebuffer(isFramebuffer) {
    // Always dirty if it's a framebuffer, since the uniform depends both on the
    // specified texture size and the bound one.
    if (gstate_c.textureIsFramebuffer !== isFramebuffer) {
      gstate_c.textureIsFramebuffer = isFramebuffer
      gstate_c.dirty |= DIRTY_UVSCALEOFFSET
    } else if (isFramebuffer) {
      gstate_c.dirty |= DIRTY_UVSCALEOFFSET
    }
  }

  function gstate_SetUseFlags(newFlags) {
    if (newFlags !== gstate_c.useFlags) {
      if (gstate_c.useFlags !== 0 && newFlags !== 0) {
        gstate_c.useFlagsChanged = true
      }
      gstate_c.useFlags = newFlags
    }
    return gstate_c.useFlagsChanged
  }

  function gstate_SetCurRTOffset(xoff, yoff) {
    if (xoff !== gstate_c.curRTOffsetX || yoff !== gstate_c.curRTOffsetY) {
      gstate_c.curRTOffsetX = xoff
      gstate_c.curRTOffsetY = yoff
      gstate_c.dirty |= DIRTY_VIEWPORTSCISSOR_STATE | DIRTY_FRAMEBUFFER_DIM
    }
  }

  function gstate_SetShaderDepal(mode, texFormat) {
    texFormat = texFormat || 0
    if (
      mode !== gstate_c.shaderDepalMode ||
      (mode !== ShaderDepalMode_OFF &&
        texFormat !== gstate_c.depalTextureFormat)
    ) {
      gstate_c.shaderDepalMode = mode
      gstate_c.depalTextureFormat = texFormat
      // The filtering in the depal uniform depends on the format.
      gstate_c.dirty |= DIRTY_FRAGMENTSHADER_STATE | DIRTY_DEPAL
    }
  }

  function gstate_getRelativeAddress(data) {
    // base, 0x10
    return (
      (gstate_c.offsetAddr + (((gstate[0x10] & 0x000f0000) << 8) | data)) &
      0x0fffffff
    )
  }

  // GPUState.cpp. The commands in the context of 512 words, as [start, end].
  var gstate_contextCmdRanges = [
    [0x00, 0x02],
    [0x10, 0x10],
    [0x12, 0x28],
    [0x2c, 0x33],
    [0x36, 0x38],
    [0x42, 0x4d],
    [0x50, 0x51],
    [0x53, 0x58],
    [0x5b, 0xb5],
    [0xb8, 0xc3],
    [0xc5, 0xd0],
    [0xd2, 0xe9],
    [0xeb, 0xec],
    [0xee, 0xee],
    [0xf0, 0xf6],
    [0xf8, 0xf9],
  ]

  // cmds is the address where the next word goes. Returns that after the matrix.
  function gstate_SaveMatrix(cmds, type, sz, numcmd, datacmd) {
    var i
    Memory_Write_U32(numcmd << 24, cmds)
    cmds += 4
    // This saves the CPU-visible values, not the actual used ones, which may
    // differ. Note that Restore overwrites both values.
    if (type === GE_MTX_BONE0) {
      for (i = 0; i < 8; ++i) {
        gpu_GetMatrix24(GE_MTX_BONE0 + i, cmds + i * 48, datacmd << 24)
      }
    } else {
      gpu_GetMatrix24(type, cmds, datacmd << 24)
    }
    return cmds + sz * 4
  }

  function gstate_LoadMatrix(cmds, mtx, sz) {
    var i
    // Skip the reset.
    cmds += 4
    for (i = 0; i < sz; ++i) {
      mtx[i] = Memory_Read_U32(cmds) << 8
      cmds += 4
    }
    return cmds
  }

  function gstate_Reset() {
    var i
    for (i = 0; i < 256; i++) {
      gstate[i] = i << 24
    }
    fillArray(gstate_matrices, 0)
    gstate_Dirty(
      DIRTY_WORLD_VIEW_PROJ_MATRIX | DIRTY_VIEW_PROJ_MATRIX | DIRTY_CULL_MATRIX
    )
  }

  // ptr: the address of the 512 words of the context.
  function gstate_Save(ptr) {
    var cmds
    var i
    var n
    // Not sure what the first 10 values are, exactly, but these seem right.
    Memory_Write_U32(gstate_c.vertexAddr, ptr + 20)
    Memory_Write_U32(gstate_c.indexAddr, ptr + 24)
    Memory_Write_U32(gstate_c.offsetAddr, ptr + 28)
    // Command values start 17 ints in.
    cmds = ptr + 68
    for (i = 0; i < gstate_contextCmdRanges.length; ++i) {
      for (
        n = gstate_contextCmdRanges[i][0];
        n <= gstate_contextCmdRanges[i][1];
        ++n
      ) {
        Memory_Write_U32(gstate[n], cmds)
        cmds += 4
      }
    }
    cmds = gstate_SaveMatrix(cmds, GE_MTX_BONE0, 96, 0x2a, 0x2b)
    cmds = gstate_SaveMatrix(cmds, GE_MTX_WORLD, 12, 0x3a, 0x3b)
    cmds = gstate_SaveMatrix(cmds, GE_MTX_VIEW, 12, 0x3c, 0x3d)
    cmds = gstate_SaveMatrix(cmds, GE_MTX_PROJECTION, 16, 0x3e, 0x3f)
    cmds = gstate_SaveMatrix(cmds, GE_MTX_TEXGEN, 12, 0x40, 0x41)
    Memory_Write_U32(gstate[0x2a] & 0xff00007f, cmds)
    Memory_Write_U32(gstate[0x3a] & 0xff00000f, cmds + 4)
    Memory_Write_U32(gstate[0x3c] & 0xff00000f, cmds + 8)
    Memory_Write_U32(gstate[0x3e] & 0xff00000f, cmds + 12)
    Memory_Write_U32(gstate[0x40] & 0xff00000f, cmds + 16)
    Memory_Write_U32(GE_CMD_END << 24, cmds + 20)
  }

  function gstate_FastLoadBoneMatrix(addr) {
    var src = Memory_Offset(addr) >> 2
    var num = gstate[0x2a] // boneMatrixNumber
    var dst = num & 0x7f
    var i
    for (i = 0; i < 12; i++) {
      gstate_boneMatrixI[dst + i] = HEAP32[src + i] << 8
    }
    gstate[0x2a] = 0x2a000000 | ((num + 12) & 0x00ffffff)
  }

  function gstate_Restore(ptr) {
    var cmds
    var i
    var n
    gstate_c.vertexAddr = Memory_Read_U32(ptr + 20)
    gstate_c.indexAddr = Memory_Read_U32(ptr + 24)
    gstate_c.offsetAddr = Memory_Read_U32(ptr + 28)
    cmds = ptr + 68
    for (i = 0; i < gstate_contextCmdRanges.length; ++i) {
      for (
        n = gstate_contextCmdRanges[i][0];
        n <= gstate_contextCmdRanges[i][1];
        ++n
      ) {
        gstate[n] = Memory_Read_U32(cmds)
        cmds += 4
      }
    }
    cmds = gstate_LoadMatrix(cmds, gstate_boneMatrixI, 96)
    cmds = gstate_LoadMatrix(cmds, gstate_worldMatrixI, 12)
    cmds = gstate_LoadMatrix(cmds, gstate_viewMatrixI, 12)
    cmds = gstate_LoadMatrix(cmds, gstate_projMatrixI, 16)
    cmds = gstate_LoadMatrix(cmds, gstate_tgenMatrixI, 12)
    gstate[0x2a] = Memory_Read_U32(cmds) & 0xff00007f
    gstate[0x3a] = Memory_Read_U32(cmds + 4) & 0xff00000f
    gstate[0x3c] = Memory_Read_U32(cmds + 8) & 0xff00000f
    gstate[0x3e] = Memory_Read_U32(cmds + 12) & 0xff00000f
    gstate[0x40] = Memory_Read_U32(cmds + 16) & 0xff00000f
    gpu_ResetMatrices()
    gstate_Dirty(
      DIRTY_WORLD_VIEW_PROJ_MATRIX | DIRTY_VIEW_PROJ_MATRIX | DIRTY_CULL_MATRIX
    )
  }

  // JS: there are no camera hacks (field of view, offsets), so these are always
  // the matrices of the game.
  function GetRenderProjMatrix() {
    return gstate_projMatrix
  }

  function GetRenderViewMatrix() {
    return gstate_viewMatrix
  }

  // Math3D.h. The vectors and matrices are typed arrays. The out of a function
  // may not be one of its inputs, except in Matrix4ByMatrix4.
  function Vec3ByMatrix43(vecOut, v, m) {
    vecOut[0] = v[0] * m[0] + v[1] * m[3] + v[2] * m[6] + m[9]
    vecOut[1] = v[0] * m[1] + v[1] * m[4] + v[2] * m[7] + m[10]
    vecOut[2] = v[0] * m[2] + v[1] * m[5] + v[2] * m[8] + m[11]
  }

  function Vec3ByMatrix44(vecOut, v, m) {
    vecOut[0] = v[0] * m[0] + v[1] * m[4] + v[2] * m[8] + m[12]
    vecOut[1] = v[0] * m[1] + v[1] * m[5] + v[2] * m[9] + m[13]
    vecOut[2] = v[0] * m[2] + v[1] * m[6] + v[2] * m[10] + m[14]
    vecOut[3] = v[0] * m[3] + v[1] * m[7] + v[2] * m[11] + m[15]
  }

  function Norm3ByMatrix43(vecOut, v, m) {
    vecOut[0] = v[0] * m[0] + v[1] * m[3] + v[2] * m[6]
    vecOut[1] = v[0] * m[1] + v[1] * m[4] + v[2] * m[7]
    vecOut[2] = v[0] * m[2] + v[1] * m[5] + v[2] * m[8]
  }

  var math3d_tmp = new Float32Array(16)

  // First a, then b.
  function Matrix4ByMatrix4(out, a, b) {
    var t = math3d_tmp
    var i
    var a0
    var a1
    var a2
    var a3
    for (i = 0; i < 16; i += 4) {
      a0 = a[i]
      a1 = a[i + 1]
      a2 = a[i + 2]
      a3 = a[i + 3]
      t[i] = a0 * b[0] + a1 * b[4] + a2 * b[8] + a3 * b[12]
      t[i + 1] = a0 * b[1] + a1 * b[5] + a2 * b[9] + a3 * b[13]
      t[i + 2] = a0 * b[2] + a1 * b[6] + a2 * b[10] + a3 * b[14]
      t[i + 3] = a0 * b[3] + a1 * b[7] + a2 * b[11] + a3 * b[15]
    }
    out.set(t)
  }

  function ConvertMatrix4x3To4x4(m4x4, m4x3) {
    m4x4[0] = m4x3[0]
    m4x4[1] = m4x3[1]
    m4x4[2] = m4x3[2]
    m4x4[3] = 0
    m4x4[4] = m4x3[3]
    m4x4[5] = m4x3[4]
    m4x4[6] = m4x3[5]
    m4x4[7] = 0
    m4x4[8] = m4x3[6]
    m4x4[9] = m4x3[7]
    m4x4[10] = m4x3[8]
    m4x4[11] = 0
    m4x4[12] = m4x3[9]
    m4x4[13] = m4x3[10]
    m4x4[14] = m4x3[11]
    m4x4[15] = 1
  }

  function ConvertMatrix4x3To4x4Transposed(m4x4, m4x3) {
    ConvertMatrix4x3To3x4Transposed(m4x4, m4x3)
    m4x4[12] = 0
    m4x4[13] = 0
    m4x4[14] = 0
    m4x4[15] = 1
  }

  function ConvertMatrix4x3To3x4Transposed(m3x4, m4x3) {
    m3x4[0] = m4x3[0]
    m3x4[1] = m4x3[3]
    m3x4[2] = m4x3[6]
    m3x4[3] = m4x3[9]
    m3x4[4] = m4x3[1]
    m3x4[5] = m4x3[4]
    m3x4[6] = m4x3[7]
    m3x4[7] = m4x3[10]
    m3x4[8] = m4x3[2]
    m3x4[9] = m4x3[5]
    m3x4[10] = m4x3[8]
    m3x4[11] = m4x3[11]
  }

  // The length before it. NormalizeOr001 makes a zero vector 0, 0, 1.
  function Vec3Normalize(v) {
    var len = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
    v[0] /= len
    v[1] /= len
    v[2] /= len
    return len
  }

  function Vec3NormalizeOr001(v) {
    var len = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
    if (len === 0) {
      v[2] = 1
    } else {
      v[0] /= len
      v[1] /= len
      v[2] /= len
    }
    return len
  }
