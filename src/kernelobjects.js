  // Core/HLE/sceKernel.h: KernelObjectPool. An object has type (its TMID) and
  // name, and gets its uid here. Get returns null when the uid is not of that
  // type: the caller returns the error of the type (SCE_KERNEL_ERROR_UNKNOWN_*).
  var SCE_KERNEL_TMID_Thread = 1
  var SCE_KERNEL_TMID_Semaphore = 2
  var SCE_KERNEL_TMID_EventFlag = 3
  var SCE_KERNEL_TMID_Mbox = 4
  var SCE_KERNEL_TMID_Vpl = 5
  var SCE_KERNEL_TMID_Fpl = 6
  var SCE_KERNEL_TMID_Mpipe = 7
  var SCE_KERNEL_TMID_Callback = 8
  var SCE_KERNEL_TMID_ThreadEventHandler = 9
  var SCE_KERNEL_TMID_Alarm = 10
  var SCE_KERNEL_TMID_VTimer = 11
  var SCE_KERNEL_TMID_Mutex = 12
  var SCE_KERNEL_TMID_LwMutex = 13
  var SCE_KERNEL_TMID_Tlspl = 14
  var SCE_KERNEL_TMID_SleepThread = 64
  var SCE_KERNEL_TMID_DelayThread = 65
  var SCE_KERNEL_TMID_SuspendThread = 66
  var SCE_KERNEL_TMID_DormantThread = 67
  var PPSSPP_KERNEL_TMID_Module = 0x100001
  var PPSSPP_KERNEL_TMID_PMB = 0x100002
  var PPSSPP_KERNEL_TMID_File = 0x100003
  var PPSSPP_KERNEL_TMID_DirList = 0x100004
  var PPSSPP_KERNEL_TMID_Heap = 0x100005

  var KERNELOBJECT_MAX_NAME_LENGTH = 31

  var kernelObjects = {
    maxCount: 4096,
    handleOffset: 0x100,
    initialNextID: 0x10,
    pool: [],
    nextID: 0x10,

    Clear: function () {
      this.pool = []
      this.nextID = this.initialNextID
    },

    // Returns the uid, or 0 when the pool is full.
    Create: function (obj, rangeBottom, rangeTop) {
      var bottom = rangeBottom === undefined ? this.initialNextID : rangeBottom
      var top = rangeTop === undefined ? this.maxCount : rangeTop
      var i
      top = Math.min(top, this.maxCount)
      if (this.nextID >= bottom && this.nextID < top) {
        bottom = this.nextID++
      }
      for (i = bottom; i < top; i++) {
        if (!this.pool[i]) {
          this.pool[i] = obj
          obj.uid = i + this.handleOffset
          return obj.uid
        }
      }
      return 0
    },

    IsValid: function (uid) {
      return !!this.pool[uid - this.handleOffset]
    },

    Get: function (uid, type) {
      var obj = this.pool[uid - this.handleOffset]
      return obj && obj.type === type ? obj : null
    },

    GetAny: function (uid) {
      return this.pool[uid - this.handleOffset] || null
    },

    // Returns whether it was there.
    Destroy: function (uid, type) {
      if (!this.Get(uid, type)) {
        return false
      }
      this.pool[uid - this.handleOffset] = undefined
      return true
    },

    // func(obj) for each object of the type, until it returns false.
    Iterate: function (type, func) {
      var i
      for (i = 0; i < this.pool.length; i++) {
        if (this.pool[i] && this.pool[i].type === type) {
          if (func(this.pool[i]) === false) {
            return
          }
        }
      }
    },
  }
