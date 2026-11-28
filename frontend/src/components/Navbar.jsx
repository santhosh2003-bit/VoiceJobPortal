import { NavLink, useNavigate } from 'react-router-dom'
import { AudioLines, Briefcase, ClipboardCheck, FileText, Files, LogOut } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { cn, initials } from '../lib/format'

export function Logo({ light = true }) {
  return (
    <span className="flex items-center gap-2">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-indigo-500 via-violet-500 to-fuchsia-500 shadow-lg shadow-violet-500/30">
        <AudioLines className="h-5 w-5 text-white" />
      </span>
      <span className={cn('text-lg font-extrabold tracking-tight', light ? 'text-white' : 'text-slate-900')}>
        Voice<span className="bg-gradient-to-r from-indigo-300 to-fuchsia-300 bg-clip-text text-transparent">Hire</span>
      </span>
    </span>
  )
}

const linkClass = ({ isActive }) =>
  cn(
    'flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition',
    isActive ? 'bg-white/10 text-white' : 'text-slate-300 hover:bg-white/5 hover:text-white',
  )

export default function Navbar() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  return (
    <header className="fixed inset-x-0 top-0 z-[60] h-16 border-b border-white/10 bg-slate-950/85 backdrop-blur-xl">
      <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
        <NavLink to="/" aria-label="VoiceHire home">
          <Logo />
        </NavLink>
        <nav className="flex items-center gap-1">
          <NavLink to="/" end className={linkClass}>
            <Briefcase className="h-4 w-4" />
            <span className="hidden sm:inline">Find jobs</span>
          </NavLink>
          <NavLink to="/applications" className={linkClass}>
            <ClipboardCheck className="h-4 w-4" />
            <span className="hidden sm:inline">My applications</span>
          </NavLink>
          <NavLink to="/resume-profile" className={linkClass}>
            <FileText className="h-4 w-4" />
            <span className="hidden sm:inline">Resume profile</span>
          </NavLink>
          <NavLink to="/resumes" className={linkClass}>
            <Files className="h-4 w-4" />
            <span className="hidden sm:inline">My resumes</span>
          </NavLink>
          <div className="mx-2 hidden h-6 w-px bg-white/10 sm:block" />
          <div className="flex items-center gap-2">
            <span
              className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-sky-400 to-indigo-500 text-xs font-bold text-white"
              title={user?.email}
            >
              {initials(user?.name)}
            </span>
            <span className="hidden max-w-[10rem] truncate text-sm font-medium text-slate-200 md:inline">{user?.name}</span>
            <button
              type="button"
              onClick={() => {
                logout()
                navigate('/login')
              }}
              className="rounded-lg p-2 text-slate-400 transition hover:bg-white/5 hover:text-white"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </nav>
      </div>
    </header>
  )
}
