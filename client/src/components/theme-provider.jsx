"use client"

import { createContext, useContext, useEffect, useState } from "react"

const ThemeContext = createContext({
  theme: "system",
  setTheme: () => null,
})

export function ThemeProvider({ children, defaultTheme = "light", storageKey = "vite-ui-theme", ...props }) {
  const [theme, setTheme] = useState(() => {
    const storedTheme = localStorage.getItem(storageKey)
    return storedTheme || defaultTheme
  })

  useEffect(() => {
    const root = window.document.documentElement

    // Compute which class to apply: 'light' | 'dark' | 'universe'
    let themeClass
    if (theme === 'system') {
      themeClass = window.matchMedia("(prefers-color-scheme: dark)").matches ? 'dark' : 'light'
    } else {
      themeClass = theme // 'light' | 'dark' | 'universe'
    }

    const hadTheme = root.classList.contains('light') || root.classList.contains('dark') || root.classList.contains('universe')
    const isChanging = hadTheme && !root.classList.contains(themeClass)

    let rafId = null
    if (isChanging) {
      root.classList.add('theme-switching')
    }

    // Remove any of the theme classes then add the one we want
    root.classList.remove('light', 'dark', 'universe')
    root.classList.add(themeClass)

    if (isChanging) {
      // Force style recalculation while transitions are disabled, then restore on next frame.
      void window.getComputedStyle(root).backgroundColor
      rafId = window.requestAnimationFrame(() => {
        root.classList.remove('theme-switching')
      })
    }

    // If using system, listen for changes and update between light/dark (not universe)
    if (theme === 'system') {
      const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)")
      const handleChange = () => {
        root.classList.add('theme-switching')
        root.classList.remove('light', 'dark', 'universe')
        root.classList.add(mediaQuery.matches ? 'dark' : 'light')
        void window.getComputedStyle(root).backgroundColor
        window.requestAnimationFrame(() => {
          root.classList.remove('theme-switching')
        })
      }

      mediaQuery.addEventListener('change', handleChange)
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId)
        root.classList.remove('theme-switching')
        mediaQuery.removeEventListener('change', handleChange)
      }
    }

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      root.classList.remove('theme-switching')
    }
  }, [theme])

  const value = {
    theme,
    setTheme: (newTheme) => {
      localStorage.setItem(storageKey, newTheme)
      setTheme(newTheme)
    },
  }

  return (
    <ThemeContext.Provider {...props} value={value}>
      {children}
    </ThemeContext.Provider>
  )
}

export const useTheme = () => {
  const context = useContext(ThemeContext)
  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider")
  }
  return context
}
