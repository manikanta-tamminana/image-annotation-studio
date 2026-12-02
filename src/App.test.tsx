import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'

describe('approved product shell', () => {
  afterEach(() => {
    cleanup()
    document.documentElement.removeAttribute('data-theme')
    window.localStorage.clear()
    window.history.replaceState(null, '', window.location.pathname)
    vi.restoreAllMocks()
  })

  it('switches between the landing page, annotation workspace, and honest project empty state', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    render(<App />)

    expect(screen.getByRole('heading', { name: /bring every detail into focus/i })).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: /open annotation studio/i })[0])
    expect(await screen.findByRole('heading', { name: 'Workspace' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Projects' }))
    expect(await screen.findByRole('heading', { name: 'Projects' })).toBeTruthy()
    expect(screen.getByText(/shared workspace access is not configured/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /open local annotation studio/i })).toBeTruthy()
  })

  it('applies and remembers the selected theme', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }))

    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'))
    expect(window.localStorage.getItem('ias-theme')).toBe('dark')
    expect(screen.getByRole('button', { name: 'Switch to light theme' })).toBeTruthy()
  })
})
