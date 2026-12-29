import { createStore } from './store'

export type ThemeChoice = 'system' | 'light' | 'dark'

const KEY = 'inkhive.theme'
const systemDark = window.matchMedia('(prefers-color-scheme: dark)')
const stored = localStorage.getItem(KEY)

export const themeChoice = createStore<ThemeChoice>(
  stored === 'light' || stored === 'dark' ? stored : 'system',
)

const apply = () => {
  const choice = themeChoice.get()
  const dark = choice === 'system' ? systemDark.matches : choice === 'dark'
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
}

apply()
systemDark.addEventListener('change', apply)
themeChoice.subscribe(() => {
  localStorage.setItem(KEY, themeChoice.get())
  apply()
})
