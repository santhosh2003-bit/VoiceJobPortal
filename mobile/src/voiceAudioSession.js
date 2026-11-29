import { NativeModules, Platform } from 'react-native'

const nativeAudioSession = NativeModules?.VoiceAudioSession || null

const DEFAULT_CAPABILITIES = Object.freeze({
  active: false,
  aecAvailable: false,
  nsAvailable: false,
  agcAvailable: false,
  headsetConnected: false,
})

let cachedCapabilities = { ...DEFAULT_CAPABILITIES }

export async function getVoiceAudioCapabilities() {
  if (Platform.OS !== 'android' || !nativeAudioSession?.getCapabilities) {
    return { ...cachedCapabilities }
  }
  try {
    const result = await nativeAudioSession.getCapabilities()
    cachedCapabilities = { ...DEFAULT_CAPABILITIES, ...(result || {}) }
    return cachedCapabilities
  } catch {
    return { ...cachedCapabilities }
  }
}

export async function activateVoiceAudioSession() {
  if (Platform.OS !== 'android' || !nativeAudioSession?.activateSession) {
    return { ...cachedCapabilities }
  }
  try {
    const result = await nativeAudioSession.activateSession()
    cachedCapabilities = { ...DEFAULT_CAPABILITIES, ...(result || {}), active: true }
    return cachedCapabilities
  } catch {
    return { ...cachedCapabilities }
  }
}

export async function deactivateVoiceAudioSession() {
  if (Platform.OS !== 'android' || !nativeAudioSession?.deactivateSession) {
    cachedCapabilities = { ...cachedCapabilities, active: false }
    return { ...cachedCapabilities }
  }
  try {
    const result = await nativeAudioSession.deactivateSession()
    cachedCapabilities = { ...DEFAULT_CAPABILITIES, ...(result || {}), active: false }
    return cachedCapabilities
  } catch {
    cachedCapabilities = { ...cachedCapabilities, active: false }
    return { ...cachedCapabilities }
  }
}

export function getCachedVoiceAudioCapabilities() {
  return cachedCapabilities
}
