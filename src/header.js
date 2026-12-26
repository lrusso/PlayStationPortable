//-----------------------------------------------------------------------------
//
// PlayStationPortable: PPSSPP ported to JavaScript (ES5)
//
// Copyright (c) 2012- PPSSPP Project (https://github.com/hrydgard/ppsspp).
// Parts come from FFmpeg (LGPL 2.1), libkirk (GPL 3 or later) and the PSPSDK
// (BSD). Each section names its source.
//
// This program is free software: you can redistribute it and/or modify it
// under the terms of the GNU General Public License as published by the Free
// Software Foundation, version 2.0 or later versions (see LICENSE.TXT).
//
// This file is made by tools/build.js from the files of src/, in the order of
// src/sections.json. Change those, not this one.
//
//-----------------------------------------------------------------------------

"use strict"

;(function () {
  // The port may only be used by its own page: stop here if this file was
  // loaded by a page of another origin (another web site). location.origin is
  // not used because in some browsers it is "null" for a page opened from disk.
  if (
    typeof document !== "undefined" &&
    document.currentScript &&
    document.currentScript.src.split("/").slice(0, 3).join("/") !==
      window.location.protocol + "//" + window.location.host
  ) {
    throw new Error("Error. This port cannot be used from a different origin.")
  }

  var globals = {
    window: typeof window !== "undefined" ? window : null,
    test: typeof PSP_TEST_HOOK !== "undefined" ? PSP_TEST_HOOK : null,
  }
