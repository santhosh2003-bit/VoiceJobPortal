import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { useAuth } from './context/AuthContext'
import Login from './pages/Login'
import Home from './pages/Home'
import Applications from './pages/Applications'
import ResumeProfile from './pages/ResumeProfile'
import Resumes from './pages/Resumes'

function Splash() {
  return (
    <div className="grid min-h-screen place-items-center bg-slate-950 text-indigo-200">
      <Loader2 className="h-8 w-8 animate-spin" aria-label="Loading" />
    </div>
  )
}

function Protected({ children }) {
  const { user, ready } = useAuth()
  const location = useLocation()
  if (!ready) return <Splash />
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  return children
}

function PublicOnly({ children }) {
  const { user, ready } = useAuth()
  if (!ready) return <Splash />
  if (user) return <Navigate to="/" replace />
  return children
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
      <Route path="/" element={<Protected><Home /></Protected>} />
      <Route path="/applications" element={<Protected><Applications /></Protected>} />
      <Route path="/resume-profile" element={<Protected><ResumeProfile /></Protected>} />
      <Route path="/resumes" element={<Protected><Resumes /></Protected>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
