  // Core/HLE/sceRtc.cpp: the clock and the dates.
  //
  // JS: a tick is a 64-bit count of microseconds since the year 1, which passes
  // 2^53 in 286: a Number loses the last ones. So the ticks here are pairs
  // { lo, hi } of unsigned words, and the arithmetic is that of u64.
  var RTC_MAGIC_SECONDS = 62135596800 // from January 1, 0001 to 1970
  var RTC_FILETIME_SECONDS = 50491123200 // from January 1, 0001 to 1601
  // The last moment the clock was adjusted: some games may not like that it was
  // in the past hour, so it is a fixed date.
  var RTC_LAST_ADJUSTED_SECONDS = RTC_MAGIC_SECONDS + 41 * 365 * 24 * 3600
  // It seems related to the battery or the date it was made.
  var RTC_LAST_REINCARNATED_SECONDS = RTC_MAGIC_SECONDS + 40 * 365 * 24 * 3600

  var PSP_TIME_INVALID_YEAR = -1
  var PSP_TIME_INVALID_MONTH = -2
  var PSP_TIME_INVALID_DAY = -3
  var PSP_TIME_INVALID_HOUR = -4
  var PSP_TIME_INVALID_MINUTES = -5
  var PSP_TIME_INVALID_SECONDS = -6
  var PSP_TIME_INVALID_MICROSECONDS = -7

  var RTC_MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")
  var RTC_DAYS = "Sun Mon Tue Wed Thu Fri Sat".split(" ")
  var SCEPSPDATETIME_SIZE = 16

  // Everything is relative to this: the seconds of 1970 at the start.
  var rtc_baseTime = 0

  // ----------------------------------------------------- u64 as { lo, hi }

  // lo and hi are whole Numbers of any size and sign: modulo 2^64.
  function rtc_u64(lo, hi) {
    var carry = Math.floor(lo / 4294967296)
    hi += carry
    return {
      lo: lo - carry * 4294967296,
      hi: hi - Math.floor(hi / 4294967296) * 4294967296,
    }
  }

  // sec * 1000000 + us. Exact for any sec up to 2^53.
  function rtc_fromSeconds(sec, us) {
    var sh = Math.floor(sec / 4294967296)
    return rtc_u64((sec - sh * 4294967296) * 1000000 + us, sh * 1000000)
  }

  function rtc_add(a, b) {
    return rtc_u64(a.lo + b.lo, a.hi + b.hi)
  }

  function rtc_sub(a, b) {
    return rtc_u64(a.lo - b.lo, a.hi - b.hi)
  }

  // n up to 1000000
  function rtc_mul(a, n) {
    return rtc_u64(a.lo * n, a.hi * n)
  }

  // { quot, rem }, with quot a pair. n up to 1000000.
  function rtc_div(a, n) {
    var hiRem = a.hi % n
    var low = hiRem * 4294967296 + a.lo
    var rem = low % n
    return { quot: rtc_u64((low - rem) / n, (a.hi - hiRem) / n), rem: rem }
  }

  function rtc_compare(a, b) {
    if (a.hi !== b.hi) {
      return a.hi > b.hi ? 1 : -1
    }
    return a.lo === b.lo ? 0 : a.lo > b.lo ? 1 : -1
  }

  function rtc_read(address) {
    return {
      lo: Memory_Read_U32(address) >>> 0,
      hi: Memory_Read_U32(address + 4) >>> 0,
    }
  }

  function rtc_write(a, address) {
    Memory_Write_U32(a.lo, address)
    Memory_Write_U32(a.hi, address + 4)
  }

  // The 64-bit argument in a2 and a3, which hle.js gives as a Number.
  function rtc_argument64() {
    return { lo: R[MIPS_REG_A2] >>> 0, hi: R[MIPS_REG_A3] >>> 0 }
  }

  function rtc_isValidTick(address) {
    return (address & 3) === 0 && Memory_IsValidRange(address, 8)
  }

  // ----------------------------------------------------------------- dates

  // ScePspDateTime: year, month, day, hour, minute, second (s16), microsecond
  // (u32).
  function rtc_s16(v) {
    return (v << 16) >> 16
  }

  function rtc_readDate(address) {
    return {
      year: rtc_s16(Memory_Read_U16(address)),
      month: rtc_s16(Memory_Read_U16(address + 2)),
      day: rtc_s16(Memory_Read_U16(address + 4)),
      hour: rtc_s16(Memory_Read_U16(address + 6)),
      minute: rtc_s16(Memory_Read_U16(address + 8)),
      second: rtc_s16(Memory_Read_U16(address + 10)),
      microsecond: Memory_Read_U32(address + 12) >>> 0,
    }
  }

  function rtc_writeDate(t, address) {
    Memory_Write_U16(t.year, address)
    Memory_Write_U16(t.month, address + 2)
    Memory_Write_U16(t.day, address + 4)
    Memory_Write_U16(t.hour, address + 6)
    Memory_Write_U16(t.minute, address + 8)
    Memory_Write_U16(t.second, address + 10)
    Memory_Write_U32(t.microsecond, address + 12)
  }

  function rtc_isValidDate(address) {
    return Memory_IsValidRange(address, SCEPSPDATETIME_SIZE)
  }

  function rtc_currentTick() {
    var us = CoreTiming_GetGlobalTimeUs()
    var micro = us % 1000000
    return rtc_fromSeconds(
      RTC_MAGIC_SECONDS + rtc_baseTime + (us - micro) / 1000000,
      micro
    )
  }

  // As a Number, which is only right to 8 microseconds.
  function __RtcGetCurrentTick() {
    var t = rtc_currentTick()
    return t.hi * 4294967296 + t.lo
  }

  function __RtcInit() {
    // The only time that the clock of the computer is read: the rest is
    // relative to it, in emulated time.
    rtc_baseTime = Math.floor(new Date().getTime() / 1000)
  }

  // Fills (or makes) { tv_sec, tv_usec }.
  function __RtcTimeOfDay(tv) {
    var us = CoreTiming_GetGlobalTimeUs()
    tv = tv || {}
    tv.tv_usec = us % 1000000
    tv.tv_sec = rtc_baseTime + (us - tv.tv_usec) / 1000000
    return tv
  }

  function RtcBaseTime() {
    return rtc_baseTime
  }

  function RtcSetBaseTime(seconds) {
    rtc_baseTime = seconds
  }

  // Based on http://howardhinnant.github.io/date_algorithms.html. m and d are
  // u32: some games give months and days out of range.
  function rtc_daysFromCivil(y, m, d) {
    var era
    var yoe
    var doy
    var doe
    m = m >>> 0
    if (m <= 2) {
      y -= 1
    }
    era = Math.floor(y / 400)
    yoe = y - era * 400
    doy =
      (Math.floor(((153 * (m > 2 ? m - 3 : m + 9) + 2) % 4294967296) / 5) +
        d -
        1) >>>
      0
    doe =
      (yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy) >>> 0
    return era * 146097 + doe - 719468
  }

  // Fills year, month and day of t.
  function rtc_civilFromDays(z, t) {
    var era
    var doe
    var yoe
    var doy
    var mp
    z += 719468
    era = Math.floor(z / 146097)
    doe = z - era * 146097
    yoe = Math.floor(
      (doe -
        Math.floor(doe / 1460) +
        Math.floor(doe / 36524) -
        Math.floor(doe / 146096)) /
        365
    )
    doy =
      doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100))
    mp = Math.floor((5 * doy + 2) / 153)
    t.day = doy - Math.floor((153 * mp + 2) / 5) + 1
    t.month = mp < 10 ? mp + 3 : mp - 9
    t.year = rtc_s16(yoe + era * 400 + (t.month <= 2 ? 1 : 0))
  }

  function __RtcTicksToPspTime(ticks) {
    var parts = rtc_div(ticks, 1000000)
    var sec = parts.quot.hi * 4294967296 + parts.quot.lo // whole seconds
    var ofDay = sec % 86400
    var t = {}
    rtc_civilFromDays((sec - ofDay) / 86400 - RTC_MAGIC_SECONDS / 86400, t)
    t.hour = Math.floor(ofDay / 3600)
    t.minute = Math.floor(ofDay / 60) % 60
    t.second = ofDay % 60
    t.microsecond = parts.rem
    return t
  }

  function __RtcPspTimeToTicks(pt) {
    var days = rtc_daysFromCivil(pt.year, pt.month, pt.day)
    return rtc_fromSeconds(
      RTC_MAGIC_SECONDS +
        pt.second +
        60 * (pt.minute + 60 * (pt.hour + 24 * days)),
      pt.microsecond
    )
  }

  function __RtcValidatePspTime(t) {
    return t.year > 0 && t.year <= 9999
  }

  // The date of some seconds of 1970, in UTC.
  function rtc_dateFromSeconds(sec, microsecond) {
    var d = new Date(sec * 1000)
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      second: d.getUTCSeconds(),
      microsecond: microsecond,
    }
  }

  // The seconds that the local time was ahead of UTC in 1970 (PPSSPP takes the
  // offset of that date).
  function rtc_localOffset() {
    return -new Date(0).getTimezoneOffset() * 60
  }

  function sceRtcGetTickResolution() {
    return 1000000
  }

  function sceRtcGetCurrentTick(tickPtr) {
    if (rtc_isValidTick(tickPtr)) {
      rtc_write(rtc_currentTick(), tickPtr)
    }
    hleEatCycles(300)
    hleReSchedule("rtc current tick")
    return 0
  }

  // JS: it writes v0 and v1 itself, since a Number has not all the bits.
  function sceRtcGetAccumulativeTime() {
    var t = rtc_currentTick()
    hleEatCycles(300)
    hleReSchedule("rtc accumulative time")
    R[MIPS_REG_V0] = t.lo
    R[MIPS_REG_V1] = t.hi
  }

  // tz in minutes
  function sceRtcGetCurrentClock(pspTimePtr, tz) {
    var tv = __RtcTimeOfDay()
    if (rtc_isValidDate(pspTimePtr)) {
      rtc_writeDate(
        rtc_dateFromSeconds(tv.tv_sec + tz * 60, tv.tv_usec),
        pspTimePtr
      )
    }
    hleEatCycles(1900)
    hleReSchedule("rtc current clock")
    return 0
  }

  // The clock of the PSP in local time: the object of a ScePspDateTime.
  function __RtcGetCurrentLocalTime() {
    var tv = __RtcTimeOfDay()
    var d = new Date(tv.tv_sec * 1000)
    return {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
      hour: d.getHours(),
      minute: d.getMinutes(),
      second: d.getSeconds(),
      microsecond: tv.tv_usec,
    }
  }

  function sceRtcGetCurrentClockLocalTime(pspTimePtr) {
    if (rtc_isValidDate(pspTimePtr)) {
      rtc_writeDate(__RtcGetCurrentLocalTime(), pspTimePtr)
    }
    hleEatCycles(2000)
    hleReSchedule("rtc current clock local")
    return 0
  }

  function sceRtcSetTick(pspTimePtr, tickPtr) {
    if (rtc_isValidDate(pspTimePtr) && Memory_IsValidRange(tickPtr, 8)) {
      rtc_writeDate(__RtcTicksToPspTime(rtc_read(tickPtr)), pspTimePtr)
    }
    return 0
  }

  function sceRtcGetTick(pspTimePtr, tickPtr) {
    var pt
    if (!rtc_isValidDate(pspTimePtr) || !Memory_IsValidRange(tickPtr, 8)) {
      return 0
    }
    pt = rtc_readDate(pspTimePtr)
    if (!__RtcValidatePspTime(pt)) {
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }
    rtc_write(__RtcPspTimeToTicks(pt), tickPtr)
    return 0
  }

  function sceRtcGetDayOfWeek(year, month, day) {
    var restMonth
    if (month === 0) {
      // Month 0 works as August.
      month = 8
    }
    if (month > 12) {
      // After month 12, the months have 31/31/30/31/30 days and repeat.
      restMonth = month - 12
      day += Math.floor(restMonth / 5) * (31 * 3 + 30 * 2)
      day += [0, 31, 31 * 2, 31 * 2 + 30, 31 * 3 + 30][restMonth % 5]
      month = 12
    }
    return ((rtc_daysFromCivil(year, month, day >>> 0) % 7) + 11) % 7
  }

  function __RtcIsLeapYear(year) {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  }

  function __RtcDaysInMonth(year, month) {
    if (month === 4 || month === 6 || month === 9 || month === 11) {
      return 30
    }
    if (month === 2) {
      return __RtcIsLeapYear(year) ? 29 : 28
    }
    return 31
  }

  function sceRtcGetDaysInMonth(year, month) {
    if (year === 0 || month === 0 || month > 12) {
      return SCE_KERNEL_ERROR_INVALID_ARGUMENT
    }
    return __RtcDaysInMonth(year, month)
  }

  function sceRtcIsLeapYear(year) {
    return __RtcIsLeapYear(year) ? 1 : 0
  }

  function rtc_convertLocal(srcPtr, destPtr, seconds) {
    if (!Memory_IsValidRange(srcPtr, 8) || !Memory_IsValidRange(destPtr, 8)) {
      return 1
    }
    rtc_write(rtc_add(rtc_read(srcPtr), rtc_fromSeconds(seconds, 0)), destPtr)
    return 0
  }

  function sceRtcConvertLocalTimeToUTC(tickLocalPtr, tickUTCPtr) {
    return rtc_convertLocal(tickLocalPtr, tickUTCPtr, -rtc_localOffset())
  }

  function sceRtcConvertUtcToLocalTime(tickUTCPtr, tickLocalPtr) {
    return rtc_convertLocal(tickUTCPtr, tickLocalPtr, rtc_localOffset())
  }

  function sceRtcCheckValid(datePtr) {
    var pt
    if (!rtc_isValidDate(datePtr)) {
      return -1
    }
    pt = rtc_readDate(datePtr)
    if (pt.year < 1 || pt.year > 9999) {
      return PSP_TIME_INVALID_YEAR
    }
    if (pt.month < 1 || pt.month > 12) {
      return PSP_TIME_INVALID_MONTH
    }
    if (pt.day < 1 || pt.day > __RtcDaysInMonth(pt.year, pt.month)) {
      return PSP_TIME_INVALID_DAY
    }
    if (pt.hour < 0 || pt.hour > 23) {
      return PSP_TIME_INVALID_HOUR
    }
    if (pt.minute < 0 || pt.minute > 59) {
      return PSP_TIME_INVALID_MINUTES
    }
    if (pt.second < 0 || pt.second > 59) {
      return PSP_TIME_INVALID_SECONDS
    }
    if (pt.microsecond >= 1000000) {
      return PSP_TIME_INVALID_MICROSECONDS
    }
    return 0
  }

  function sceRtcSetTime_t(datePtr, time) {
    if (!rtc_isValidDate(datePtr)) {
      return 1
    }
    rtc_writeDate(
      __RtcTicksToPspTime(rtc_fromSeconds(time + RTC_MAGIC_SECONDS, 0)),
      datePtr
    )
    return 0
  }

  function sceRtcSetTime64_t(datePtr) {
    if (!rtc_isValidDate(datePtr)) {
      return 1
    }
    rtc_writeDate(
      __RtcTicksToPspTime(
        rtc_add(
          rtc_mul(rtc_argument64(), 1000000),
          rtc_fromSeconds(RTC_MAGIC_SECONDS, 0)
        )
      ),
      datePtr
    )
    return 0
  }

  // The seconds since 1970 of the date at an address, as a pair.
  function rtc_time64(datePtr) {
    return rtc_div(
      rtc_sub(
        __RtcPspTimeToTicks(rtc_readDate(datePtr)),
        rtc_fromSeconds(RTC_MAGIC_SECONDS, 0)
      ),
      1000000
    ).quot
  }

  function sceRtcGetTime_t(datePtr, timePtr) {
    if (!rtc_isValidDate(datePtr) || !Memory_IsValidRange(timePtr, 4)) {
      return 1
    }
    Memory_Write_U32(rtc_time64(datePtr).lo, timePtr)
    return 0
  }

  function sceRtcGetTime64_t(datePtr, timePtr) {
    if (!rtc_isValidDate(datePtr) || !Memory_IsValidRange(timePtr, 8)) {
      return 1
    }
    rtc_write(rtc_time64(datePtr), timePtr)
    return 0
  }

  function sceRtcSetDosTime(datePtr, dosTime) {
    var hms = dosTime & 0xffff
    var ymd = dosTime >>> 16
    if (!rtc_isValidDate(datePtr)) {
      return 1
    }
    rtc_writeDate(
      {
        year: 1980 + (ymd >> 9),
        month: (ymd >> 5) & 0xf,
        day: ymd & 0x1f,
        hour: hms >> 11,
        minute: (hms >> 5) & 0x3f,
        second: (hms << 1) & 0x3e,
        microsecond: 0,
      },
      datePtr
    )
    return 0
  }

  function sceRtcGetDosTime(datePtr, dosTime) {
    var t
    var ymd
    var hms
    if (!rtc_isValidDate(datePtr) || !Memory_IsValidRange(dosTime, 4)) {
      return -1
    }
    t = rtc_readDate(datePtr)
    if (t.year < 1980) {
      Memory_Write_U32(0, dosTime)
      return -1
    }
    if (t.year >= 2108) {
      Memory_Write_U32(0xff9fbf7d, dosTime)
      return -1
    }
    ymd =
      (((t.year - 1980) & 0x7f) << 9) | ((t.month & 0xf) << 5) | (t.day & 0x1f)
    hms =
      ((t.hour & 0x1f) << 11) | ((t.minute & 0x3f) << 5) | ((t.second >> 1) & 0x1f)
    Memory_Write_U32((ymd << 16) | hms, dosTime)
    return 0
  }

  function sceRtcSetWin32FileTime(datePtr) {
    if (!rtc_isValidDate(datePtr)) {
      return -1
    }
    rtc_writeDate(
      __RtcTicksToPspTime(
        rtc_add(
          rtc_div(rtc_argument64(), 10).quot,
          rtc_fromSeconds(RTC_FILETIME_SECONDS, 0)
        )
      ),
      datePtr
    )
    return 0
  }

  function sceRtcGetWin32FileTime(datePtr, win32TimePtr) {
    var pspTime
    var offset = rtc_fromSeconds(RTC_FILETIME_SECONDS, 0)
    var result
    if (!rtc_isValidDate(datePtr)) {
      return -1
    }
    if (!rtc_isValidTick(win32TimePtr)) {
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }
    pspTime = rtc_readDate(datePtr)
    result = __RtcPspTimeToTicks(pspTime)
    if (!__RtcValidatePspTime(pspTime) || rtc_compare(result, offset) < 0) {
      rtc_write(rtc_u64(0, 0), win32TimePtr)
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }
    rtc_write(rtc_mul(rtc_sub(result, offset), 10), win32TimePtr)
    return 0
  }

  function sceRtcCompareTick(tick1Ptr, tick2Ptr) {
    if (rtc_isValidTick(tick1Ptr) && rtc_isValidTick(tick2Ptr)) {
      return rtc_compare(rtc_read(tick1Ptr), rtc_read(tick2Ptr))
    }
    return 0
  }

  function rtc_tickAdd(destTickPtr, srcTickPtr, n) {
    if (rtc_isValidTick(destTickPtr) && rtc_isValidTick(srcTickPtr)) {
      rtc_write(rtc_add(rtc_read(srcTickPtr), n), destTickPtr)
    }
    return 0
  }

  function sceRtcTickAddTicks(destTickPtr, srcTickPtr) {
    return rtc_tickAdd(destTickPtr, srcTickPtr, rtc_argument64())
  }

  function sceRtcTickAddSeconds(destTickPtr, srcTickPtr) {
    return rtc_tickAdd(
      destTickPtr,
      srcTickPtr,
      rtc_mul(rtc_argument64(), 1000000)
    )
  }

  function sceRtcTickAddMinutes(destTickPtr, srcTickPtr) {
    return rtc_tickAdd(
      destTickPtr,
      srcTickPtr,
      rtc_mul(rtc_mul(rtc_argument64(), 60), 1000000)
    )
  }

  function sceRtcTickAddHours(destTickPtr, srcTickPtr, numHours) {
    return rtc_tickAdd(
      destTickPtr,
      srcTickPtr,
      rtc_fromSeconds(numHours * 3600, 0)
    )
  }

  function sceRtcTickAddDays(destTickPtr, srcTickPtr, numDays) {
    return rtc_tickAdd(
      destTickPtr,
      srcTickPtr,
      rtc_fromSeconds(numDays * 86400, 0)
    )
  }

  function sceRtcTickAddWeeks(destTickPtr, srcTickPtr, numWeeks) {
    return rtc_tickAdd(
      destTickPtr,
      srcTickPtr,
      rtc_fromSeconds(numWeeks * 7 * 86400, 0)
    )
  }

  function rtc_tickAddMonths(destTickPtr, srcTickPtr, years, months) {
    var pt
    if (!rtc_isValidTick(destTickPtr) || !rtc_isValidTick(srcTickPtr)) {
      return -1
    }
    pt = __RtcTicksToPspTime(rtc_read(srcTickPtr))
    pt.year = rtc_s16(pt.year + years)
    pt.month += months
    if (pt.month < 1) {
      pt.month += 12
      pt.year = rtc_s16(pt.year - 1)
    }
    if (pt.month > 12) {
      pt.month -= 12
      pt.year = rtc_s16(pt.year + 1)
    }
    if (__RtcValidatePspTime(pt)) {
      // It may have landed on a year that is not a leap year.
      if (pt.month === 2 && pt.day === 29 && !__RtcIsLeapYear(pt.year)) {
        pt.day = 28
      }
      rtc_write(__RtcPspTimeToTicks(pt), destTickPtr)
    }
    return 0
  }

  function sceRtcTickAddMonths(destTickPtr, srcTickPtr, numMonths) {
    return rtc_tickAddMonths(
      destTickPtr,
      srcTickPtr,
      (numMonths / 12) | 0,
      numMonths % 12
    )
  }

  function sceRtcTickAddYears(destTickPtr, srcTickPtr, numYears) {
    return rtc_tickAddMonths(destTickPtr, srcTickPtr, numYears, 0)
  }

  // { date, tzOffsetMinutes }, or null.
  function rtc_parseRFC3339(s) {
    var m =
      /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.(\d{0,6}))?(?:Z|([+-])(\d\d):(\d\d))$/.exec(
        s
      )
    if (!m) {
      return null
    }
    return {
      date: {
        year: Number(m[1]),
        month: Number(m[2]),
        day: Number(m[3]),
        hour: Number(m[4]),
        minute: Number(m[5]),
        second: Number(m[6]),
        microsecond: Number(((m[7] || "") + "000000").slice(0, 6)),
      },
      tzOffsetMinutes: m[8]
        ? (m[8] === "-" ? -1 : 1) * (Number(m[9]) * 60 + Number(m[10]))
        : 0,
    }
  }

  function rtc_parseRFC2822(s) {
    var m =
      /^[^ ,]*, (\d\d) ([A-Z][a-z][a-z]) (\d{4}) (\d\d):(\d\d):(\d\d) ([+-])(\d\d)(\d\d)$/.exec(
        s
      )
    if (!m || RTC_MONTHS.indexOf(m[2]) < 0) {
      return null
    }
    return {
      date: {
        year: Number(m[3]),
        month: RTC_MONTHS.indexOf(m[2]) + 1,
        day: Number(m[1]),
        hour: Number(m[4]),
        minute: Number(m[5]),
        second: Number(m[6]),
        microsecond: 0,
      },
      tzOffsetMinutes:
        (m[7] === "-" ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9])),
    }
  }

  function sceRtcParseDateTime(destTickPtr, dateStringPtr) {
    var s = Memory_GetString(dateStringPtr)
    var r
    if (!rtc_isValidTick(destTickPtr) || s === null) {
      return -1
    }
    r = rtc_parseRFC3339(s) || rtc_parseRFC2822(s)
    if (!r) {
      return -1
    }
    rtc_write(
      rtc_sub(
        __RtcPspTimeToTicks(r.date),
        rtc_fromSeconds(r.tzOffsetMinutes * 60, 0)
      ),
      destTickPtr
    )
    return 0
  }

  function sceRtcGetLastAdjustedTime(tickPtr) {
    if (rtc_isValidTick(tickPtr)) {
      rtc_write(rtc_fromSeconds(RTC_LAST_ADJUSTED_SECONDS, 0), tickPtr)
    }
    return 0
  }

  function sceRtcGetLastReincarnatedTime(tickPtr) {
    if (rtc_isValidTick(tickPtr)) {
      rtc_write(rtc_fromSeconds(RTC_LAST_REINCARNATED_SECONDS, 0), tickPtr)
    }
    return 0
  }

  // There is no alarm of the clock: it is never set and never fires.
  function sceRtcSetAlarmTick() {
    return 0
  }

  function sceRtcIsAlarmed() {
    return 0
  }

  function sceRtcGetAlarmTick(tickPtr) {
    if (Memory_IsValidRange(tickPtr, 8)) {
      rtc_write(rtc_u64(0, 0), tickPtr)
    }
    return 0
  }

  function rtc_pad(n, size) {
    var s = String(Math.abs(n))
    while (s.length + (n < 0 ? 1 : 0) < size) {
      s = "0" + s
    }
    return n < 0 ? "-" + s : s
  }

  // The date of a tick, moved tz minutes, in years from 1970 to 2369. The year
  // that is written is that of the tick.
  function rtc_formatDate(srcTickPtr, tz) {
    var pt = __RtcTicksToPspTime(rtc_read(srcTickPtr))
    var year = pt.year
    var d
    while (year < 1970) {
      year += 400
    }
    while (year >= 2370) {
      year -= 400
    }
    d = new Date(
      Date.UTC(year, pt.month - 1, pt.day, pt.hour, pt.minute, pt.second) +
        tz * 60000
    )
    return {
      weekday: RTC_DAYS[d.getUTCDay()],
      day: rtc_pad(d.getUTCDate(), 2),
      month: d.getUTCMonth(),
      year: rtc_pad(pt.year, 4),
      time:
        rtc_pad(d.getUTCHours(), 2) +
        ":" +
        rtc_pad(d.getUTCMinutes(), 2) +
        ":" +
        rtc_pad(d.getUTCSeconds(), 2),
    }
  }

  function rtc_formatZone(tz, separator) {
    var a = Math.abs(tz)
    return (
      (tz < 0 ? "-" : "+") +
      rtc_pad(Math.floor(a / 60), 2) +
      separator +
      rtc_pad(a % 60, 2)
    )
  }

  // At most 31 characters and the 0, and nothing after it.
  function rtc_writeText(outPtr, s) {
    Memory_WriteString(outPtr, s.slice(0, 31))
  }

  function sceRtcFormatRFC2822(outPtr, srcTickPtr, tz) {
    var d
    if (!Memory_IsValidRange(outPtr, 32) || !rtc_isValidTick(srcTickPtr)) {
      return -1
    }
    d = rtc_formatDate(srcTickPtr, tz)
    rtc_writeText(
      outPtr,
      d.weekday + ", " + d.day + " " + RTC_MONTHS[d.month] + " " + d.year +
        " " + d.time + " " + rtc_formatZone(tz, "")
    )
    return 0
  }

  function sceRtcFormatRFC2822LocalTime(outPtr, srcTickPtr) {
    return sceRtcFormatRFC2822(outPtr, srcTickPtr, (rtc_localOffset() / 60) | 0)
  }

  function sceRtcFormatRFC3339(outPtr, srcTickPtr, tz) {
    var d
    if (!Memory_IsValidRange(outPtr, 32) || !rtc_isValidTick(srcTickPtr)) {
      return -1
    }
    d = rtc_formatDate(srcTickPtr, tz)
    rtc_writeText(
      outPtr,
      d.year + "-" + rtc_pad(d.month + 1, 2) + "-" + d.day + "T" + d.time +
        ".00" + (tz === 0 ? "Z" : rtc_formatZone(tz, ":"))
    )
    return 0
  }

  function sceRtcFormatRFC3339LocalTime(outPtr, srcTickPtr) {
    return sceRtcFormatRFC3339(outPtr, srcTickPtr, (rtc_localOffset() / 60) | 0)
  }

  function Register_sceRtc() {
    RegisterHLEModule("sceRtc", [
      [0xc41c2853, sceRtcGetTickResolution, "sceRtcGetTickResolution", "x", ""],
      [0x3f7ad767, sceRtcGetCurrentTick, "sceRtcGetCurrentTick", "x", "x"],
      [0x011f03c1, sceRtcGetAccumulativeTime, "sceRtcGetAccumulativeTime", "v", ""],
      [0x029ca3b3, sceRtcGetAccumulativeTime, "sceRtcGetAccumlativeTime", "v", ""],
      [0x4cfa57b0, sceRtcGetCurrentClock, "sceRtcGetCurrentClock", "i", "xi"],
      [0xe7c27d1b, sceRtcGetCurrentClockLocalTime, "sceRtcGetCurrentClockLocalTime", "i", "x"],
      [0x34885e0d, sceRtcConvertUtcToLocalTime, "sceRtcConvertUtcToLocalTime", "i", "xx"],
      [0x779242a2, sceRtcConvertLocalTimeToUTC, "sceRtcConvertLocalTimeToUTC", "i", "xx"],
      [0x42307a17, sceRtcIsLeapYear, "sceRtcIsLeapYear", "x", "x"],
      [0x05ef322c, sceRtcGetDaysInMonth, "sceRtcGetDaysInMonth", "x", "xx"],
      [0x57726bc1, sceRtcGetDayOfWeek, "sceRtcGetDayOfWeek", "x", "xxx"],
      [0x4b1b5e82, sceRtcCheckValid, "sceRtcCheckValid", "i", "x"],
      [0x3a807cc8, sceRtcSetTime_t, "sceRtcSetTime_t", "i", "xx"],
      [0x27c4594c, sceRtcGetTime_t, "sceRtcGetTime_t", "i", "xp"],
      [0xf006f264, sceRtcSetDosTime, "sceRtcSetDosTime", "i", "xx"],
      [0x36075567, sceRtcGetDosTime, "sceRtcGetDosTime", "i", "xp"],
      [0x7ace4c04, sceRtcSetWin32FileTime, "sceRtcSetWin32FileTime", "i", "xX"],
      [0xcf561893, sceRtcGetWin32FileTime, "sceRtcGetWin32FileTime", "i", "xx"],
      [0x7ed29e40, sceRtcSetTick, "sceRtcSetTick", "x", "xp"],
      [0x6ff40acc, sceRtcGetTick, "sceRtcGetTick", "i", "xp"],
      [0x9ed0ae87, sceRtcCompareTick, "sceRtcCompareTick", "i", "xx"],
      [0x44f45e05, sceRtcTickAddTicks, "sceRtcTickAddTicks", "i", "xxX"],
      [0x26d25a5d, sceRtcTickAddTicks, "sceRtcTickAddMicroseconds", "i", "xxX"],
      [0xf2a4afe5, sceRtcTickAddSeconds, "sceRtcTickAddSeconds", "i", "xxX"],
      [0xe6605bca, sceRtcTickAddMinutes, "sceRtcTickAddMinutes", "i", "xxX"],
      [0x26d7a24a, sceRtcTickAddHours, "sceRtcTickAddHours", "i", "xxi"],
      [0xe51b4b7a, sceRtcTickAddDays, "sceRtcTickAddDays", "i", "xxi"],
      [0xcf3a2ca8, sceRtcTickAddWeeks, "sceRtcTickAddWeeks", "i", "xxi"],
      [0xdbf74f1b, sceRtcTickAddMonths, "sceRtcTickAddMonths", "i", "xxi"],
      [0x42842c77, sceRtcTickAddYears, "sceRtcTickAddYears", "i", "xxi"],
      [0xc663b3b9, sceRtcFormatRFC2822, "sceRtcFormatRFC2822", "i", "xxi"],
      [0x7de6711b, sceRtcFormatRFC2822LocalTime, "sceRtcFormatRFC2822LocalTime", "i", "xx"],
      [0x0498fb3c, sceRtcFormatRFC3339, "sceRtcFormatRFC3339", "i", "xxi"],
      [0x27f98543, sceRtcFormatRFC3339LocalTime, "sceRtcFormatRFC3339LocalTime", "i", "xx"],
      [0xdfbc5f16, sceRtcParseDateTime, "sceRtcParseDateTime", "i", "xx"],
      [0x28e1e988, null, "sceRtcParseRFC3339", "", ""],
      [0xe1c93e47, sceRtcGetTime64_t, "sceRtcGetTime64_t", "i", "xp"],
      [0x1909c99b, sceRtcSetTime64_t, "sceRtcSetTime64_t", "i", "xX"],
      [0x62685e98, sceRtcGetLastAdjustedTime, "sceRtcGetLastAdjustedTime", "i", "x"],
      [0x203ceb0d, sceRtcGetLastReincarnatedTime, "sceRtcGetLastReincarnatedTime", "i", "x"],
      [0x7d1fbed3, sceRtcSetAlarmTick, "sceRtcSetAlarmTick", "i", "xx"],
      [0xf5fcc995, null, "sceRtcGetCurrentNetworkTick", "", ""],
      [0x81fcda34, sceRtcIsAlarmed, "sceRtcIsAlarmed", "i", ""],
      [0xfb3b18cd, null, "sceRtcRegisterCallback", "", ""],
      [0x6a676d2d, null, "sceRtcUnregisterCallback", "", ""],
      [0xc2ddbeb5, sceRtcGetAlarmTick, "sceRtcGetAlarmTick", "i", "x"],
    ])
  }

  // The kernel has the same function under a different id in each firmware.
  function Register_sceRtc_driver() {
    RegisterHLEModule("sceRtc_driver", [
      [0xe09880cf, sceRtcSetAlarmTick, "sceRtcSetAlarmTick", "i", "xx"],
      [0x54b9c589, sceRtcSetAlarmTick, "sceRtcSetAlarmTick", "i", "xx"], // 6.31 - 6.39
      [0x68aed59a, sceRtcSetAlarmTick, "sceRtcSetAlarmTick", "i", "xx"], // 6.00 - 6.20
      [0xadaf231f, sceRtcSetAlarmTick, "sceRtcSetAlarmTick", "i", "xx"], // 5.03 - 5.55
      [0x55ac1c23, sceRtcSetAlarmTick, "sceRtcSetAlarmTick", "i", "xx"], // 3.95 - 4.05
      [0x827bcb3f, sceRtcSetAlarmTick, "sceRtcSetAlarmTick", "i", "xx"], // 3.72 - 3.90
      [0x329e8e3a, sceRtcSetAlarmTick, "sceRtcSetAlarmTick", "i", "xx"], // 3.71
      [0x7d1fbed3, sceRtcSetAlarmTick, "sceRtcSetAlarmTick", "i", "xx"], // 2.71 - 3.51
    ])
  }
