// Before first paint: the theme (light by default; 'dark' or 'system' when chosen in the user
// menu), so nothing flashes. A plain file, not inline, because the admin host's
// Content-Security-Policy allows only scripts from 'self' (RUNBOOK §6). Loaded without
// defer or async from <head>; the key and values must match @vento/ui/lib/theme.ts (a unit test
// reads this file).
;(() => {
  try {
    const root = document.documentElement
    const stored = localStorage.getItem('vento-theme')
    const dark =
      stored === 'dark' ||
      (stored === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
    if (dark) {
      root.classList.add('dark')
      root.style.colorScheme = 'dark'
    }
  } catch (_) {}
})()
