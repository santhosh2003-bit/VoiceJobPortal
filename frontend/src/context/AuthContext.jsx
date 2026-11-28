import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { api, getToken, setToken, setUnauthorizedHandler } from '../lib/api'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setToken(null)
      setUser(null)
    })
    if (!getToken()) {
      setReady(true)
      return
    }
    api.me()
      .then(setUser)
      .catch(() => setToken(null))
      .finally(() => setReady(true))
  }, [])

  const login = useCallback(async (email, password) => {
    const session = await api.login(email, password)
    setToken(session.token)
    setUser(session.user)
    return session.user
  }, [])

  const register = useCallback(async (name, email, password) => {
    const session = await api.register(name, email, password)
    setToken(session.token)
    setUser(session.user)
    return session.user
  }, [])

  const logout = useCallback(() => {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    setToken(null)
    setUser(null)
  }, [])

  const value = useMemo(() => ({ user, ready, login, register, logout }), [user, ready, login, register, logout])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)
