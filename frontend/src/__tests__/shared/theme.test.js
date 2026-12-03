import { describe, it, expect, beforeEach, vi } from 'vitest'
import { changerTheme, themeEffectif } from '../../shared/lib/theme'

describe('Thème', () => {
  beforeEach(() => {
    localStorage.clear()
    delete document.documentElement.dataset.theme
  })

  it('applique le thème choisi sur <html> et le retient', () => {
    changerTheme('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(localStorage.getItem('oracle:theme')).toBe('dark')
    changerTheme('light')
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('« système » suit le réglage de l’appareil', () => {
    window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn() }))
    expect(themeEffectif('system')).toBe('dark')
    window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn() }))
    expect(themeEffectif('system')).toBe('light')
    delete window.matchMedia
  })

  it('une préférence inconnue retombe sur « système »', () => {
    changerTheme('rose')
    expect(localStorage.getItem('oracle:theme')).toBe('system')
  })
})
