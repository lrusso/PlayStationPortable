  // Core/Config.cpp: the settings, with the defaults of PPSSPP. There is no
  // settings screen and nothing is stored: embedPlayStationPortable (embed.js)
  // changes them before the start.
  var CPU_CORE_INTERPRETER = 0
  var CPU_CORE_JIT = 1
  var PSP_MODEL_FAT = 0
  var PSP_MODEL_SLIM = 1
  var IOTIMING_FAST = 0
  var IOTIMING_HOST = 1
  var IOTIMING_REALISTIC = 2
  var IOTIMING_UMDSLOWREALISTIC = 3

  var g_Config = {
    // CPU
    iCpuCore: CPU_CORE_JIT,
    iLockedCPUSpeed: 0,
    bFastMemory: true,
    bSkipDeadbeefFilling: false,
    // Graphics
    sRenderer: "auto", // "auto", "webgl2", "webgl1"
    iInternalResolution: 1,
    iTexFiltering: 1, // 1 auto, 2 nearest, 3 linear, 4 auto max quality
    iDisplayFilter: 1, // 1 linear, 2 nearest
    bDisplayStretch: true,
    iAnisotropyLevel: 4,
    iFrameSkip: 0,
    bAutoFrameSkip: false,
    bSkipBufferEffects: false,
    bHardwareTransform: true,
    bVSync: true,
    // Audio
    bEnableSound: true,
    iGameVolume: 100,
    iReverbVolume: 100,
    // System
    iPSPModel: PSP_MODEL_SLIM,
    iFirmwareVersion: 660,
    sNickName: "PPSSPP",
    iLanguage: 1,
    iTimeFormat: 0,
    iDateFormat: 0,
    iTimeZoneOffset: 0,
    bDayLightSavings: false,
    iButtonPreference: 1, // 0 circle, 1 cross
    iLockParentalLevel: 0,
    bEncryptSave: true,
    bMemStickInserted: true,
    iMemStickSizeGB: 16,
    iIOTimingMethod: 0, // IOTIMING_FAST
    fonts: {}, // name: ArrayBuffer, of flash0:/font (jpn0.pgf, kr0.pgf...)
    // Network: there is none
    bEnableWlan: false,
    sMACAddress: "12:34:56:78:9a:bc",
  }

  // Core/Compatibility.h: what PSP_CoreParameter().compat.flags() returns, the
  // flags of assets/compat.ini for the running game: g_CompatFlags.ClearToRAM.
  // One that is missing is false (undefined).
  var g_CompatFlags = {}

  // iLanguage as the PSP numbers them: 0 Japanese, 1 English, 2 French...
  function GetPSPLanguage() {
    return g_Config.iLanguage
  }
