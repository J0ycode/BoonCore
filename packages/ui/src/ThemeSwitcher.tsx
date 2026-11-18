import { useId, useSyncExternalStore } from 'react'
import { currentTheme, setTheme, subscribeTheme, themeOptions, type ThemeChoice } from './theme.ts'

const serverTheme = (): ThemeChoice => 'system'

/** Light / Dark / System segmented control for the user menu and the phone drawer. */
export function ThemeSwitcher({ className = '' }: { className?: string }) {
  const labelId = useId()
  const choice = useSyncExternalStore(subscribeTheme, currentTheme, serverTheme)
  return (
    <div role="group" aria-labelledby={labelId} className={className}>
      <p id={labelId} className="mb-1.5 text-xs text-ink/60">
        Theme
      </p>
      <div className="grid grid-cols-3 gap-1 rounded-lg bg-mist p-1">
        {themeOptions.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={choice === option.value}
            onClick={() => setTheme(option.value)}
            className="min-h-11 rounded-md px-1 text-[13px] font-medium text-ink/70 hover:text-ink aria-pressed:bg-surface aria-pressed:font-semibold aria-pressed:text-ink aria-pressed:shadow-card sm:min-h-8 pointer-coarse:min-h-11"
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )
}
