const isApple = /Mac|iPhone|iPad/.test(navigator.platform)

/** Writes `Mod-Alt-M` the way the person's keyboard does. */
export const keys = (shortcut: string): string =>
  isApple
    ? shortcut.replace('Mod', '⌘').replace('Alt', '⌥').replace('Shift', '⇧').replaceAll('-', '')
    : shortcut.replace('Mod', 'Ctrl').replaceAll('-', '+')
