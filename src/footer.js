  // The tools of tools/ reach the names inside through this hook. A page has
  // no PSP_TEST_HOOK.
  if (globals.test) {
    globals.test(function (code) {
      return eval(code)
    })
  }
})()
