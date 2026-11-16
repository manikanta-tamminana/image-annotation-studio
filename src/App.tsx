import { CssBaseline, ThemeProvider, createTheme } from '@mui/material'
import { AppHeader } from './components/layout/AppHeader'
import { AppSidebar } from './components/layout/AppSidebar'
import { Workspace } from './features/workspace/Workspace'

const theme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: '#4f46e5' },
    background: { default: '#f5f6fa', paper: '#ffffff' },
  },
  typography: { fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif' },
  shape: { borderRadius: 10 },
})

export default function App() {
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <div className="app-shell">
        <AppHeader />
        <div className="app-body">
          <AppSidebar />
          <main className="main-content"><Workspace /></main>
        </div>
      </div>
    </ThemeProvider>
  )
}
