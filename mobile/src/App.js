import React, { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Alert, AppState, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StatusBar, Text, TextInput, View } from 'react-native'
import { createNavigationContainerRef, NavigationContainer, useIsFocused, useNavigation } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition'
import * as Speech from 'expo-speech'
import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { api, getToken, loadSpeechVoice, loadToken, saveSpeechVoice, saveToken } from './api'
import { colors, styles } from './theme'
import { createVoiceCommandDeduper, createVoiceTurnGate, VOICE_STATE } from './voiceState'
import { getReadableResumeError, shareResumePdf } from './resumeSharing'
import * as Location from 'expo-location'
import InterviewerAvatar from './InterviewerAvatar'
import { fetchWeather, geocodeCity, timeSpeech, weatherSpeech } from './info'
import { isSensitiveRequest, parseInfoRequest, parseInterviewCommand, spellDigits, toSpeech, PAGE_LABELS, VOICE_CONTEXTUAL_STRINGS, chooseBestTranscript, correctTranscript, parseNavigation, splitNavigationCommand, appendProfileList, classifyAssistantSpeechResult, getProfileFieldKey, getVoiceBackDestination, getVoiceDestination, getVoicePageAction, isAffirmative, isClearFiltersRequest, isCurrentPageQuestion, isJobSearchRequest, isNegative, isProfileDiscardRequest, isProfileEditRequest, isProfileReadRequest, isProfileSaveRequest, isRepeatRequest, isSavedResumesRequest, normalizeProfileValue, normalizeVoiceText, parseApplicationsVoiceCommand, parseProfileCommand, parseSavedResumeDownload, parseSpeechRateCommand, removeFromProfileList, shouldInterruptAssistantSpeech } from './voiceCommands'
import { activateVoiceAudioSession, deactivateVoiceAudioSession } from './voiceAudioSession'

const AuthContext = createContext(null)
const VoiceAssistantContext = createContext(null)
const Stack = createNativeStackNavigator()
const Tabs = createBottomTabNavigator()
const navigationRef = createNavigationContainerRef()
// maxAlternatives + contextualStrings: the recogniser returns several guesses biased toward the app's
// own words, and chooseBestTranscript picks the one that is an actual command.
const VOICE_SEARCH_OPTIONS = { lang: 'en-IN', interimResults: true, continuous: false, addsPunctuation: true, iosTaskHint: 'search', maxAlternatives: 5, contextualStrings: VOICE_CONTEXTUAL_STRINGS }
const VOICE_PREVIEW_TEXT = 'Hello, I’m your VoiceHire career assistant. I can help you find the right opportunity.'
function getEnglishRecognitionLocale(locales = []) {
  return locales.find((locale) => /^en-IN$/i.test(locale))
    || locales.find((locale) => /^en-US$/i.test(locale))
    || locales.find((locale) => /^en(?:-|$)/i.test(locale))
}
async function getHandsFreeRecognitionOptions() {
  if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
    throw new Error('Speech recognition is not available on this device. You can still use the tap-to-speak microphone.')
  }
  if (Platform.OS === 'android') {
    if (Number(Platform.Version) < 33) {
      throw new Error('Continuous hands-free listening requires Android 13 or newer. Use the tap-to-speak microphone on this device.')
    }
    if (!ExpoSpeechRecognitionModule.supportsOnDeviceRecognition()) {
      throw new Error('This device does not support continuous on-device speech recognition. Use the tap-to-speak microphone instead.')
    }
    const services = ExpoSpeechRecognitionModule.getSpeechRecognitionServices()
    const androidService = services.includes('com.google.android.as') ? 'com.google.android.as' : undefined
    const { installedLocales = [] } = await ExpoSpeechRecognitionModule.getSupportedLocales(
      androidService ? { androidRecognitionServicePackage: androidService } : {},
    )
    const language = getEnglishRecognitionLocale(installedLocales)
    if (!language) {
      throw new Error('Install an offline English model in Android Settings > Security & privacy > Android System Intelligence > On-device speech recognition, then retry. Tap-to-speak remains available.')
    }
    return {
      ...VOICE_SEARCH_OPTIONS,
      lang: language,
      continuous: true,
      requiresOnDeviceRecognition: true,
      androidVoiceProcessingEnabled: true,
      volumeChangeEventOptions: { enabled: true, intervalMillis: 120 },
      ...(androidService ? { androidRecognitionServicePackage: androidService } : {}),
    }
  }
  if (Platform.OS === 'web') {
    return { ...VOICE_SEARCH_OPTIONS, continuous: true }
  }
  if (Platform.OS === 'ios') {
    const iosMajorVersion = Number(String(Platform.Version).split('.')[0])
    if (Number.isFinite(iosMajorVersion) && iosMajorVersion < 17) {
      throw new Error('Continuous hands-free listening requires iOS 17 or newer. Use the tap-to-speak microphone on this device.')
    }
    const { locales = [] } = await ExpoSpeechRecognitionModule.getSupportedLocales({})
    const language = getEnglishRecognitionLocale(locales)
    if (!language) {
      throw new Error('An English speech-recognition locale is not available on this device. You can still use the tap-to-speak microphone.')
    }
    return { ...VOICE_SEARCH_OPTIONS, lang: language, continuous: true, iosVoiceProcessingEnabled: true }
  }
  throw new Error('Continuous hands-free listening is not supported on this platform. Use the tap-to-speak microphone.')
}
function getVoiceCategory(voice) {
  const identity = `${voice?.name || ''} ${voice?.identifier || ''}`
  if (/(female|woman|samantha|victoria|karen|moira|tessa|zira|aria|jenny|ava|serena|susan)/i.test(identity)) return 'female'
  if (/(^|[\s_#-])(male|man)(?=$|[\s_#-])|david|daniel|fred|thomas|oliver|aaron|guy|mark|george/i.test(identity)) return 'male'
  return 'professional'
}
function sortEnglishVoices(voices) {
  return voices
    .filter((voice) => /^en(?:-|$)/i.test(voice.language || ''))
    .sort((left, right) => {
      const quality = Number(right.quality === 'Enhanced') - Number(left.quality === 'Enhanced')
      if (quality) return quality
      const locale = Number(/^en-IN/i.test(right.language || '')) - Number(/^en-IN/i.test(left.language || ''))
      return locale || (left.name || '').localeCompare(right.name || '')
    })
}
function VoicePortrait({ category }) {
  const palette = category === 'female'
    ? { background: '#fce7f3', hair: '#573b36', jacket: '#8b5cf6' }
    : category === 'male'
      ? { background: '#dbeafe', hair: '#334155', jacket: '#2563eb' }
      : { background: '#e0e7ff', hair: '#475569', jacket: '#4f46e5' }
  return <View style={{ width: 62, height: 62, borderRadius: 18, backgroundColor: palette.background, overflow: 'hidden' }}>
    <View style={{ position: 'absolute', top: 6, left: 16, width: 31, height: 38, borderRadius: 18, backgroundColor: palette.hair }} />
    {category === 'female' && <View style={{ position: 'absolute', top: 20, left: 12, width: 10, height: 25, borderRadius: 7, backgroundColor: palette.hair }} />}
    {category === 'female' && <View style={{ position: 'absolute', top: 20, right: 12, width: 10, height: 25, borderRadius: 7, backgroundColor: palette.hair }} />}
    <View style={{ position: 'absolute', top: 13, left: 21, width: 21, height: 27, borderRadius: 12, backgroundColor: '#e9b38e' }} />
    <View style={{ position: 'absolute', top: 38, left: 27, width: 9, height: 11, backgroundColor: '#d99b76' }} />
    <View style={{ position: 'absolute', bottom: -6, left: 7, width: 48, height: 31, borderTopLeftRadius: 25, borderTopRightRadius: 25, backgroundColor: palette.jacket }} />
    <View style={{ position: 'absolute', bottom: 9, left: 27, width: 9, height: 14, backgroundColor: '#fff', transform: [{ rotate: '45deg' }] }} />
  </View>
}
function exclusionLabels(filters = {}) {
  const labels = [
    ['exclude_role', 'roles'],
    ['exclude_category', 'categories'],
    ['exclude_location', 'locations'],
    ['exclude_work_mode', 'work modes'],
    ['exclude_job_type', 'job types'],
    ['exclude_level', 'levels'],
    ['exclude_skills', 'skills'],
    ['exclude_duty', 'responsibilities'],
  ].flatMap(([key, label]) => filters[key]?.length ? [[key, `Avoiding ${label}: ${filters[key].join(', ')}`]] : [])
  if (filters.exclude_salary_ranges?.length) {
    const ranges = filters.exclude_salary_ranges.map((range) => `${range.min}-${range.max} LPA`).join(', ')
    labels.push(['exclude_salary_ranges', `Avoiding salary ranges: ${ranges}`])
  }
  return labels
}
function parseInterruption(text) {
  const normalized = normalizeVoiceText(text)
  if (/^(?:please )?cancel(?: that| this| it)?$/.test(normalized)) return { remainder: '' }
  const match = normalized.match(/^(?:please\s+)?(stop(?:\s+(?:speaking|talking|now))?|be quiet|quiet|silence|pause|enough|that s enough|thats enough|that is enough)(?:\b(.*))?$/i)
  if (!match) return null
  const remainder = (match[2] || '')
    .replace(/^[\s,.:;!?-]+/, '')
    .replace(/^(?:(?:and|then)\s+)+/i, '')
    .trim()
  return { remainder }
}
function registerPageCommandHandler(voiceAssistant, handler) {
  voiceAssistant.pageCommandHandler = handler
  const pending = voiceAssistant.pendingPageCommand
  if (pending) {
    voiceAssistant.pendingPageCommand = null
    const pendingText = typeof pending === 'string' ? pending : pending.text
    const isCurrent = typeof pending === 'string' ? () => true : pending.isCurrent
    Promise.resolve(handler(pendingText, isCurrent)).then((handled) => {
      if (isCurrent && !isCurrent()) return
      if (handled === false) voiceAssistant.speakResponse?.('I opened that page, but didn’t recognize the action. Ask what you can do on this page for examples.')
    }).catch((error) => {
      if (isCurrent && !isCurrent()) return
      voiceAssistant.speakResponse?.(`I could not complete that action. ${error.message || ''}`)
    })
  }
  return () => {
    if (voiceAssistant.pageCommandHandler === handler) voiceAssistant.pageCommandHandler = null
  }
}
const APP_PAGES_HELP_RE = /^(?:what (?:pages|screens)(?: are)? (?:available|there|do i have|can i open)|list (?:the )?(?:app )?(?:pages|screens)|show (?:me )?(?:the )?(?:app )?(?:pages|screens)|what (?:(?:actions|things) )?can i do(?: in (?:this )?app)?|app help)$/
const SIGN_OUT_RE = /^(?:please )?(?:(?:i (?:want|need|would like) to )?(?:sign out|signout|sign me out|log out|logout|log me out)(?: (?:of|from) (?:my )?account)?|(?:i (?:want|need|would like) to )?sign in(?: page)?|(?:open|go to|show|take me to) (?:the )?sign in(?: page)?)$/
const PROFILE_FIELDS = [
  ['full_name', 'Full name'], ['email', 'Email'], ['phone', 'Phone'], ['location', 'Location'],
  ['linkedin', 'LinkedIn URL'], ['github', 'GitHub URL'], ['portfolio', 'Portfolio URL'],
  ['education', 'Education'], ['skills', 'Skills'], ['experience', 'Experience'], ['projects', 'Projects'],
]

function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    loadToken().then(async (token) => {
      if (token) {
        try { setUser(await api.me()) } catch { await saveToken(null) }
      }
      setReady(true)
    }).catch(() => setReady(true))
  }, [])
  const value = useMemo(() => ({ user, ready, signIn: async (data) => { await saveToken(data.token); setUser(data.user) }, signOut: async () => { await saveToken(null); setUser(null) } }), [user, ready])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
const useAuth = () => useContext(AuthContext)

function Button({ title, onPress, secondary = false, disabled = false, style }) {
  return <Pressable onPress={onPress} disabled={disabled} style={[secondary ? styles.secondaryButton : styles.button, disabled && { opacity: 0.55 }, style]}>
    <Text style={secondary ? styles.secondaryText : styles.buttonText}>{title}</Text>
  </Pressable>
}
function ErrorText({ children }) { return children ? <Text style={styles.error}>{children}</Text> : null }
function Field({ label, value, onChangeText, onFocus, placeholder, secureTextEntry, multiline, keyboardType, autoCapitalize }) {
  return <View style={{ marginTop: 13 }}><Text style={styles.label}>{label}</Text><TextInput
    value={value} onChangeText={onChangeText} onFocus={onFocus} placeholder={placeholder || label} placeholderTextColor="#94a3b8"
    secureTextEntry={secureTextEntry} multiline={multiline} keyboardType={keyboardType || 'default'}
    autoCapitalize={autoCapitalize || 'sentences'} textAlignVertical={multiline ? 'top' : 'center'}
    style={[styles.input, multiline && { minHeight: 92, paddingTop: 12 }]}
  /></View>
}

function ScreenHeader({ icon, title, description }) {
  return <View style={{ marginBottom: 22, paddingTop: 3 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.violetSoft }}>
        <Text style={{ color: colors.primary, fontSize: 20, fontWeight: '800' }}>{icon}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.violet, fontSize: 10, fontWeight: '800', letterSpacing: 1.15 }}>VOICEHIRE</Text>
        <Text style={styles.sectionTitle}>{title}</Text>
      </View>
    </View>
    <Text style={styles.subheading}>{description}</Text>
  </View>
}

function VoiceControlIcon({ active }) {
  if (active) return <View style={{ width: 15, height: 15, borderRadius: 4, backgroundColor: '#fff' }} />
  return <View style={{ width: 26, height: 31, alignItems: 'center', justifyContent: 'flex-start' }}>
    <View style={{ width: 10, height: 17, borderRadius: 6, backgroundColor: '#fff' }} />
    <View style={{ position: 'absolute', top: 8, width: 22, height: 13, borderWidth: 2, borderTopWidth: 0, borderColor: '#fff', borderBottomLeftRadius: 11, borderBottomRightRadius: 11 }} />
    <View style={{ position: 'absolute', top: 20, width: 2, height: 6, borderRadius: 1, backgroundColor: '#fff' }} />
    <View style={{ position: 'absolute', bottom: 2, width: 12, height: 2, borderRadius: 1, backgroundColor: '#fff' }} />
  </View>
}

function VoiceDock({ mode = 'assistant', listening = false, onPress, onLongPress }) {
  const voiceAssistant = useContext(VoiceAssistantContext)
  const [status, setStatus] = React.useState(() => ({
    enabled: voiceAssistant?.handsFreeEnabled || false,
    listening: voiceAssistant?.handsFreeListening || false,
    error: voiceAssistant?.handsFreeError || '',
  }))
  useEffect(() => {
    if (!voiceAssistant) return undefined
    const updateStatus = (next) => setStatus(next)
    voiceAssistant.listeners.add(updateStatus)
    updateStatus({
      enabled: voiceAssistant.handsFreeEnabled,
      listening: voiceAssistant.handsFreeListening,
      error: voiceAssistant.handsFreeError,
    })
    return () => voiceAssistant.listeners.delete(updateStatus)
  }, [voiceAssistant])
  const isSearch = mode === 'search'
  const active = isSearch ? listening || status.listening : status.listening
  const isError = !isSearch && Boolean(status.error)
  const primaryLabel = isError ? 'Voice assistant needs attention' : isSearch && status.enabled ? 'Hands-free voice assistant' : active ? 'Listening now' : isSearch ? 'Voice job search' : 'Voice assistant'
  const secondaryLabel = isError
    ? status.error
    : isSearch && status.enabled
      ? 'Speak naturally, or tap the microphone to pause'
    : active
      ? 'Tap the microphone to stop listening'
      : isSearch
        ? 'Say a role, skill, company, or location'
        : status.enabled
          ? 'Hands-free is on - tap to pause'
          : 'Tap the microphone to speak from this page'
  return <View pointerEvents="box-none" style={{ position: 'absolute', left: 18, right: 18, bottom: 8, alignItems: 'center' }}>
    <View style={{ width: '100%', minHeight: 82, paddingVertical: 10, paddingLeft: 16, paddingRight: 12, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 20, backgroundColor: '#fffffffa', borderWidth: 1, borderColor: '#e3e6ef', shadowColor: '#172033', shadowOpacity: 0.13, shadowRadius: 18, shadowOffset: { width: 0, height: 5 }, elevation: 10 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: isError ? colors.red : active ? colors.primary : colors.ink, fontSize: 13, lineHeight: 18, fontWeight: '800' }} numberOfLines={1}>{primaryLabel}</Text>
        <Text style={{ color: colors.muted, fontSize: 11, lineHeight: 16, marginTop: 2 }} numberOfLines={2}>{secondaryLabel}</Text>
      </View>
      {isSearch && <Pressable onPress={() => voiceAssistant?.toggleHandsFree?.()} accessibilityRole="button" accessibilityLabel={status.enabled ? 'Pause hands-free voice assistant' : 'Start hands-free voice assistant'} style={{ minWidth: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: status.enabled ? '#eaf8f2' : '#f4f5f8', borderWidth: 1, borderColor: status.enabled ? '#ccefe0' : colors.line }}>
        <Text style={{ color: status.enabled ? colors.green : colors.muted, fontSize: 10, lineHeight: 14, fontWeight: '900', letterSpacing: 0.4 }}>AUTO</Text>
        <Text style={{ color: status.enabled ? colors.green : colors.muted, fontSize: 8, lineHeight: 11, fontWeight: '700' }}>{status.enabled ? 'ON' : 'VOICE'}</Text>
      </Pressable>}
      <Pressable
        onPress={() => {
          if (isSearch && status.enabled) voiceAssistant?.toggleHandsFree?.()
          else if (onPress) onPress()
          else voiceAssistant?.toggleHandsFree?.()
        }}
        onLongPress={onLongPress}
        delayLongPress={500}
        accessibilityRole="button"
        accessibilityLabel={isSearch && status.enabled ? 'Pause hands-free voice assistant' : isSearch ? active ? 'Stop voice job search' : 'Start voice job search' : status.enabled ? 'Pause hands-free voice assistant' : 'Start hands-free voice assistant'}
        accessibilityHint={isSearch ? 'Press and hold to choose your assistant voice.' : undefined}
        style={{ width: 58, height: 58, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: isError ? colors.red : active ? colors.primaryDark : colors.primary, shadowColor: colors.primary, shadowOpacity: 0.22, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 5 }}
      >
        <VoiceControlIcon active={active} />
        {!isSearch && <View style={{ position: 'absolute', right: 7, top: 7, width: 7, height: 7, borderRadius: 4, backgroundColor: status.enabled ? '#48d6a3' : '#ffffff80' }} />}
      </Pressable>
    </View>
  </View>
}

function LoginScreen() {
  const auth = useAuth()
  const [mode, setMode] = useState('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit() {
    setBusy(true); setError('')
    try { await auth.signIn(mode === 'login' ? await api.login(email, password) : await api.register(name, email, password)) }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return <SafeAreaView style={styles.screen}>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 18 }}>
        <View style={[styles.card, { padding: 0, overflow: 'hidden', marginTop: 0 }]}>
          <View style={{ backgroundColor: colors.navy, paddingHorizontal: 22, paddingTop: 26, paddingBottom: 24 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={styles.brandMark}><Text style={{ color: '#fff', fontSize: 13, fontWeight: '900', letterSpacing: -0.4 }}>VH</Text></View>
              <Text style={styles.brandWordmark}>VoiceHire</Text>
            </View>
            <Text style={{ color: '#c4b5fd', fontSize: 11, fontWeight: '800', letterSpacing: 1.4, marginTop: 25 }}>VOICE-POWERED JOB SEARCH</Text>
            <Text style={{ color: '#fff', fontSize: 27, lineHeight: 34, fontWeight: '800', letterSpacing: -0.5, marginTop: 8 }}>
              {mode === 'login' ? 'Your next role starts here.' : 'Make your next move.'}
            </Text>
            <Text style={{ color: '#cbd5e1', fontSize: 14, lineHeight: 21, marginTop: 8 }}>
              Search, compare, and apply to jobs using your voice.
            </Text>
          </View>
          <View style={{ padding: 20 }}>
            <Text style={styles.sectionTitle}>{mode === 'login' ? 'Welcome back' : 'Create your account'}</Text>
            <Text style={[styles.subheading, { marginTop: 3 }]}>
              {mode === 'login' ? 'Sign in to continue your job search.' : 'Get started with VoiceHire in a minute.'}
            </Text>
            <View style={{ flexDirection: 'row', gap: 6, backgroundColor: '#f1f5f9', padding: 4, borderRadius: 14, marginTop: 18 }}>
              {['login', 'register'].map((option) => <Pressable key={option} onPress={() => { setMode(option); setError('') }} style={{ flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 11, backgroundColor: mode === option ? '#fff' : 'transparent', borderWidth: mode === option ? 0 : 1, borderColor: '#dbe3ee' }}>
                <Text style={{ color: mode === option ? colors.primaryDark : colors.ink, fontWeight: '700' }}>{option === 'login' ? 'Sign in' : 'Sign up'}</Text>
              </Pressable>)}
            </View>
            {mode === 'register' && <Field label="Name" value={name} onChangeText={setName} />}
            <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
            <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry />
            <ErrorText>{error}</ErrorText>
            <Button title={busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'} disabled={busy} onPress={submit} style={{ marginTop: 18 }} />
            {mode === 'login' && <Pressable onPress={() => { setEmail('demo@voicehire.dev'); setPassword('Demo@123') }} style={{ paddingVertical: 13, marginTop: 12, borderWidth: 1, borderStyle: 'dashed', borderColor: '#c7d2fe', borderRadius: 12, backgroundColor: '#eef2ff' }}><Text style={{ textAlign: 'center', color: colors.primaryDark, fontWeight: '700', fontSize: 13 }}>✦  Use demo account</Text></Pressable>}
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>
}

function JobCard({ job, onPress }) {
  return <Pressable onPress={onPress} style={[styles.card, { padding: 16, marginTop: 14 }]}>
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
      <View style={[styles.companyBadge, { backgroundColor: job.brand_color || colors.primary }]}>
        <Text style={styles.companyInitials}>{job.company_initials || job.company?.slice(0, 2).toUpperCase() || 'VH'}</Text>
      </View>
      <View style={{ flex: 1, paddingTop: 1 }}>
        <Text style={{ fontSize: 16, lineHeight: 21, fontWeight: '800', color: colors.ink }}>{job.title}</Text>
        <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 13, marginTop: 3 }}>{job.company}</Text>
      </View>
      {job.applied && <Text style={[styles.chip, { color: colors.green, backgroundColor: colors.greenBg }]}>Applied</Text>}
    </View>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 14 }}>
      <Text style={[styles.chip, { color: '#475569', backgroundColor: '#f1f5f9' }]}>{job.location}</Text>
      <Text style={[styles.chip, { color: colors.primaryDark, backgroundColor: colors.indigoSoft }]}>{job.work_mode}</Text>
      <Text style={[styles.chip, { color: '#475569', backgroundColor: '#f1f5f9' }]}>{job.job_type || job.experience_label}</Text>
    </View>
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 13 }}>
      <Text style={{ color: colors.muted, fontSize: 12 }}>{job.experience_label}</Text>
      <Text style={{ color: colors.green, fontWeight: '800', fontSize: 14 }}>{job.salary_label}</Text>
    </View>
    {job.snippet ? <Text numberOfLines={2} style={{ color: '#475569', fontSize: 13, lineHeight: 19, marginTop: 11 }}>{job.snippet}</Text> : null}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
      {(job.skills || []).slice(0, 4).map((skill) => <Text key={skill} style={[styles.chip, { fontSize: 11, paddingHorizontal: 9, paddingVertical: 5 }]}>{skill}</Text>)}
      {(job.skills || []).length > 4 && <Text style={[styles.chip, { color: colors.muted, backgroundColor: '#f1f5f9' }]}>+{job.skills.length - 4}</Text>}
    </View>
    {job.recommendation_reason && job.recommendation_reason !== 'Ranked by your search filters' && <Text style={{ color: colors.violet, fontSize: 12, fontWeight: '600', marginTop: 10 }}>{job.recommendation_reason}</Text>}
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, borderColor: '#f1f5f9', paddingTop: 12, marginTop: 14 }}>
      <Text style={{ color: colors.muted, fontSize: 11 }}>{job.posted_label || 'Recently posted'}</Text>
      <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>View details  ›</Text>
    </View>
  </Pressable>
}

function HomeScreen() {
  const { user, signOut } = useAuth()
  const voiceAssistant = useContext(VoiceAssistantContext)
  const navigation = useNavigation()
  const focused = useIsFocused()
  const [jobs, setJobs] = useState([])
  const [filters, setFilters] = useState({})
  const [total, setTotal] = useState(0)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [transcript, setTranscript] = useState('')
  const [liveTranscript, setLiveTranscript] = useState('')
  const [listening, setListening] = useState(false)
  const [selected, setSelected] = useState(null)
  const [offer, setOffer] = useState(null)
  const [saved, setSaved] = useState([])
  const [actionBusy, setActionBusy] = useState(false)
  const [resumeChoiceOpen, setResumeChoiceOpen] = useState(false)
  const [voicePickerVisible, setVoicePickerVisible] = useState(false)
  const [voicePickerLoading, setVoicePickerLoading] = useState(false)
  const [voicePickerError, setVoicePickerError] = useState('')
  const [availableVoices, setAvailableVoices] = useState([])
  const [selectedVoiceIdentifier, setSelectedVoiceIdentifier] = useState('')
  const jobsRef = React.useRef(jobs); jobsRef.current = jobs
  const filtersRef = React.useRef(filters); filtersRef.current = filters
  const selectedRef = React.useRef(selected); selectedRef.current = selected
  const offerRef = React.useRef(offer); offerRef.current = offer
  const resumeHandsFreeAfterVoicePickerRef = React.useRef(false)
  const assistantTurnsRef = React.useRef(createVoiceTurnGate())
  const assistantRequestRef = React.useRef(null)

  useEffect(() => () => {
    assistantTurnsRef.current.invalidate()
    assistantRequestRef.current?.abort()
  }, [])
  // the Interview page uses the last opened job for "start a mock interview for this job"
  useEffect(() => {
    if (voiceAssistant && selected?.id) voiceAssistant.currentJob = { id: selected.id, title: selected.title, company: selected.company }
  }, [selected?.id])

  async function loadJobs(nextFilters = filtersRef.current) {
    setBusy(true); setError('')
    try { const result = await api.jobs(nextFilters); setJobs(result.jobs || []); jobsRef.current = result.jobs || []; setTotal(result.total || 0); setFilters(result.filters || nextFilters); filtersRef.current = result.filters || nextFilters; return true }
    catch (e) { setError(e.message); return false } finally { setBusy(false) }
  }
  useEffect(() => { loadJobs({}) }, [])

  async function speak(text, isCurrent = () => true, { natural = true } = {}) {
    const say = String(text || '').trim()
    if (!say || !isCurrent()) return
    if (voiceAssistant?.speakResponse) {
      voiceAssistant.speakResponse(say, { isCurrent, natural })
      return
    }
    voiceAssistant?.setVoiceState?.(VOICE_STATE.SPEAKING)
    Speech.stop().then(() => {
      if (!isCurrent()) return
      Speech.speak(toSpeech(say), {
        language: 'en-IN',
        voice: voiceAssistant?.selectedVoiceIdentifier || undefined,
        rate: 0.96,
        onDone: () => { if (isCurrent()) voiceAssistant?.setVoiceState?.(VOICE_STATE.IDLE) },
        onStopped: () => { if (isCurrent()) voiceAssistant?.setVoiceState?.(VOICE_STATE.IDLE) },
        onError: () => { if (isCurrent()) voiceAssistant?.setVoiceState?.(VOICE_STATE.ERROR) },
      })
    }).catch(() => {})
  }
  async function applyAction(action, resumeId = null, isCurrent = () => true) {
    const job = offerRef.current
    if (!job) return
    setActionBusy(true); setError('')
    try {
      let selectedResume = resumeId
      let shareWarning = null
      if (action === 'saved' && !selectedResume) selectedResume = saved[0]?.id
      if (action === 'saved' && !selectedResume) { Alert.alert('No saved resume', 'Generate a PDF from the Resume tab first.'); return }
      if (action === 'generate') {
        const result = await api.generateResume(job.id)
        const resumeIdFromHeader = Number(result.headers?.get?.('X-Resume-Id')) || null
        if (!resumeIdFromHeader) {
          throw new Error('The PDF was generated, but the server did not return its saved resume ID.')
        }
        const filename = `${String(job.title || 'tailored').replace(/[^a-z0-9]+/gi, '-')}-resume.pdf`
        shareWarning = await shareResumePdf(result.data, filename, shareBlob)
        selectedResume = resumeIdFromHeader
      }
      const result = await api.apply(job.id, selectedResume)
      setOffer(null); offerRef.current = null; setResumeChoiceOpen(false)
      await loadJobs(filtersRef.current)
      if (shareWarning) {
        Alert.alert(
          'Resume generated',
          `The resume was saved to My resumes and attached to your application, but this device could not open the PDF. You can download it from My resumes. (${shareWarning})`,
        )
      }
      const message = result.already_applied
        ? 'You have already applied for this job.'
        : action === 'saved'
          ? 'Your saved resume has been associated with your portal application.'
          : action === 'generate'
            ? shareWarning
              ? 'Your tailored resume was generated and attached to your application. You can download it from My resumes.'
              : 'Your tailored resume was generated and associated with your portal application.'
            : 'Your application was submitted without a resume.'
      await speak(message, isCurrent)
    } catch (e) {
      const message = getReadableResumeError(e, 'Could not complete the resume action. Please try again.')
      setError(message)
      await speak(message, isCurrent)
    } finally { setActionBusy(false) }
  }

  async function sendAssistant(text, { interpreted = false } = {}) {
    const clean = String(text || '').trim()
    if (!clean) return
    const turn = assistantTurnsRef.current.begin()
    assistantRequestRef.current?.abort()
    const controller = new AbortController()
    assistantRequestRef.current = controller
    const isCurrentTurn = () => assistantTurnsRef.current.isCurrent(turn) && !controller.signal.aborted
    setTranscript(clean); setError('')
    if (offerRef.current) {
      const said = normalizeVoiceText(clean)
      if (/\b(?:use|choose|select|apply with|attach)\b.*\b(?:saved|existing|latest|previous|old|last)\b.*\b(?:resume|pdf|cv)\b|\buse\s+(?:my\s+)?(?:latest|saved|existing|last)\s+(?:resume|pdf|cv)\b/.test(said)) {
        assistantRequestRef.current = null
        return applyAction('saved', null, isCurrentTurn)
      }
      if (/\b(?:without|no)\s+(?:a\s+)?(?:new\s+)?(?:resume|cv)\b|^(?:skip|just apply|apply without|apply directly|apply anyway)/.test(said) || isNegative(said)) {
        assistantRequestRef.current = null
        return applyAction('skip', null, isCurrentTurn)
      }
      if (isAffirmative(said) || /^(?:yes|yeah|yep|sure|ok|okay)\b|\b(?:generate|create|make|build|tailor)\b.*\b(?:resume|cv|pdf|one)\b/.test(said)) {
        assistantRequestRef.current = null
        return applyAction('generate', null, isCurrentTurn)
      }
      if (/^(?:cancel|stop|never ?mind|don t apply|do not apply|forget it)\b/.test(said)) {
        setResumeChoiceOpen(false); setOffer(null); offerRef.current = null
        assistantRequestRef.current = null
        return speak('Okay, I cancelled the application. Nothing was submitted.', isCurrentTurn)
      }
    }
    setBusy(true)
    voiceAssistant?.setVoiceState?.(VOICE_STATE.PROCESSING)
    voiceAssistant?.recordConversationTurn?.('user', clean)
    try {
      const res = await api.assistant(
        {
          text: clean,
          filters: filtersRef.current,
          result_ids: jobsRef.current.map((job) => job.id),
          current_job_id: selectedRef.current?.id || null,
          history: voiceAssistant?.getConversationHistory?.() || [],
          voice: true,
          interpreted,
        },
        { signal: controller.signal },
      )
      if (!isCurrentTurn()) return
      if (res.intent === 'app_command' && res.command) {
        // the AI understood a profile / applications / page request: run it where it belongs
        setTranscript(`Understood: “${res.command}”`)
        setLiveTranscript('')
        if (voiceAssistant?.runInterpretedCommand) voiceAssistant.runInterpretedCommand(res.command)
        return
      }
      if (res.filters) { setFilters(res.filters); filtersRef.current = res.filters }
      if (res.jobs) { setJobs(res.jobs); jobsRef.current = res.jobs; setTotal(res.total || res.jobs.length) }
      if (res.job && ['open_job', 'search', 'job_section', 'job_question', 'feedback', 'ack'].includes(res.intent)) {
        setSelected(res.job); selectedRef.current = res.job
      }
      if (res.intent === 'close') setSelected(null)
      if (res.intent === 'resume_offer' && res.job) {
        setOffer(res.job); offerRef.current = res.job
        setResumeChoiceOpen(true)
        api.savedResumes().then(setSaved).catch(() => setSaved([]))
      }
      const reply = res.reply || res.segments?.map((part) => part.text).filter(Boolean).join(' ')
      setTranscript(res.interpreted ? `Understood: “${res.interpreted}”. ${reply || ''}` : (reply || 'Done.'))
      setLiveTranscript('')
      await speak(reply, isCurrentTurn, { natural: false }) // the server already made it natural
    } catch (e) {
      if (!isCurrentTurn() || e?.name === 'AbortError') return
      setError(e.message)
      await speak(e.message, isCurrentTurn)
    } finally {
      if (isCurrentTurn()) {
        assistantRequestRef.current = null
        setBusy(false)
      }
    }
  }
  const sendAssistantRef = React.useRef(sendAssistant)
  sendAssistantRef.current = sendAssistant
  const cancelAssistantRequest = React.useCallback(() => {
    assistantTurnsRef.current.invalidate()
    assistantRequestRef.current?.abort()
    assistantRequestRef.current = null
    setBusy(false)
  }, [])
  const homeVoiceHandlerRef = React.useRef(null)
  homeVoiceHandlerRef.current = async (text, isCurrent = () => true, options = {}) => {
    if (isClearFiltersRequest(text)) {
      setQuery('')
      const cleared = await loadJobs({})
      if (!isCurrent()) return true
      await speak(cleared ? 'I cleared the job search filters. Showing all available jobs.' : 'I could not clear the filters. Please check the error on screen and try again.', isCurrent)
      return true
    }
    const isBack = /^(?:please\s+)?(?:go\s+)?back(?:\s+please)?$/i.test(text.trim())
    const isClose = /^(?:close|dismiss|cancel)(?:\s+(?:this|it|job|application))?$/i.test(text.trim())
    if (isBack || isClose) {
      if (resumeChoiceOpen) {
        setResumeChoiceOpen(false)
        setOffer(null)
        offerRef.current = null
        await speak('Okay, cancelled.', isCurrent)
        return true
      }
      if (selectedRef.current) {
        setSelected(null)
        selectedRef.current = null
        await speak('Closed the job details.', isCurrent)
        return true
      }
      if (isBack) return false
      await speak('There is nothing open to close.', isCurrent)
      return true
    }
    return sendAssistantRef.current(text, options)
  }
  useEffect(() => {
    if (!voiceAssistant) return undefined
    voiceAssistant.cancelAssistantRequest = cancelAssistantRequest
    const handler = (text, isCurrent, options) => homeVoiceHandlerRef.current(text, isCurrent, options)
    const transcriptHandler = (text) => setLiveTranscript(text)
    voiceAssistant.homeCommandHandler = handler
    voiceAssistant.homeTranscriptHandler = transcriptHandler
    const unregisterPageHandler = focused ? registerPageCommandHandler(voiceAssistant, handler) : null
    return () => {
      unregisterPageHandler?.()
      if (voiceAssistant.homeCommandHandler === handler) voiceAssistant.homeCommandHandler = null
      if (voiceAssistant.homeTranscriptHandler === transcriptHandler) voiceAssistant.homeTranscriptHandler = null
      if (voiceAssistant.cancelAssistantRequest === cancelAssistantRequest) voiceAssistant.cancelAssistantRequest = null
    }
  }, [voiceAssistant, focused, cancelAssistantRequest])
  useSpeechRecognitionEvent('start', () => {
    if (focused && !voiceAssistant?.handsFreeEnabled) {
      setListening(true)
      voiceAssistant?.setVoiceState?.(VOICE_STATE.LISTENING)
    }
  })
  useSpeechRecognitionEvent('end', () => {
    if (focused && !voiceAssistant?.handsFreeEnabled) {
      setListening(false)
      void deactivateVoiceAudioSession()
      if (!assistantRequestRef.current) voiceAssistant?.setVoiceState?.(VOICE_STATE.IDLE)
    }
  })
  useSpeechRecognitionEvent('error', (event) => {
    if (focused && !voiceAssistant?.handsFreeEnabled) {
      setListening(false)
      void deactivateVoiceAudioSession()
      if (event.error !== 'aborted') {
        setError(event.message || 'Voice recognition failed. Try again or use search.')
        voiceAssistant?.setVoiceState?.(VOICE_STATE.ERROR)
      }
    }
  })
  useSpeechRecognitionEvent('result', (event) => {
    if (!focused || voiceAssistant?.handsFreeEnabled) return
    const phrase = event.isFinal
      ? chooseBestTranscript(event.results, { route: 'Search' })
      : event.results?.[0]?.transcript?.trim()
    if (phrase) setTranscript(phrase)
    if (event.isFinal && phrase) {
      // same routing as hands-free: profile, applications and page commands work from the mic button too
      if (voiceAssistant?.runManualCommand) voiceAssistant.runManualCommand(phrase)
      else sendAssistant(phrase)
    }
  })
  async function startVoice() {
    if (voiceAssistant?.handsFreeEnabled) { setError('Voice assistant is listening. Just say what you need.'); return }
    if (listening) { ExpoSpeechRecognitionModule.stop(); return }
    try {
      const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync()
      if (!permission.granted) {
        setError('Allow microphone and speech recognition permission to use voice search.')
        voiceAssistant?.setVoiceState?.(VOICE_STATE.ERROR)
        return
      }
      setError('')
      await voiceAssistant?.stopSpeaking?.()
      await Speech.stop().catch(() => {})
      await activateVoiceAudioSession()
      voiceAssistant?.setVoiceState?.(VOICE_STATE.LISTENING)
      ExpoSpeechRecognitionModule.start({ ...VOICE_SEARCH_OPTIONS })
    } catch (e) {
      void deactivateVoiceAudioSession()
      setError(e.message || 'Voice recognition is unavailable on this device.')
      voiceAssistant?.setVoiceState?.(VOICE_STATE.ERROR)
    }
  }
  async function openVoicePicker() {
    setVoicePickerVisible(true)
    setVoicePickerError('')
    resumeHandsFreeAfterVoicePickerRef.current = Boolean(voiceAssistant?.handsFreeEnabled)
    if (resumeHandsFreeAfterVoicePickerRef.current) {
      await voiceAssistant.toggleHandsFree?.()
    } else if (listening) {
      ExpoSpeechRecognitionModule.abort()
      setListening(false)
    }
    setVoicePickerLoading(true)
    try {
      const voices = await voiceAssistant?.getAvailableSpeechVoices?.()
      setAvailableVoices(voices || [])
      setSelectedVoiceIdentifier(voiceAssistant?.getSelectedSpeechVoice?.() || '')
      if (voiceAssistant?.voiceSettingsError) setVoicePickerError(voiceAssistant.voiceSettingsError)
    } catch (e) {
      setVoicePickerError(e.message || 'Available device voices could not be loaded.')
    } finally {
      setVoicePickerLoading(false)
    }
  }
  function closeVoicePicker() {
    setVoicePickerVisible(false)
    Speech.stop()
    if (resumeHandsFreeAfterVoicePickerRef.current) {
      resumeHandsFreeAfterVoicePickerRef.current = false
      setTimeout(() => voiceAssistant?.toggleHandsFree?.(), 350)
    }
  }
  async function chooseSpeechVoice(voice) {
    if (!voiceAssistant?.selectSpeechVoice) {
      setVoicePickerError('Voice settings are not ready. Close this menu and try again.')
      return
    }
    try {
      await voiceAssistant.selectSpeechVoice(voice.identifier)
      setSelectedVoiceIdentifier(voice.identifier)
      setVoicePickerError('')
    } catch (e) {
      setVoicePickerError(e.message || 'This voice could not be saved.')
      return
    }
    try {
      await Speech.stop()
      Speech.speak(VOICE_PREVIEW_TEXT, {
        language: voice.language || 'en-IN',
        voice: voice.identifier,
        rate: 0.95,
        onError: (e) => setVoicePickerError(`Voice saved, but preview failed: ${e.message || 'the device could not play it.'}`),
      })
    } catch (e) {
      setVoicePickerError(`Voice saved, but preview failed: ${e.message || 'the device could not play it.'}`)
    }
  }
  function openApply(job) {
    setOffer(job); offerRef.current = job; setResumeChoiceOpen(true)
    api.savedResumes().then(setSaved).catch(() => setSaved([]))
  }
  async function openJob(job) {
    setSelected(job)
    try { const detail = await api.job(job.id); setSelected(detail); selectedRef.current = detail }
    catch (e) { setError(e.message) }
  }
  async function feedback(job, rating) {
    try { await api.feedback(job.id, rating); await loadJobs(filtersRef.current); if (selected?.id === job.id) setSelected({ ...selected, user_feedback: rating }) }
    catch (e) { setError(e.message) }
  }

  return <SafeAreaView style={styles.screen}>
    <StatusBar barStyle="dark-content" backgroundColor={colors.canvas} />
    <FlatList style={{ backgroundColor: colors.canvas }} data={jobs} keyExtractor={(item) => String(item.id)} renderItem={({ item }) => <JobCard job={item} onPress={() => openJob(item)} />}
      contentContainerStyle={[styles.scroll, { paddingBottom: 148 }]} keyboardShouldPersistTaps="handled" ListHeaderComponent={
        <View>
          <View style={styles.hero}>
            <View pointerEvents="none" style={{ position: 'absolute', right: -48, top: 28, width: 190, height: 190, borderRadius: 95, backgroundColor: '#7c3aed', opacity: 0.2 }} />
            <View pointerEvents="none" style={{ position: 'absolute', left: 180, bottom: -96, width: 180, height: 180, borderRadius: 90, backgroundColor: '#4f46e5', opacity: 0.2 }} />
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
                <View style={styles.brandMark}><Text style={{ color: '#fff', fontSize: 13, fontWeight: '900', letterSpacing: -0.4 }}>VH</Text></View>
                <Text style={styles.brandWordmark}>VoiceHire</Text>
              </View>
              <Pressable onPress={signOut} hitSlop={10} style={{ borderColor: '#ffffff28', borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }}>
                <Text style={{ color: '#e2e8f0', fontSize: 12, fontWeight: '700' }}>Sign out</Text>
              </Pressable>
            </View>
            <Text style={{ color: '#c4b5fd', fontSize: 11, fontWeight: '800', letterSpacing: 1.35, marginTop: 23 }}>VOICE-POWERED JOB SEARCH</Text>
            <Text style={{ color: '#fff', fontSize: 27, lineHeight: 34, fontWeight: '800', letterSpacing: -0.5, marginTop: 7 }}>
              Hi {user?.name?.split(' ')[0] || 'there'}, find your next role.
            </Text>
            <Text style={{ color: '#cbd5e1', fontSize: 14, lineHeight: 21, marginTop: 7 }}>
              Tell us what you’re looking for, or search by title, skill, or company.
            </Text>
          </View>
          <View style={[styles.card, { marginTop: 14, padding: 16 }]}>
            <Text style={styles.label}>Search jobs</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput value={query} onChangeText={setQuery} onSubmitEditing={() => loadJobs({ ...filters, q: query })} placeholder="Title, skill or company" returnKeyType="search" style={[styles.input, { flex: 1 }]} />
              <Button title="Search" onPress={() => loadJobs({ ...filters, q: query })} style={{ paddingHorizontal: 14 }} />
            </View>
            {liveTranscript ? <Text style={{ color: colors.violet, fontSize: 13, lineHeight: 19, marginTop: 10 }}>Heard: {liveTranscript}</Text> : transcript ? <Text style={{ color: colors.violet, fontSize: 13, lineHeight: 19, marginTop: 10 }}>Assistant: {transcript}</Text> : null}
            <ErrorText>{error}</ErrorText>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 24 }}>
            <View>
              <Text style={styles.sectionTitle}>{total} matching jobs</Text>
              <Text style={{ color: colors.muted, fontSize: 12, marginTop: 3 }}>Find the right opportunity for you</Text>
            </View>
            <Pressable onPress={() => { setQuery(''); loadJobs({}) }} hitSlop={8} style={{ paddingVertical: 8, paddingLeft: 8 }}>
              <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>Clear filters</Text>
            </Pressable>
          </View>
          {exclusionLabels(filters).map(([key, label]) => (
            <View key={key} style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 12, backgroundColor: colors.violetSoft }}>
              <Text style={{ color: colors.violet, fontSize: 12, fontWeight: '700' }}>{label}</Text>
              <Pressable onPress={() => {
                const next = { ...filtersRef.current }
                delete next[key]
                loadJobs(next)
              }} hitSlop={8}>
                <Text style={{ color: colors.violet, fontSize: 12, fontWeight: '800' }}>Remove</Text>
              </Pressable>
            </View>
          ))}
          {busy && <ActivityIndicator color={colors.primary} style={{ margin: 16 }} />}
        </View>
      } ListEmptyComponent={!busy ? <View style={[styles.card, { alignItems: 'center', paddingVertical: 25 }]}><Text style={{ color: colors.ink, fontWeight: '700' }}>No jobs found</Text><Text style={[styles.subheading, { textAlign: 'center' }]}>Try another search to see more opportunities.</Text></View> : null} />

    <VoiceDock mode="search" listening={listening} onPress={startVoice} onLongPress={openVoicePicker} />

    <Modal visible={voicePickerVisible} transparent animationType="slide" onRequestClose={closeVoicePicker}>
      <View style={{ flex: 1, backgroundColor: '#0b102477', justifyContent: 'flex-end' }}>
        <Pressable onPress={closeVoicePicker} style={{ flex: 1 }} accessibilityLabel="Close voice selection" />
        <View style={{ backgroundColor: '#fff', paddingHorizontal: 20, paddingTop: 12, paddingBottom: 20, borderTopLeftRadius: 26, borderTopRightRadius: 26, maxHeight: '82%' }}>
          <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: '#cbd5e1', alignSelf: 'center', marginBottom: 18 }} />
          <Text style={{ color: colors.violet, fontSize: 11, fontWeight: '800', letterSpacing: 1, marginBottom: 6 }}>VOICE SETTINGS</Text>
          <Text style={styles.sectionTitle}>Choose your assistant voice</Text>
          <Text style={styles.subheading}>Select a voice to save it and hear a preview. Your choice is remembered next time voice is enabled.</Text>
          {voicePickerError ? <Text style={{ color: colors.red, fontSize: 12, marginTop: 10 }}>{voicePickerError}</Text> : null}
          {voicePickerLoading ? <ActivityIndicator color={colors.primary} style={{ margin: 22 }} /> : availableVoices.length ? <ScrollView style={{ marginTop: 12 }} keyboardShouldPersistTaps="handled">
            {availableVoices.map((voice) => {
              const category = getVoiceCategory(voice)
              const categoryLabel = category === 'female' ? 'Female voice' : category === 'male' ? 'Male voice' : 'Professional voice'
              const isSelected = selectedVoiceIdentifier === voice.identifier
              return <Pressable key={voice.identifier} onPress={() => chooseSpeechVoice(voice)} accessibilityRole="button" accessibilityState={{ selected: isSelected }} style={[styles.card, { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, marginTop: 8, borderWidth: 1, borderColor: isSelected ? colors.primary : '#e8edf5', backgroundColor: isSelected ? '#f5f3ff' : '#fff' }]}>
                <VoicePortrait category={category} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.ink, fontWeight: '800', fontSize: 14 }}>{voice.name || 'Device voice'}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12, marginTop: 3 }}>{categoryLabel} · {voice.language}</Text>
                  <Text style={{ color: colors.muted, fontSize: 11, marginTop: 2 }}>{voice.quality === 'Enhanced' ? 'Enhanced quality' : 'Installed device voice'}</Text>
                </View>
                <Text style={{ color: isSelected ? colors.primary : colors.muted, fontSize: 18, fontWeight: '800' }}>{isSelected ? '✓' : '›'}</Text>
              </Pressable>
            })}
          </ScrollView> : !voicePickerLoading ? <View style={[styles.card, { marginTop: 14, padding: 15 }]}>
            <Text style={{ color: colors.ink, fontWeight: '700' }}>No English voices found</Text>
            <Text style={[styles.subheading, { marginBottom: 0 }]}>Install an English text-to-speech voice in your device settings, then reopen this menu.</Text>
          </View> : null}
          <Button title="Done" secondary onPress={closeVoicePicker} style={{ marginTop: 12 }} />
        </View>
      </View>
    </Modal>
    <Modal visible={Boolean(selected)} animationType="slide" onRequestClose={() => setSelected(null)}>
      <SafeAreaView style={styles.screen}><ScrollView contentContainerStyle={styles.scroll}>
        <Pressable onPress={() => setSelected(null)} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 10 }}>
          <Text style={{ color: colors.primary, fontSize: 20, fontWeight: '700' }}>‹</Text>
          <Text style={{ color: colors.primary, fontSize: 13, fontWeight: '700' }}>Back to jobs</Text>
        </Pressable>
        {selected && <>
          <View style={[styles.card, { padding: 18, marginTop: 8 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={[styles.companyBadge, { backgroundColor: selected.brand_color || colors.primary }]}>
                <Text style={styles.companyInitials}>{selected.company_initials || selected.company?.slice(0, 2).toUpperCase() || 'VH'}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.sectionTitle}>{selected.title}</Text>
                <Text style={styles.subheading}>{selected.company}</Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 7, marginTop: 15, flexWrap: 'wrap' }}>
              <Text style={[styles.chip, { color: '#475569', backgroundColor: '#f1f5f9' }]}>{selected.location}</Text>
              <Text style={[styles.chip, { color: colors.primaryDark, backgroundColor: colors.indigoSoft }]}>{selected.work_mode}</Text>
              <Text style={styles.chip}>{selected.experience_label}</Text>
            </View>
            <Text style={{ color: colors.green, fontWeight: '800', fontSize: 16, marginTop: 13 }}>{selected.salary_label}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
            <Button title="Apply" onPress={() => openApply(selected)} style={{ flex: 1 }} />
            <Button title="Listen" secondary onPress={() => speak(`${selected.title} at ${selected.company}. ${selected.description || ''}`)} style={{ flex: 1 }} />
          </View>
          <Button title="🎙  Practice interview for this job" secondary onPress={() => {
            if (voiceAssistant) voiceAssistant.pendingInterview = { id: selected.id, title: `${selected.title} at ${selected.company}` }
            setSelected(null)
            navigation.navigate('Interview')
          }} style={{ marginTop: 9 }} />
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 9 }}>
            <Button title={selected.user_feedback === 1 ? '✓ Good fit' : '👍 Good fit'} secondary onPress={() => feedback(selected, 1)} style={{ flex: 1 }} />
            <Button title={selected.user_feedback === -1 ? '✓ Not for me' : 'Not for me'} secondary onPress={() => feedback(selected, -1)} style={{ flex: 1 }} />
          </View>
          {[['About this role', selected.description], ['Responsibilities', selected.responsibilities?.join('\n• ')], ['Requirements', selected.requirements?.join('\n• ')], ['Skills', selected.skills?.join(' · ')], ['Benefits', selected.benefits?.join('\n• ')], ['Company', selected.company_info?.about]].map(([title, text]) => text ? <View key={title} style={[styles.card, { padding: 17 }]}><Text style={styles.sectionTitle}>{title}</Text><Text style={{ color: '#475569', lineHeight: 22, marginTop: 9, fontSize: 14 }}>{text}</Text><Pressable onPress={() => speak(`${title}. ${text}`)} style={{ alignSelf: 'flex-start', marginTop: 11, backgroundColor: colors.indigoSoft, borderRadius: 9, paddingHorizontal: 11, paddingVertical: 7 }}><Text style={{ color: colors.primaryDark, fontWeight: '700', fontSize: 12 }}>Read aloud  ›</Text></Pressable></View> : null)}
        </>}
      </ScrollView></SafeAreaView>
    </Modal>
    <Modal visible={resumeChoiceOpen} transparent animationType="slide" onRequestClose={() => { setResumeChoiceOpen(false); setOffer(null); offerRef.current = null }}>
      <View style={{ flex: 1, backgroundColor: '#0b102477', justifyContent: 'flex-end' }}><View style={{ backgroundColor: '#fff', paddingHorizontal: 20, paddingTop: 12, paddingBottom: 20, borderTopLeftRadius: 26, borderTopRightRadius: 26, maxHeight: '85%' }}>
        <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: '#cbd5e1', alignSelf: 'center', marginBottom: 18 }} />
        <Text style={{ color: colors.violet, fontSize: 11, fontWeight: '800', letterSpacing: 1, marginBottom: 6 }}>APPLICATION</Text>
        <Text style={styles.sectionTitle}>Choose a resume</Text><Text style={styles.subheading}>For {offer?.title} · choose a tailored PDF, one you saved, or apply without one.</Text>
        <Button title={actionBusy ? 'Working…' : 'Generate tailored PDF and apply'} disabled={actionBusy} onPress={() => applyAction('generate')} style={{ marginTop: 16 }} />
        <Text style={{ marginTop: 17, color: colors.muted, fontWeight: '700' }}>SAVED RESUMES</Text>
        <ScrollView style={{ maxHeight: 200 }}>{saved.map((item) => <View key={item.id} style={[styles.card, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }]}><View style={{ flex: 1 }}><Text numberOfLines={1} style={{ fontWeight: '700', color: colors.ink }}>{item.title}</Text><Text style={{ color: colors.muted, fontSize: 12 }}>{item.company} · {item.filename}</Text></View><Pressable disabled={actionBusy} onPress={() => applyAction('saved', item.id)}><Text style={{ color: colors.primary, fontWeight: '800' }}>Use PDF</Text></Pressable></View>)}</ScrollView>
        {!saved.length && <Text style={{ color: colors.muted, marginTop: 8 }}>No saved PDFs yet. Generate one above or continue without a resume.</Text>}
        <Button title="Apply without resume" secondary disabled={actionBusy} onPress={() => applyAction('skip')} style={{ marginTop: 12 }} />
        {error.toLowerCase().includes('resume profile') && <Button title="Complete resume profile" secondary onPress={() => { setResumeChoiceOpen(false); setOffer(null); offerRef.current = null; navigation.navigate('Resume') }} style={{ marginTop: 10 }} />}
        <Pressable onPress={() => { setResumeChoiceOpen(false); setOffer(null); offerRef.current = null }} style={{ padding: 14 }}><Text style={{ textAlign: 'center', color: colors.muted }}>Cancel</Text></Pressable>
        <ErrorText>{error}</ErrorText>
      </View></View>
    </Modal>
  </SafeAreaView>
}

async function shareBlob(blob, filename) {
  const file = new File(Paths.cache, filename)
  if (file.exists) file.delete()
  await file.write(new Uint8Array(await blob.arrayBuffer()))
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', dialogTitle: 'Save your resume PDF' })
  else if (await file.canPreview()) await file.preview()
  else throw new Error('No compatible PDF viewer or sharing app is available on this device.')
}

function ApplicationsScreen() {
  const focused = useIsFocused()
  const voiceAssistant = useContext(VoiceAssistantContext)
  const [items, setItems] = useState(null)
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const itemsRef = React.useRef(items); itemsRef.current = items
  const voiceHandlerRef = React.useRef(null)
  const pendingApplicationActionRef = React.useRef(null)
  async function load() {
    try {
      setError('')
      const result = await api.applications()
      setItems(result); itemsRef.current = result
      return result
    } catch (e) { setError(e.message); return null } finally { setRefreshing(false) }
  }
  voiceHandlerRef.current = async (text, isCurrent = () => true) => {
    const speakIfCurrent = (msg) => {
      if (isCurrent()) voiceAssistant?.speakResponse?.(msg, { isCurrent })
    }
    let command = parseApplicationsVoiceCommand(text)
    const pendingAction = pendingApplicationActionRef.current
    const normalized = normalizeVoiceText(text)
    if (pendingAction && /^(?:cancel|no|nope|not now)$/.test(normalized)) {
      pendingApplicationActionRef.current = null
      speakIfCurrent('Okay, I cancelled that application lookup.')
      return true
    }
    if (pendingAction && /^(?:yes|yeah|yep|sure|okay|ok)$/.test(normalized)) {
      speakIfCurrent('Which application do you mean? Say a company name or an application number.')
      return true
    }
    if (pendingAction && command?.action === 'details' && command.index !== undefined) {
      command = { ...command, action: pendingAction }
    } else if (pendingAction && !command && !/^(?:yes|yeah|yep|no|nope|cancel|not now)$/.test(normalizeVoiceText(text))) {
      command = { action: pendingAction, query: normalizeVoiceText(text) }
    }
    if (!command) return false
    pendingApplicationActionRef.current = null
    let applications = itemsRef.current
    if (applications === null || command.action === 'refresh') {
      applications = await load()
      if (!isCurrent()) return true
      if (applications === null) {
        speakIfCurrent('I could not load your applications. Please try again in a moment.')
        return true
      }
    }
    if (!applications.length) {
      speakIfCurrent('You have not applied to any jobs yet.')
      return true
    }
    if (command.action === 'refresh') {
      speakIfCurrent(`Applications refreshed. You have ${applications.length} ${applications.length === 1 ? 'application' : 'applications'}.`)
      return true
    }
    if (command.action === 'count') {
      speakIfCurrent(`You have ${applications.length} applications. Say “read my applications” to hear their status, or ask about a numbered application.`)
      return true
    }
    if (command.action === 'status' || command.action === 'details') {
      let requestedIndex = command.index
      if (command.query) {
        const query = normalizeVoiceText(command.query)
        requestedIndex = applications.findIndex((item) =>
          normalizeVoiceText(`${item.job.title} ${item.job.company}`).includes(query))
        if (requestedIndex < 0) {
          speakIfCurrent(`I could not find an application matching ${command.query}.`)
          return true
        }
      }
      if (requestedIndex === undefined) {
        pendingApplicationActionRef.current = command.action
        speakIfCurrent('Which application do you mean? Say “what is the status of my first application” or “read my applications”.')
        return true
      }
      const index = requestedIndex === -1 ? applications.length - 1 : requestedIndex
      const application = applications[index]
      if (!application) {
        speakIfCurrent(`There is no application number ${index + 1}.`)
        return true
      }
      const job = application.job
      const resume = application.resume ? ` The resume used was ${application.resume.filename}.` : ''
      speakIfCurrent(`Application ${index + 1}: ${job.title} at ${job.company}. Current status: ${application.status}.${resume}`)
      return true
    }
    const lines = applications.slice(0, 5).map((item, index) =>
      `Number ${index + 1}, ${item.job.title} at ${item.job.company}, status ${item.status}.`)
    const extra = applications.length > lines.length ? ` There are ${applications.length - lines.length} more.` : ''
    speakIfCurrent(`You have ${applications.length} applications. ${lines.join(' ')}${extra}`)
    return true
  }
  useEffect(() => { load() }, [])
  useEffect(() => {
    if (!focused || !voiceAssistant) return undefined
    const handler = (text, isCurrent) => voiceHandlerRef.current(text, isCurrent)
    return registerPageCommandHandler(voiceAssistant, handler)
  }, [focused, voiceAssistant])
  useEffect(() => {
    if (!focused) pendingApplicationActionRef.current = null
  }, [focused])
  return <SafeAreaView style={styles.screen}><FlatList data={items || []} keyExtractor={(x) => String(x.job.id)} refreshing={refreshing} onRefresh={() => { setRefreshing(true); load() }} contentContainerStyle={[styles.scroll, { paddingBottom: 124 }]}
    ListHeaderComponent={<><ScreenHeader icon="✓" title="My applications" description="Keep track of the roles you’ve applied to from VoiceHire." /><ErrorText>{error}</ErrorText>{items === null && <ActivityIndicator color={colors.primary} style={{ margin: 25 }} />}</>}
    ListEmptyComponent={items && <View style={[styles.card, { alignItems: 'center', paddingVertical: 26 }]}><Text style={{ color: colors.primary, fontSize: 25, fontWeight: '800' }}>✓</Text><Text style={{ fontWeight: '800', color: colors.ink, marginTop: 8 }}>No applications yet</Text><Text style={[styles.subheading, { textAlign: 'center' }]}>Search for a job and apply by voice or button.</Text></View>}
    renderItem={({ item }) => <View style={[styles.card, { padding: 15 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={[styles.companyBadge, { backgroundColor: item.job.brand_color || colors.primary }]}><Text style={styles.companyInitials}>{item.job.company_initials || item.job.company?.slice(0, 2).toUpperCase() || 'VH'}</Text></View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 15, fontWeight: '800', color: colors.ink }}>{item.job.title}</Text>
          <Text style={{ color: colors.muted, fontSize: 13, marginTop: 3 }}>{item.job.company} · {item.job.location}</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 }}>
        <Text style={[styles.chip, { color: colors.green, backgroundColor: colors.greenBg }]}>{item.status}</Text>
        <Text style={{ color: colors.muted, fontSize: 11 }}>{String(item.applied_at).slice(0, 16)}</Text>
      </View>
      {item.resume && <Text style={{ color: colors.violet, marginTop: 12, fontSize: 12 }}>Resume associated: {item.resume.filename}</Text>}
    </View>} /><VoiceDock onPress={() => voiceAssistant?.toggleHandsFree?.()} /></SafeAreaView>
}

function ResumeProfileScreen() {
  const focused = useIsFocused()
  const voiceAssistant = useContext(VoiceAssistantContext)
  const [profile, setProfile] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [dictating, setDictating] = useState(null)
  const dictatingRef = React.useRef(null)
  const activeFieldRef = React.useRef(null)
  const profileRef = React.useRef(profile); profileRef.current = profile
  const savedProfileRef = React.useRef(null)
  const pendingProfileFieldRef = React.useRef(null)
  const pendingProfileQuestionRef = React.useRef(null)
  const pendingProfileValueRef = React.useRef('')
  const profileLoadPromiseRef = React.useRef(null)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const voiceHandlerRef = React.useRef(null)
  async function loadProfile() {
    if (profileRef.current) return profileRef.current
    if (!profileLoadPromiseRef.current) {
      profileLoadPromiseRef.current = api.resumeProfile().then((result) => {
        profileRef.current = result
        savedProfileRef.current = result
        setProfile(result)
        return result
      }).finally(() => { profileLoadPromiseRef.current = null })
    }
    return profileLoadPromiseRef.current
  }
  useEffect(() => {
    loadProfile().catch((e) => setError(e.message))
  }, [])
  useEffect(() => {
    if (!focused) {
      pendingProfileFieldRef.current = null
      pendingProfileQuestionRef.current = null
      pendingProfileValueRef.current = ''
    }
  }, [focused])
  useSpeechRecognitionEvent('start', () => {})
  useSpeechRecognitionEvent('result', (event) => {
    if (!focused || voiceAssistant?.handsFreeEnabled) return
    const text = event.results?.[0]?.transcript
    const field = dictatingRef.current
    if (event.isFinal && text && field) {
      const current = profileRef.current || {}
      const updated = { ...current, [field]: `${current[field] ? `${current[field]} ` : ''}${text}` }
      profileRef.current = updated
      setProfile(updated)
      setHasUnsavedChanges(true)
      setNotice('Profile draft updated. Save your changes when you are ready.')
      setDictating(null)
      dictatingRef.current = null
    }
  })
  useSpeechRecognitionEvent('end', () => {
    if (!voiceAssistant?.handsFreeEnabled) {
      setDictating(null)
      dictatingRef.current = null
      if (focused) void deactivateVoiceAudioSession()
    }
  })
  useSpeechRecognitionEvent('error', () => {
    if (focused && !voiceAssistant?.handsFreeEnabled) {
      setDictating(null)
      dictatingRef.current = null
      void deactivateVoiceAudioSession()
    }
  })
  async function dictate(field) {
    if (voiceAssistant?.handsFreeEnabled) { setError('Pause the voice assistant with the microphone dock before dictating into a resume field.'); return }
    try {
      const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync()
      if (!permission.granted) return setError('Allow microphone permission to dictate.')
      setError('')
      await voiceAssistant?.stopSpeaking?.()
      await Speech.stop().catch(() => {})
      await activateVoiceAudioSession()
      setDictating(field)
      dictatingRef.current = field
      ExpoSpeechRecognitionModule.start({ lang: 'en-IN', interimResults: true, continuous: false, addsPunctuation: true })
    } catch (e) {
      void deactivateVoiceAudioSession()
      setError(e.message)
    }
  }
  async function persistProfile(value) {
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await api.saveResumeProfile(value)
      profileRef.current = result
      savedProfileRef.current = result
      setProfile(result)
      setHasUnsavedChanges(false)
      setNotice('Your resume profile is saved for future applications.')
      return true
    } catch (e) { setError(e.message); return false } finally { setBusy(false) }
  }
  async function save() { await persistProfile(profileRef.current) }
  const lastChangeRef = React.useRef(null)
  const lastDiscardedRef = React.useRef(null)
  const hasUnsavedChangesRef = React.useRef(hasUnsavedChanges); hasUnsavedChangesRef.current = hasUnsavedChanges
  const fieldLabel = (field) => PROFILE_FIELDS.find(([key]) => key === field)?.[1] || field
  function clearPendingProfileQuestions() {
    pendingProfileFieldRef.current = null
    pendingProfileQuestionRef.current = null
    pendingProfileValueRef.current = ''
  }
  function askForProfileValue(field, isCurrent = () => true) {
    pendingProfileQuestionRef.current = null
    pendingProfileFieldRef.current = field
    const examples = {
      email: ' You can spell it like “ravi dot kumar at gmail dot com”.',
      phone: ' Say the digits, for example “nine eight seven six…”.',
      skills: ' For example, “Python, SQL and Power BI”.',
    }
    if (isCurrent()) voiceAssistant?.speakResponse?.(`What should I set your ${fieldLabel(field)} to?${examples[field] || ''}`, { isCurrent })
    return true
  }
  function askForProfileField(value = '', isCurrent = () => true) {
    pendingProfileFieldRef.current = null
    pendingProfileQuestionRef.current = 'field'
    pendingProfileValueRef.current = value
    if (isCurrent()) voiceAssistant?.speakResponse?.('Which profile field would you like to update? For example, say “name”, “phone number”, or “skills”.', { isCurrent })
    return true
  }
  async function currentProfileForVoice(isCurrent, failMessage) {
    let profile = profileRef.current
    if (!profile) {
      try {
        profile = await loadProfile()
      } catch (e) {
        if (!isCurrent()) return null
        setError(e.message)
        voiceAssistant?.speakResponse?.(failMessage, { isCurrent })
        return null
      }
    }
    if (!isCurrent()) return null
    if (!profile) {
      setError('Your resume profile could not be loaded. Please try again.')
      voiceAssistant?.speakResponse?.('Your profile could not be loaded. Please check the message on screen.', { isCurrent })
    }
    return profile
  }
  /** Puts a change in the draft (never saves without a yes) and tells the user what happened. */
  async function stageProfileChange(field, value, message, isCurrent = () => true) {
    const profile = await currentProfileForVoice(isCurrent, 'I could not load your profile, so I could not update it. Please check the message on screen.')
    if (!profile) return true
    lastChangeRef.current = { field, previous: profile[field] || '' }
    const updated = { ...profile, [field]: value }
    profileRef.current = updated
    setProfile(updated)
    setHasUnsavedChanges(true)
    hasUnsavedChangesRef.current = true
    setNotice('Profile draft updated. It is not saved yet.')
    clearPendingProfileQuestions()
    voiceAssistant?.speakResponse?.(`${message} Should I save it now? Say yes to save, no to keep editing, or “discard changes”.`, { isCurrent })
    return true
  }
  async function stageProfileUpdate(field, rawValue, isCurrent = () => true) {
    const { value, warning } = normalizeProfileValue(field, rawValue)
    if (!value) return askForProfileValue(field, isCurrent)
    // emails are spelled letter by letter to confirm them; phone numbers are grouped digit by digit by toSpeech()
    const spoken = field === 'email'
      ? value.split('').map((c) => (/\d/.test(c) ? spellDigits(c) : c)).join(' ').replace(/ \. /g, ' dot ').replace(/ @ /g, ' at ')
      : value
    const message = `I set your ${fieldLabel(field)} to ${spoken}.${warning ? ` Note: ${warning} Say it again to correct it.` : ''}`
    return stageProfileChange(field, value, message, isCurrent)
  }
  voiceHandlerRef.current = async (text, isCurrent = () => true) => {
    const speakIfCurrent = (msg) => {
      if (isCurrent()) voiceAssistant?.speakResponse?.(msg, { isCurrent })
    }
    const normalized = normalizeVoiceText(text)
    const unsaved = hasUnsavedChangesRef.current
    if (unsaved && isAffirmative(text) && !pendingProfileFieldRef.current && pendingProfileQuestionRef.current !== 'field') {
      clearPendingProfileQuestions()
      const saved = await persistProfile(profileRef.current)
      speakIfCurrent(saved ? 'Your profile changes are saved.' : 'I could not save your profile changes. Please check the error on screen.')
      return true
    }
    if (unsaved && isNegative(text) && !pendingProfileFieldRef.current && pendingProfileQuestionRef.current !== 'field') {
      clearPendingProfileQuestions()
      speakIfCurrent('Okay, I will keep the changes as a draft. Say “save my profile” when you are ready.')
      return true
    }
    if (/^(?:undo|undo that|undo it|undo the last change|undo last change|revert that|revert the last change|put it back|bring (?:it|them|my changes) back|undo (?:the )?discard)(?: please)?$/.test(normalized)) {
      clearPendingProfileQuestions()
      if (lastDiscardedRef.current) {
        const draft = lastDiscardedRef.current
        lastDiscardedRef.current = null
        profileRef.current = draft
        setProfile(draft)
        setHasUnsavedChanges(true)
        hasUnsavedChangesRef.current = true
        setNotice('Your discarded changes are back. They are not saved yet.')
        speakIfCurrent('I brought back the changes you discarded. Say “save my profile” to keep them.')
        return true
      }
      const last = lastChangeRef.current
      if (!last || !profileRef.current) {
        speakIfCurrent('There is no recent voice change to undo.')
        return true
      }
      lastChangeRef.current = null
      const restored = { ...profileRef.current, [last.field]: last.previous }
      profileRef.current = restored
      setProfile(restored)
      const stillChanged = PROFILE_FIELDS.some(([key]) => (restored[key] || '') !== (savedProfileRef.current?.[key] || ''))
      setHasUnsavedChanges(stillChanged)
      hasUnsavedChangesRef.current = stillChanged
      setNotice(stillChanged ? 'Last change undone. Other changes are still unsaved.' : 'Last change undone.')
      speakIfCurrent(`I undid the change to your ${fieldLabel(last.field)}.`)
      return true
    }
    if (isProfileDiscardRequest(text)) {
      clearPendingProfileQuestions()
      if (!unsaved || !savedProfileRef.current) {
        speakIfCurrent('There are no unsaved profile changes to discard.')
        return true
      }
      lastDiscardedRef.current = profileRef.current
      const restored = { ...savedProfileRef.current }
      profileRef.current = restored
      setProfile(restored)
      setHasUnsavedChanges(false)
      hasUnsavedChangesRef.current = false
      lastChangeRef.current = null
      setNotice('Unsaved profile changes were discarded.')
      speakIfCurrent('Done. I discarded your unsaved changes, and your profile is back to the last saved version. Say undo if that was a mistake.')
      return true
    }
    if (isProfileReadRequest(text)) {
      clearPendingProfileQuestions()
      const details = await currentProfileForVoice(isCurrent, 'I could not load your resume profile. Please check the message on screen.')
      if (!details) return true
      const summary = PROFILE_FIELDS
        .filter(([key]) => details[key])
        .map(([key, label]) => `${label}: ${details[key]}`)
        .join('. ')
      const missing = PROFILE_FIELDS.filter(([key]) => !String(details[key] || '').trim()).map(([, label]) => label)
      const gaps = missing.length ? ` Still empty: ${missing.join(', ')}.` : ''
      speakIfCurrent(summary ? `Here is your resume profile. ${summary}.${gaps}` : 'Your resume profile is empty. Say “update my name to …” to start filling it in.')
      return true
    }
    if (isProfileSaveRequest(text)) {
      clearPendingProfileQuestions()
      const details = await currentProfileForVoice(isCurrent, 'I could not load your profile, so I could not save it. Please check the message on screen.')
      if (!details) return true
      const saved = await persistProfile(details)
      speakIfCurrent(saved ? 'Your resume profile is saved.' : 'I could not save your resume profile. Please check the error on screen.')
      return true
    }

    const command = parseProfileCommand(text, { onProfilePage: true })
    if (command) clearPendingProfileQuestions()
    if (!command && isProfileEditRequest(text)) return askForProfileField('', isCurrent)

    // "open the skills section", "choose the email field", "go to phone", "select this section"
    const focus = !command && normalized
      .replace(/^(?:(?:ok|okay|so|now|please|then|and|can you|could you|i want to|let me)\s+)+/, '')
      .match(/^(?:open|go to|go into|select|choose|pick|edit|jump to|move to|focus(?: on)?|tap(?: on)?|click(?: on)?|show(?: me)?|take me to)\s+(?:the\s+|my\s+)?(.*?)(?:\s+(?:section|field|box|part|input|area|tab))?(?:\s+please)?$/)
    if (focus) {
      const target = focus[1].trim()
      if (!target || /^(?:this|that|it|one|a)$/.test(target)) {
        if (activeFieldRef.current && /^(?:this|that|it)$/.test(target)) return askForProfileValue(activeFieldRef.current, isCurrent)
        return askForProfileField('', isCurrent)
      }
      const field = getProfileFieldKey(target)
      if (field) {
        activeFieldRef.current = field
        return askForProfileValue(field, isCurrent)
      }
    }

    // answers to a question we asked ("Which field?" / "What should I set it to?")
    if (!command && pendingProfileQuestionRef.current === 'field') {
      const field = getProfileFieldKey(text)
      if (!field) {
        speakIfCurrent('Please name a profile field: full name, email, phone, location, LinkedIn, GitHub, portfolio, education, skills, experience, or projects. Or say cancel.')
        return true
      }
      const pendingValue = pendingProfileValueRef.current
      pendingProfileQuestionRef.current = null
      pendingProfileValueRef.current = ''
      if (pendingValue) return stageProfileUpdate(field, pendingValue, isCurrent)
      return askForProfileValue(field, isCurrent)
    }
    if (!command && pendingProfileFieldRef.current) {
      if (/^(?:cancel|cancel that|never ?mind|forget it|skip|skip it)(?: please)?$/.test(normalized)) {
        pendingProfileFieldRef.current = null
        speakIfCurrent('Okay, I cancelled that field update.')
        return true
      }
      if (isAffirmative(text) || isNegative(text)) return askForProfileValue(pendingProfileFieldRef.current, isCurrent)
      return stageProfileUpdate(pendingProfileFieldRef.current, text, isCurrent)
    }
    if (!command) return false

    const field = command.field || activeFieldRef.current
    if (!field) return askForProfileField(command.value, isCurrent)
    const label = fieldLabel(field)

    if (command.mode === 'query') {
      const details = await currentProfileForVoice(isCurrent, 'I could not load your resume profile. Please check the message on screen.')
      if (!details) return true
      const value = String(details[field] || '').trim()
      speakIfCurrent(value ? `Your ${label} is ${value}.` : `Your ${label} is empty. Say “update my ${label.toLowerCase()} to …” to add it.`)
      return true
    }
    if (command.mode === 'clear') {
      const details = await currentProfileForVoice(isCurrent, 'I could not load your profile, so I could not update it.')
      if (!details) return true
      if (!String(details[field] || '').trim()) {
        speakIfCurrent(`Your ${label} is already empty.`)
        return true
      }
      return stageProfileChange(field, '', `I cleared your ${label}.`, isCurrent)
    }
    if (command.mode === 'append') {
      if (!command.value) return askForProfileValue(field, isCurrent)
      const details = await currentProfileForVoice(isCurrent, 'I could not load your profile, so I could not update it.')
      if (!details) return true
      const result = appendProfileList(details[field], command.value, field)
      if (!result.added.length) {
        speakIfCurrent(`${result.duplicates.join(' and ') || command.value} is already in your ${label}.`)
        return true
      }
      const also = result.duplicates.length ? ` ${result.duplicates.join(' and ')} was already there.` : ''
      return stageProfileChange(field, result.value, `I added ${result.added.join(' and ')} to your ${label}.${also}`, isCurrent)
    }
    if (command.mode === 'remove') {
      const details = await currentProfileForVoice(isCurrent, 'I could not load your profile, so I could not update it.')
      if (!details) return true
      const result = removeFromProfileList(details[field], command.value, field)
      if (!result.removed.length) {
        const current = String(details[field] || '').trim()
        speakIfCurrent(`I couldn't find ${command.value} in your ${label}.${current ? ` Your ${label} currently: ${current}.` : ''}`)
        return true
      }
      return stageProfileChange(field, result.value, `I removed ${result.removed.join(' and ')} from your ${label}.`, isCurrent)
    }
    // set
    if (!command.value) return askForProfileValue(field, isCurrent)
    if (/\b(?:and (?:then |also )?)(?:update|change|set|edit)\s+(?:my\s+)?(?:profile\s+)?(?:full name|name|email|phone|mobile|linkedin|github|portfolio|skills?|experience|education|projects?|location)\b/i.test(command.value)) {
      speakIfCurrent('For accuracy, please update one profile field at a time.')
      return true
    }
    return stageProfileUpdate(field, command.value, isCurrent)
  }
  useEffect(() => {
    if (!focused || !voiceAssistant) return undefined
    const handler = (text, isCurrent) => voiceHandlerRef.current(text, isCurrent)
    return registerPageCommandHandler(voiceAssistant, handler)
  }, [focused, voiceAssistant])
  return <SafeAreaView style={styles.screen}><KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}><ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: 124 }]}>
    <ScreenHeader icon="▤" title="Resume profile" description="Add your details once. VoiceHire uses them to tailor resumes for each application." />
    <ErrorText>{error}</ErrorText>
    {notice ? <View style={{ marginTop: 12, marginBottom: 4, padding: 12, borderRadius: 12, backgroundColor: hasUnsavedChanges ? '#fff7ed' : colors.greenBg, borderWidth: 1, borderColor: hasUnsavedChanges ? '#fed7aa' : '#a7f3d0' }}><Text style={{ color: hasUnsavedChanges ? '#9a3412' : colors.green, fontWeight: '700', fontSize: 13 }}>{notice}</Text></View> : null}
    {hasUnsavedChanges ? <Text style={{ color: '#9a3412', fontSize: 12, lineHeight: 18, marginBottom: 8 }}>These changes are not saved yet. Say “save my profile” or “discard changes”.</Text> : null}
    {!profile ? <ActivityIndicator color={colors.primary} style={{ margin: 24 }} /> : <View style={[styles.card, { marginTop: 0, padding: 18 }]}>
      {PROFILE_FIELDS.map(([key, label]) => <View key={key}>
        <Field label={label} value={profile[key] || ''} multiline={['education', 'skills', 'experience', 'projects'].includes(key)} keyboardType={key === 'email' ? 'email-address' : 'default'} autoCapitalize={key === 'email' ? 'none' : 'sentences'} onFocus={() => { activeFieldRef.current = key }} onChangeText={(value) => {
          const updated = { ...(profileRef.current || {}), [key]: value }
          profileRef.current = updated
          setProfile(updated)
          setHasUnsavedChanges(true)
          setNotice('Profile draft updated. Save your changes when you are ready.')
        }} />
        <Pressable onPress={() => dictate(key)} accessibilityRole="button" style={{ alignSelf: 'flex-start', marginTop: 7, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 9, backgroundColor: dictating === key ? colors.redBg : colors.indigoSoft }}>
          <Text style={{ color: dictating === key ? colors.red : colors.primaryDark, fontSize: 11, fontWeight: '700' }}>{dictating === key ? 'Listening…' : '🎙  Dictate this field'}</Text>
        </Pressable>
      </View>)}
      <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18, marginTop: 18 }}>Skills and accomplishments are never invented from a job description. Your profile is private to your account.</Text>
      <Button title={busy ? 'Saving…' : 'Save resume profile'} disabled={busy || !profile} onPress={save} style={{ marginTop: 18 }} />
    </View>}
  </ScrollView></KeyboardAvoidingView><VoiceDock onPress={() => voiceAssistant?.toggleHandsFree?.()} /></SafeAreaView>
}

function SavedResumesScreen() {
  const focused = useIsFocused()
  const voiceAssistant = useContext(VoiceAssistantContext)
  const [items, setItems] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(null)
  const itemsRef = React.useRef(items); itemsRef.current = items
  const voiceHandlerRef = React.useRef(null)
  async function load() {
    try {
      const result = await api.savedResumes()
      setItems(result); itemsRef.current = result; setError('')
    } catch (e) { setError(e.message) }
  }
  useEffect(() => { load() }, [])
  async function download(item) {
    setBusy(item.id); setError('')
    try { const result = await api.downloadResume(item.id); await shareBlob(result.data, item.filename); return true }
    catch (e) { setError(e.message); return false } finally { setBusy(null) }
  }
  voiceHandlerRef.current = async (text, isCurrent = () => true) => {
    const speakIfCurrent = (msg) => {
      if (isCurrent()) voiceAssistant?.speakResponse?.(msg, { isCurrent })
    }
    if (isSavedResumesRequest(text)) {
      let resumes = itemsRef.current
      if (resumes === null) {
        resumes = await api.savedResumes()
        setItems(resumes); itemsRef.current = resumes
      }
      if (!isCurrent()) return true
      if (!resumes.length) {
        speakIfCurrent('You do not have any saved resumes yet.')
      } else {
        const names = resumes.slice(0, 5).map((item, index) => `Number ${index + 1}, ${item.title} for ${item.company}.`)
        speakIfCurrent(`You have ${resumes.length} saved resumes. ${names.join(' ')}`)
      }
      return true
    }
    const request = parseSavedResumeDownload(text)
    if (!request) {
      if (/^(?:how many)\b.*\bresumes?\b/.test(normalizeVoiceText(text))) {
        const resumes = itemsRef.current ?? await api.savedResumes()
        speakIfCurrent(`You have ${resumes.length} saved ${resumes.length === 1 ? 'resume' : 'resumes'}.`)
        return true
      }
      return false
    }
    if (request.ambiguous) {
      speakIfCurrent('Which saved resume do you mean? Say “download my latest resume”, “download resume 2”, or “download the resume for” and a company name.')
      return true
    }
    let resumes = itemsRef.current
    if (resumes === null) {
      resumes = await api.savedResumes()
      setItems(resumes); itemsRef.current = resumes
    }
    if (!isCurrent()) return true
    if (!resumes.length) {
      speakIfCurrent('You do not have any saved resumes yet. Generate one when you apply for a job.')
      return true
    }
    // the list is newest first
    let index = request.index === -1 ? resumes.length - 1 : request.index
    if (request.query) {
      const query = normalizeVoiceText(request.query)
      index = resumes.findIndex((item) => normalizeVoiceText(`${item.title} ${item.company}`).includes(query))
      if (index < 0) {
        speakIfCurrent(`I could not find a saved resume for ${request.query}. Say “show my saved resumes” to hear the list.`)
        return true
      }
    }
    const resume = resumes[index]
    if (!resume) {
      speakIfCurrent(`There is no resume number ${index + 1}. You have ${resumes.length} saved ${resumes.length === 1 ? 'resume' : 'resumes'}.`)
      return true
    }
    speakIfCurrent(`Opening share options for ${resume.title}.`)
    await download(resume)
    return true
  }
  useEffect(() => {
    if (!focused || !voiceAssistant) return undefined
    const handler = (text, isCurrent) => voiceHandlerRef.current(text, isCurrent)
    return registerPageCommandHandler(voiceAssistant, handler)
  }, [focused, voiceAssistant])
  return <SafeAreaView style={styles.screen}><FlatList data={items || []} keyExtractor={(x) => String(x.id)} contentContainerStyle={[styles.scroll, { paddingBottom: 124 }]} onRefresh={load} refreshing={items === null}
    ListHeaderComponent={<><ScreenHeader icon="▧" title="My resumes" description="Your job-tailored PDFs are saved here and ready to download." /><ErrorText>{error}</ErrorText>{items === null && !error ? <ActivityIndicator color={colors.primary} style={{ margin: 24 }} /> : null}</>}
    ListEmptyComponent={items && <View style={[styles.card, { alignItems: 'center', paddingVertical: 26 }]}><Text style={{ color: colors.primary, fontSize: 23, fontWeight: '800' }}>PDF</Text><Text style={{ fontWeight: '800', color: colors.ink, marginTop: 8 }}>No saved resumes yet</Text><Text style={[styles.subheading, { textAlign: 'center' }]}>Generate a tailored resume when applying for a job.</Text></View>}
    renderItem={({ item }) => <View style={[styles.card, { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }]}>
      <View style={{ width: 44, height: 44, borderRadius: 13, backgroundColor: colors.violetSoft, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: colors.violet, fontSize: 11, fontWeight: '800' }}>PDF</Text></View>
      <View style={{ flex: 1 }}><Text style={{ color: colors.ink, fontWeight: '800' }}>{item.title}</Text><Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>{item.company} · {item.filename}</Text></View>
      <Pressable disabled={busy !== null} onPress={() => download(item)} style={[styles.secondaryButton, { minHeight: 38, paddingHorizontal: 10, opacity: busy !== null && busy !== item.id ? 0.55 : 1 }]}>
        <Text style={styles.secondaryText}>{busy === item.id ? '…' : 'Download'}</Text>
      </Pressable>
    </View>} /><VoiceDock onPress={() => voiceAssistant?.toggleHandsFree?.()} /></SafeAreaView>
}

const VERDICT_STYLE = {
  correct: { color: colors.green, backgroundColor: colors.greenBg },
  'partly correct': { color: '#9a3412', backgroundColor: '#fff7ed' },
  incorrect: { color: colors.red, backgroundColor: colors.redBg },
  skipped: { color: '#475569', backgroundColor: '#f1f5f9' },
}
const SCORE_LEAD = { 5: 'Excellent!', 4: 'Good answer!', 3: 'Not bad.', 2: "That's partly right.", 1: 'Not quite.' }

function InterviewScreen() {
  const focused = useIsFocused()
  const voiceAssistant = useContext(VoiceAssistantContext)
  const [phase, setPhase] = useState('setup') // setup | loading | question | evaluating | feedback | done
  const [role, setRole] = useState('')
  const [choices, setChoices] = useState([])
  const [chosenJob, setChosenJob] = useState(null)
  const [session, setSession] = useState(null)
  const [index, setIndex] = useState(0)
  const [answer, setAnswer] = useState('')
  const [results, setResults] = useState([])
  const [mood, setMood] = useState('neutral')
  const [talking, setTalking] = useState(false)
  const [error, setError] = useState('')
  const [dictating, setDictating] = useState(false)
  const phaseRef = React.useRef(phase); phaseRef.current = phase
  const sessionRef = React.useRef(session); sessionRef.current = session
  const indexRef = React.useRef(index); indexRef.current = index
  const resultsRef = React.useRef(results); resultsRef.current = results
  const roleRef = React.useRef(role); roleRef.current = role
  const chosenJobRef = React.useRef(chosenJob); chosenJobRef.current = chosenJob
  const answerRef = React.useRef('')
  const flushTimerRef = React.useRef(null)
  const dictatingRef = React.useRef(false)
  const awaitingRoleRef = React.useRef(false)
  const lastSpokenRef = React.useRef('')
  const voiceHandlerRef = React.useRef(null)

  const setAnswerText = (value) => { answerRef.current = value; setAnswer(value) }
  function say(text, nextMood) {
    if (nextMood) setMood(nextMood)
    lastSpokenRef.current = text
    if (voiceAssistant?.speakResponse) voiceAssistant.speakResponse(text, { natural: false })
    else Speech.speak(toSpeech(text), { language: 'en-IN', rate: 0.96 })
  }
  const capturing = (value) => { if (voiceAssistant) voiceAssistant.interviewCapturing = value }

  // the face talks while the assistant speaks
  useEffect(() => {
    if (!voiceAssistant) return undefined
    const listener = (status) => setTalking(status.voiceState === VOICE_STATE.SPEAKING)
    voiceAssistant.listeners.add(listener)
    return () => voiceAssistant.listeners.delete(listener)
  }, [voiceAssistant])

  // jobs to practise for: the job open on Find jobs, then the jobs you applied to
  useEffect(() => {
    if (!focused) return
    const open = voiceAssistant?.currentJob
    api.applications().then((apps) => {
      const list = [open, ...apps.map((a) => a.job)].filter(Boolean)
      setChoices(list.filter((job, i) => list.findIndex((other) => other.id === job.id) === i).slice(0, 8))
    }).catch(() => setChoices(open ? [open] : []))
    const pending = voiceAssistant?.pendingInterview
    if (pending) {
      voiceAssistant.pendingInterview = null
      startInterview({ jobId: pending.id, label: pending.title })
    }
  }, [focused])

  useEffect(() => {
    if (!focused) {
      capturing(false)
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current)
    } else {
      capturing(phaseRef.current === 'question' || awaitingRoleRef.current)
    }
  }, [focused])
  useEffect(() => () => { capturing(false); if (flushTimerRef.current) clearTimeout(flushTimerRef.current) }, [])

  async function startInterview({ jobId = null, role: roleName = '', label = '' } = {}) {
    awaitingRoleRef.current = false
    const name = label || roleName || 'this role'
    setError(''); setResults([]); setIndex(0); setAnswerText(''); setSession(null)
    setPhase('loading'); capturing(false)
    say(`Great, let's do a mock interview for ${name}. I'm preparing five questions. One moment.`, 'thinking')
    try {
      const res = await api.interviewQuestions({ jobId, role: roleName })
      if (!res?.questions?.length) throw new Error('No questions were generated. Please try again.')
      setSession(res); sessionRef.current = res
      askQuestion(0, res)
    } catch (e) {
      setPhase('setup'); setMood('concerned')
      setError(e.message || 'Could not start the interview.')
      say('Sorry, I could not prepare the interview right now. Please try again.', 'concerned')
    }
  }

  function askQuestion(i, current = sessionRef.current) {
    const question = current?.questions?.[i]
    if (!question) return finish()
    setIndex(i); indexRef.current = i
    setAnswerText('')
    setPhase('question'); phaseRef.current = 'question'
    capturing(true)
    say(`Question ${i + 1} of ${current.questions.length}. ${question.question}`, 'listening')
  }

  async function submitAnswer(text = answerRef.current) {
    if (flushTimerRef.current) { clearTimeout(flushTimerRef.current); flushTimerRef.current = null }
    if (phaseRef.current !== 'question') return
    const current = sessionRef.current
    const question = current?.questions?.[indexRef.current]
    const spoken = String(text || '').trim()
    if (!question) return
    if (spoken.split(/\s+/).length < 2) {
      say("I didn't catch an answer. Take your time and answer when you're ready, or say skip.", 'listening')
      return
    }
    setPhase('evaluating'); phaseRef.current = 'evaluating'
    capturing(false)
    setMood('thinking')
    try {
      const evaluation = await api.interviewEvaluate({
        role: current.role, question: question.question, answer: spoken, key_points: question.key_points || [],
      })
      const next = [...resultsRef.current, { question, answer: spoken, evaluation }]
      setResults(next); resultsRef.current = next
      const score = Number(evaluation.score) || 1
      const feedbackMood = score >= 4 ? 'happy' : score === 3 ? 'encouraging' : 'concerned'
      setPhase('feedback'); phaseRef.current = 'feedback'
      const last = indexRef.current + 1 >= current.questions.length
      const parts = [
        `${SCORE_LEAD[score] || ''} You scored ${score} out of 5.`,
        evaluation.feedback,
        evaluation.correction ? `Correction: ${evaluation.correction}` : '',
        score <= 3 && evaluation.better_answer ? `A stronger answer could be: ${evaluation.better_answer}` : '',
        last ? 'That was the last question. Say finish to hear your results.' : 'Say next question when you are ready.',
      ]
      say(parts.filter(Boolean).join(' '), feedbackMood)
    } catch (e) {
      setPhase('question'); phaseRef.current = 'question'
      capturing(true)
      setError(e.message || 'Could not check that answer.')
      say('Sorry, I could not check that answer. Please try again.', 'concerned')
    }
  }

  function skipQuestion() {
    const current = sessionRef.current
    const question = current?.questions?.[indexRef.current]
    if (!question) return
    const next = [...resultsRef.current, { question, answer: '', evaluation: { score: 0, verdict: 'skipped', feedback: 'Skipped.', correction: '', better_answer: '' } }]
    setResults(next); resultsRef.current = next
    if (indexRef.current + 1 >= current.questions.length) finish()
    else askQuestion(indexRef.current + 1)
  }

  function nextQuestion() {
    const current = sessionRef.current
    if (!current) return
    if (indexRef.current + 1 >= current.questions.length) finish()
    else askQuestion(indexRef.current + 1)
  }

  function finish() {
    capturing(false)
    if (flushTimerRef.current) clearTimeout(flushTimerRef.current)
    const done = resultsRef.current
    setPhase('done'); phaseRef.current = 'done'
    if (!done.length) {
      setPhase('setup')
      say('Okay, I ended the interview. Say start a mock interview whenever you want to practise.', 'neutral')
      return
    }
    const total = done.reduce((sum, r) => sum + (Number(r.evaluation.score) || 0), 0)
    const max = (sessionRef.current?.questions?.length || done.length) * 5
    const answered = done.filter((r) => r.evaluation.verdict !== 'skipped')
    const best = [...answered].sort((a, b) => b.evaluation.score - a.evaluation.score)[0]
    const worst = [...answered].sort((a, b) => a.evaluation.score - b.evaluation.score)[0]
    const average = answered.length ? total / answered.length : 0
    const lines = [`Interview complete! You scored ${total} out of ${max}.`]
    if (best) lines.push(`Your strongest answer was on ${best.question.focus || 'question ' + (done.indexOf(best) + 1)}.`)
    if (worst && worst !== best && worst.evaluation.score <= 3) lines.push(`Practise ${worst.question.focus || 'the weaker answers'} a bit more.`)
    lines.push(average >= 4 ? "You're well prepared. Great job!" : average >= 3 ? 'A solid start. Review the corrections and try again.' : 'Keep practising. Read the model answers below and try once more.')
    say(lines.join(' '), average >= 3.5 ? 'happy' : 'encouraging')
  }

  function chooseStart() {
    const typed = roleRef.current.trim()
    const job = chosenJobRef.current
    if (job && !typed) return startInterview({ jobId: job.id, label: `${job.title} at ${job.company}` })
    if (typed) return startInterview({ role: typed, label: typed })
    awaitingRoleRef.current = true
    capturing(true)
    say('Which role should I interview you for? For example, say data analyst, or pick one of your jobs below.', 'listening')
  }

  // tap-to-speak answer when hands-free is off: one utterance, submitted when you stop talking
  useSpeechRecognitionEvent('result', (event) => {
    if (!focused || !dictatingRef.current || voiceAssistant?.handsFreeEnabled) return
    const text = event.results?.[0]?.transcript?.trim()
    if (event.isFinal && text) setAnswerText(`${answerRef.current} ${text}`.trim())
  })
  useSpeechRecognitionEvent('end', () => {
    if (!dictatingRef.current) return
    dictatingRef.current = false
    setDictating(false)
    void deactivateVoiceAudioSession()
    if (answerRef.current.trim()) submitAnswer(answerRef.current)
  })
  useSpeechRecognitionEvent('error', () => {
    if (!dictatingRef.current) return
    dictatingRef.current = false
    setDictating(false)
    void deactivateVoiceAudioSession()
  })
  async function toggleDictation() {
    if (voiceAssistant?.handsFreeEnabled) { setError('Hands-free voice is on: just speak your answer, then pause.'); return }
    if (dictatingRef.current) { ExpoSpeechRecognitionModule.stop(); return }
    try {
      const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync()
      if (!permission.granted) { setError('Allow microphone permission to answer by voice.'); return }
      setError('')
      await voiceAssistant?.stopSpeaking?.()
      await Speech.stop().catch(() => {})
      await activateVoiceAudioSession()
      dictatingRef.current = true
      setDictating(true)
      setMood('listening')
      ExpoSpeechRecognitionModule.start({ lang: 'en-IN', interimResults: true, continuous: false, addsPunctuation: true })
    } catch (e) {
      dictatingRef.current = false
      setDictating(false)
      setError(e.message)
    }
  }

  // voice commands while on this page; during a question everything said is the answer
  voiceHandlerRef.current = async (text) => {
    const command = parseInterviewCommand(text)
    if (command?.action === 'start') {
      const open = voiceAssistant?.currentJob
      if (command.thisJob) {
        if (!open) { say('Open a job on Find jobs first, or tell me the role. For example, start a mock interview for data analyst.', 'neutral'); return true }
        await startInterview({ jobId: open.id, label: `${open.title} at ${open.company}` })
        return true
      }
      if (command.role) { setRole(command.role); await startInterview({ role: command.role, label: command.role }); return true }
      chooseStart()
      return true
    }
    if (awaitingRoleRef.current && phaseRef.current === 'setup') {
      if (command?.action === 'end') { awaitingRoleRef.current = false; capturing(false); say('Okay.', 'neutral'); return true }
      const named = normalizeVoiceText(text).replace(/^(?:(?:for|as|a|an|the|role of|i want|interview for)\s+)+/, '')
      setRole(named)
      await startInterview({ role: named, label: named })
      return true
    }
    const phaseNow = phaseRef.current
    if (command?.action === 'end') { finish(); return true }
    if (phaseNow === 'question') {
      if (command?.action === 'repeat') { const q = sessionRef.current.questions[indexRef.current]; say(q.question, 'listening'); return true }
      if (command?.action === 'skip' || command?.action === 'next') { skipQuestion(); return true }
      if (command?.action === 'submit') { submitAnswer(answerRef.current); return true }
      // the answer arrives in pieces; grade it after a short pause
      setAnswerText(`${answerRef.current} ${text}`.trim())
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current)
      flushTimerRef.current = setTimeout(() => submitAnswer(answerRef.current), 3500)
      return true
    }
    if (phaseNow === 'evaluating' || phaseNow === 'loading') { say('One moment, I am still thinking.', 'thinking'); return true }
    if (phaseNow === 'feedback') {
      if (command?.action === 'next' || command?.action === 'submit' || isAffirmative(text) || /^(?:finish|results?|show (?:my )?results?)$/.test(normalizeVoiceText(text))) { nextQuestion(); return true }
      if (command?.action === 'repeat') { say(lastSpokenRef.current, mood); return true }
    }
    if (phaseNow === 'done' && (command?.action === 'next' || isAffirmative(text))) { chooseStart(); return true }
    return false
  }
  useEffect(() => {
    if (!focused || !voiceAssistant) return undefined
    const handler = (text, isCurrent) => voiceHandlerRef.current(text, isCurrent)
    return registerPageCommandHandler(voiceAssistant, handler)
  }, [focused, voiceAssistant])

  const question = session?.questions?.[index]
  const latest = results[results.length - 1]
  const total = results.reduce((sum, r) => sum + (Number(r.evaluation.score) || 0), 0)
  return <SafeAreaView style={styles.screen}><KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: 124 }]} keyboardShouldPersistTaps="handled">
      <ScreenHeader icon="◎" title="Mock interview" description="Practise with an AI interviewer: 5 questions for your role, with feedback and corrections on every answer." />
      <View style={[styles.card, { alignItems: 'center', paddingVertical: 18 }]}>
        <InterviewerAvatar mood={dictating ? 'listening' : mood} talking={talking} />
        {session ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 8 }}>{session.role}{session.company ? ` · ${session.company}` : ''}{session.ai ? '' : ' · built-in questions'}</Text> : null}
      </View>
      <ErrorText>{error}</ErrorText>

      {phase === 'setup' || phase === 'loading' ? <View style={[styles.card, { padding: 16 }]}>
        <Field label="Role to practise for" value={role} onChangeText={(value) => { setRole(value); setChosenJob(null) }} placeholder="e.g. Data Analyst, React Developer" />
        {choices.length ? <>
          <Text style={[styles.label, { marginTop: 14 }]}>Or practise for one of your jobs</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {choices.map((job) => {
              const active = chosenJob?.id === job.id
              return <Pressable key={job.id} onPress={() => { setChosenJob(active ? null : job); setRole('') }} style={{ paddingHorizontal: 11, paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: active ? colors.primary : '#e2e8f0', backgroundColor: active ? colors.indigoSoft : '#fff' }}>
                <Text style={{ color: active ? colors.primaryDark : colors.ink, fontWeight: '700', fontSize: 12 }}>{job.title}</Text>
                <Text style={{ color: colors.muted, fontSize: 11 }}>{job.company}</Text>
              </Pressable>
            })}
          </View>
        </> : null}
        <Button title={phase === 'loading' ? 'Preparing questions…' : '🎙  Start mock interview'} disabled={phase === 'loading'} onPress={chooseStart} style={{ marginTop: 18 }} />
        <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18, marginTop: 10 }}>You can also say “start a mock interview for data analyst”. During the interview say “repeat the question”, “skip”, “next question” or “end the interview”.</Text>
      </View> : null}

      {question && (phase === 'question' || phase === 'evaluating' || phase === 'feedback') ? <View style={[styles.card, { padding: 16 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: colors.violet, fontWeight: '800', fontSize: 12, letterSpacing: 0.6 }}>QUESTION {index + 1} OF {session.questions.length}</Text>
          <View style={{ flexDirection: 'row', gap: 4 }}>{session.questions.map((_, i) => <View key={i} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: i < results.length ? colors.primary : i === index ? colors.violet : '#e2e8f0' }} />)}</View>
        </View>
        <Text style={{ color: colors.ink, fontSize: 17, fontWeight: '800', lineHeight: 24, marginTop: 10 }}>{question.question}</Text>
        {question.focus ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 6 }}>Focus: {question.focus}</Text> : null}
        {phase === 'question' ? <>
          <Field label="Your answer" value={answer} onChangeText={setAnswerText} placeholder="Speak or type your answer" multiline />
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
            <Button title={dictating ? '■  Stop' : '🎙  Answer by voice'} secondary onPress={toggleDictation} style={{ flex: 1 }} />
            <Button title="Submit answer" disabled={!answer.trim()} onPress={() => submitAnswer(answerRef.current)} style={{ flex: 1 }} />
          </View>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <Button title="Repeat question" secondary onPress={() => say(question.question, 'listening')} style={{ flex: 1 }} />
            <Button title="Skip" secondary onPress={skipQuestion} style={{ flex: 1 }} />
          </View>
        </> : null}
        {phase === 'evaluating' ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 }}><ActivityIndicator color={colors.primary} /><Text style={{ color: colors.muted }}>Checking your answer…</Text></View> : null}
        {phase === 'feedback' && latest ? <View style={{ marginTop: 14 }}>
          <Text style={{ color: colors.muted, fontSize: 12 }}>You said: “{latest.answer}”</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 }}>
            <Text style={{ color: '#f59e0b', fontSize: 20, letterSpacing: 2 }}>{'★'.repeat(latest.evaluation.score)}{'☆'.repeat(5 - latest.evaluation.score)}</Text>
            <Text style={[styles.chip, VERDICT_STYLE[latest.evaluation.verdict] || VERDICT_STYLE.skipped]}>{latest.evaluation.verdict}</Text>
          </View>
          <Text style={{ color: colors.ink, lineHeight: 21, marginTop: 10 }}>{latest.evaluation.feedback}</Text>
          {latest.evaluation.correction ? <View style={{ marginTop: 10, padding: 12, borderRadius: 12, backgroundColor: '#fff7ed', borderWidth: 1, borderColor: '#fed7aa' }}>
            <Text style={{ color: '#9a3412', fontWeight: '800', fontSize: 12 }}>CORRECTION</Text>
            <Text style={{ color: '#7c2d12', lineHeight: 20, marginTop: 4 }}>{latest.evaluation.correction}</Text>
          </View> : null}
          {latest.evaluation.better_answer ? <View style={{ marginTop: 10, padding: 12, borderRadius: 12, backgroundColor: colors.indigoSoft }}>
            <Text style={{ color: colors.primaryDark, fontWeight: '800', fontSize: 12 }}>A STRONGER ANSWER</Text>
            <Text style={{ color: colors.ink, lineHeight: 20, marginTop: 4 }}>{latest.evaluation.better_answer}</Text>
          </View> : null}
          <Button title={index + 1 >= session.questions.length ? 'See my results' : 'Next question  ›'} onPress={nextQuestion} style={{ marginTop: 14 }} />
        </View> : null}
        <Pressable onPress={finish} style={{ padding: 12, alignSelf: 'center' }}><Text style={{ color: colors.muted, fontWeight: '700' }}>End interview</Text></Pressable>
      </View> : null}

      {phase === 'done' ? <View style={[styles.card, { padding: 16 }]}>
        <Text style={styles.sectionTitle}>Your results: {total} / {(session?.questions?.length || results.length) * 5}</Text>
        {results.map((r, i) => <View key={i} style={{ marginTop: 12, paddingTop: 12, borderTopWidth: i ? 1 : 0, borderTopColor: '#eef2f7' }}>
          <Text style={{ color: colors.ink, fontWeight: '700' }}>{i + 1}. {r.question.question}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
            <Text style={{ color: '#f59e0b', letterSpacing: 1 }}>{'★'.repeat(r.evaluation.score)}{'☆'.repeat(5 - r.evaluation.score)}</Text>
            <Text style={[styles.chip, VERDICT_STYLE[r.evaluation.verdict] || VERDICT_STYLE.skipped]}>{r.evaluation.verdict}</Text>
          </View>
          {r.evaluation.correction ? <Text style={{ color: '#9a3412', fontSize: 13, lineHeight: 19, marginTop: 6 }}>Correction: {r.evaluation.correction}</Text> : null}
          {r.evaluation.better_answer ? <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19, marginTop: 4 }}>Model answer: {r.evaluation.better_answer}</Text> : null}
        </View>)}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 16 }}>
          <Button title="Practise again" onPress={() => startInterview({ jobId: session?.job_id, role: session?.job_id ? '' : session?.role, label: session?.role })} style={{ flex: 1 }} />
          <Button title="New role" secondary onPress={() => { setPhase('setup'); setSession(null); setResults([]); setMood('neutral') }} style={{ flex: 1 }} />
        </View>
      </View> : null}
    </ScrollView>
  </KeyboardAvoidingView><VoiceDock onPress={() => voiceAssistant?.toggleHandsFree?.()} /></SafeAreaView>
}

function MainTabs() {
  return <Tabs.Navigator screenOptions={({ route }) => ({
    headerShown: false,
    tabBarActiveTintColor: colors.primary,
    tabBarInactiveTintColor: '#64748b',
    tabBarLabelStyle: { fontSize: 10, fontWeight: '700', marginTop: 2 },
    tabBarStyle: { height: 74, paddingTop: 8, paddingBottom: 8, backgroundColor: '#fff', borderTopColor: '#e9ebf3', borderTopWidth: 1, elevation: 14, shadowColor: '#18213b', shadowOpacity: 0.08, shadowRadius: 12, shadowOffset: { width: 0, height: -4 } },
    tabBarIcon: ({ focused }) => <View style={{ width: 36, height: 28, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: focused ? colors.indigoSoft : 'transparent' }}>
      <Text style={{ color: focused ? colors.primary : '#94a3b8', fontSize: 17, fontWeight: '700' }}>{({ Search: '⌕', Applications: '▤', Resume: '✎', Saved: '▧', Interview: '◎' })[route.name]}</Text>
    </View>,
  })}>
    <Tabs.Screen name="Search" component={HomeScreen} options={{ title: 'Find jobs' }} />
    <Tabs.Screen name="Applications" component={ApplicationsScreen} options={{ title: 'Applied' }} />
    <Tabs.Screen name="Resume" component={ResumeProfileScreen} options={{ title: 'Profile' }} />
    <Tabs.Screen name="Saved" component={SavedResumesScreen} options={{ title: 'My resumes' }} />
    <Tabs.Screen name="Interview" component={InterviewScreen} options={{ title: 'Interview' }} />
  </Tabs.Navigator>
}

function getActiveRouteName(state) {
  if (!state?.routes?.length) return null
  const route = state.routes[state.index ?? 0]
  return route.state ? getActiveRouteName(route.state) : route.name
}

function HandsFreeVoiceAssistant({ voiceAssistant, onSignOut }) {
  const [enabled, setEnabled] = React.useState(false)
  const [listening, setListening] = React.useState(false)
  const [voiceState, setVoiceStateState] = React.useState(VOICE_STATE.IDLE)
  const [error, setError] = React.useState('')
  const [level, setLevel] = React.useState(0)
  const [appActive, setAppActive] = React.useState(AppState.currentState === 'active')
  const enabledRef = React.useRef(false)
  const appActiveRef = React.useRef(AppState.currentState === 'active')
  const recognizingRef = React.useRef(false)
  const startingRef = React.useRef(false)
  const processingRef = React.useRef(false)
  const commandQueueRef = React.useRef([])
  const commandDeduperRef = React.useRef(createVoiceCommandDeduper())
  const commandTurnGateRef = React.useRef(createVoiceTurnGate())
  const conversationHistoryRef = React.useRef([])
  const activationInFlightRef = React.useRef(false)
  const handsFreeRecognitionOptionsRef = React.useRef(null)
  const audioCapabilitiesRef = React.useRef({ aecAvailable: false, nsAvailable: false, active: false })
  const lastInterimRef = React.useRef('')
  const introducedRef = React.useRef(false)
  const pendingConfirmationRef = React.useRef(null)
  const speechOutputRef = React.useRef(false)
  const interruptOnlyRef = React.useRef(false)
  const assistantSpeechTextRef = React.useRef('')
  const assistantSpeechCursorRef = React.useRef(0)
  const assistantSpeechStartedAtRef = React.useRef(0)
  const recentAssistantSpeechRef = React.useRef(null)
  const speechRunRef = React.useRef(0)
  const speechFallbackTimerRef = React.useRef(null)
  const mountedRef = React.useRef(true)
  const restartTimerRef = React.useRef(null)
  const startRecognitionRef = React.useRef(null)
  const availableVoicesRef = React.useRef([])
  const speechVoiceIdentifierRef = React.useRef(null)
  const speechVoiceLanguageRef = React.useRef('en-IN')
  const voiceSettingsReadyRef = React.useRef(Promise.resolve())
  const voiceSettingsErrorRef = React.useRef('')
  const speechRateRef = React.useRef(0.96)
  const lastAssistantMessageRef = React.useRef('')
  const lastUserTextRef = React.useRef('')

  function updateVoiceState(next) {
    if (!Object.values(VOICE_STATE).includes(next)) {
      throw new Error(`Unknown voice state: ${next}`)
    }
    voiceAssistant.voiceState = next
    setVoiceStateState(next)
  }

  function recordConversationTurn(role, text) {
    const full = String(text || '').trim()
    if (!full) return
    if (role === 'assistant') lastAssistantMessageRef.current = full
    // The server accepts 500 characters per turn. Replies end with their follow-up prompt
    // ("Say apply…", "Would you like to hear…"), so keep both the start and the end.
    const clean = full.length <= 500 ? full : `${full.slice(0, 200)} … ${full.slice(-297)}`
    conversationHistoryRef.current = [
      ...conversationHistoryRef.current.slice(-11),
      { role, text: clean },
    ]
  }

  React.useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  React.useEffect(() => {
    let active = true
    voiceSettingsReadyRef.current = (async () => {
      try {
        const voices = sortEnglishVoices(await Speech.getAvailableVoicesAsync())
        if (!active) return
        availableVoicesRef.current = voices
        voiceAssistant.availableSpeechVoices = voices
        const savedIdentifier = await loadSpeechVoice()
        const selected = voices.find((voice) => voice.identifier === savedIdentifier) || voices[0] || null
        if (!active) return
        speechVoiceIdentifierRef.current = selected?.identifier || null
        speechVoiceLanguageRef.current = selected?.language || 'en-IN'
        voiceSettingsErrorRef.current = ''
        voiceAssistant.selectedVoiceIdentifier = speechVoiceIdentifierRef.current
        voiceAssistant.voiceSettingsError = ''
        if (selected && selected.identifier !== savedIdentifier) {
          try {
            await saveSpeechVoice(selected.identifier)
          } catch (e) {
            if (active) {
              voiceSettingsErrorRef.current = e.message || 'The selected voice could not be saved.'
              voiceAssistant.voiceSettingsError = voiceSettingsErrorRef.current
            }
          }
        }
      } catch (e) {
        if (active) {
          voiceSettingsErrorRef.current = e.message || 'Device voice settings could not be loaded.'
          voiceAssistant.voiceSettingsError = voiceSettingsErrorRef.current
        }
      }
    })()
    return () => { active = false }
  }, [voiceAssistant])

  function scheduleRecognition(delay = 600, interruptOnly = false) {
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current)
    restartTimerRef.current = setTimeout(() => {
      restartTimerRef.current = null
      startRecognitionRef.current?.(interruptOnly)
    }, delay)
  }

  function rememberAssistantSpeech() {
    const text = assistantSpeechTextRef.current
    if (!text) return
    recentAssistantSpeechRef.current = {
      text,
      cursor: assistantSpeechCursorRef.current || text.length,
      endedAt: Date.now(),
    }
  }

  function stopAssistantSpeech({ preserveListeningState = false } = {}) {
    if (!speechOutputRef.current) {
      Speech.stop().catch(() => {})
      return
    }
    rememberAssistantSpeech()
    speechRunRef.current += 1
    speechOutputRef.current = false
    assistantSpeechTextRef.current = ''
    assistantSpeechCursorRef.current = 0
    assistantSpeechStartedAtRef.current = 0
    interruptOnlyRef.current = false
    if (speechFallbackTimerRef.current) {
      clearTimeout(speechFallbackTimerRef.current)
      speechFallbackTimerRef.current = null
    }
    Speech.stop().catch(() => {})
    if (preserveListeningState && enabledRef.current && appActiveRef.current) {
      updateVoiceState(recognizingRef.current ? VOICE_STATE.LISTENING : VOICE_STATE.INTERRUPTED)
      if (!recognizingRef.current && !processingRef.current) {
        updateVoiceState(VOICE_STATE.LISTENING)
        scheduleRecognition(250)
      }
      return
    }
    updateVoiceState(VOICE_STATE.INTERRUPTED)
  }

  function speakAssistant(text, { isCurrent = () => true } = {}) {
    const message = String(text || '').trim()
    if (!message || !appActiveRef.current || !isCurrent()) return
    recordConversationTurn('assistant', message)
    if (speechFallbackTimerRef.current) {
      clearTimeout(speechFallbackTimerRef.current)
      speechFallbackTimerRef.current = null
    }
    const run = ++speechRunRef.current
    speechOutputRef.current = true
    interruptOnlyRef.current = true
    updateVoiceState(VOICE_STATE.SPEAKING)
    const spoken = toSpeech(message) // phone numbers digit by digit, emails/links spelled out; history keeps the original
    assistantSpeechTextRef.current = spoken
    assistantSpeechCursorRef.current = 0
    assistantSpeechStartedAtRef.current = Date.now()
    let completed = false
    const finishSpeaking = () => {
      if (completed) return
      completed = true
      if (speechRunRef.current !== run) return
      if (speechFallbackTimerRef.current) {
        clearTimeout(speechFallbackTimerRef.current)
        speechFallbackTimerRef.current = null
      }
      rememberAssistantSpeech()
      speechOutputRef.current = false
      assistantSpeechTextRef.current = ''
      assistantSpeechCursorRef.current = 0
      assistantSpeechStartedAtRef.current = 0
      interruptOnlyRef.current = false
      updateVoiceState(enabledRef.current && appActiveRef.current ? VOICE_STATE.LISTENING : VOICE_STATE.IDLE)
      if (mountedRef.current && enabledRef.current && appActiveRef.current && !recognizingRef.current && !processingRef.current) {
        scheduleRecognition(350)
      }
    }
    speechFallbackTimerRef.current = setTimeout(finishSpeaking, Math.min(30000, Math.max(5000, message.length * 80 + 2000)))
    Speech.stop().then(() => {
      if (speechRunRef.current !== run || !appActiveRef.current || !isCurrent()) {
        if (speechRunRef.current === run) {
          if (speechFallbackTimerRef.current) {
            clearTimeout(speechFallbackTimerRef.current)
            speechFallbackTimerRef.current = null
          }
          speechOutputRef.current = false
          interruptOnlyRef.current = false
          assistantSpeechTextRef.current = ''
          assistantSpeechCursorRef.current = 0
          assistantSpeechStartedAtRef.current = 0
        }
        return
      }
      Speech.speak(spoken, {
        language: speechVoiceLanguageRef.current || 'en-IN',
        voice: speechVoiceIdentifierRef.current || undefined,
        rate: speechRateRef.current,
        onStart: () => {
          if (speechRunRef.current === run) assistantSpeechStartedAtRef.current = Date.now()
        },
        onBoundary: (event) => {
          if (speechRunRef.current === run && Number.isFinite(event?.charIndex)) {
            assistantSpeechCursorRef.current = event.charIndex
          }
        },
        onDone: finishSpeaking,
        onStopped: finishSpeaking,
        onError: (e) => {
          finishSpeaking()
          updateVoiceState(VOICE_STATE.ERROR)
          if (mountedRef.current) setError(e.message || 'The voice response could not be played.')
        },
      })
      if (enabledRef.current && appActiveRef.current && !recognizingRef.current && !startingRef.current && !processingRef.current) {
        scheduleRecognition(250, true)
      }
    }).catch((e) => {
      finishSpeaking()
      if (mountedRef.current) setError(e.message || 'The voice response could not be played.')
    })
  }

  // Natural, human wording for messages written on the phone (profile, applications, page help).
  // Cohere rewords them on the server; slow or failed requests fall back to the original words.
  function speakNatural(text, { isCurrent = () => true, natural = true } = {}) {
    const message = String(text || '').trim()
    if (!message) return
    if (!natural || !getToken()) {
      speakAssistant(message, { isCurrent })
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 4500)
    api.phrase({ text: message.slice(0, 1500), user_said: (lastUserTextRef.current || '').slice(0, 500) }, { signal: controller.signal })
      .then((res) => res?.text || message, () => message)
      .then((finalText) => {
        clearTimeout(timer)
        if (isCurrent()) speakAssistant(finalText, { isCurrent })
      })
  }

  function setHandsFree(next) {
    enabledRef.current = next
    voiceAssistant.handsFreeEnabled = next
    setEnabled(next)
    updateVoiceState(next ? VOICE_STATE.LISTENING : VOICE_STATE.IDLE)
    setError('')
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current)
      restartTimerRef.current = null
    }
    if (!next) {
      commandTurnGateRef.current.invalidate()
      voiceAssistant.cancelAssistantRequest?.()
      commandQueueRef.current = []
      commandDeduperRef.current.reset()
      lastInterimRef.current = ''
      speechRunRef.current += 1
      if (recognizingRef.current || startingRef.current) ExpoSpeechRecognitionModule.abort()
      recognizingRef.current = false
      startingRef.current = false
      setListening(false)
      setLevel(0)
      speechOutputRef.current = false
      interruptOnlyRef.current = false
      assistantSpeechTextRef.current = ''
      assistantSpeechCursorRef.current = 0
      assistantSpeechStartedAtRef.current = 0
      recentAssistantSpeechRef.current = null
      if (speechFallbackTimerRef.current) {
        clearTimeout(speechFallbackTimerRef.current)
        speechFallbackTimerRef.current = null
      }
      Speech.stop().catch(() => {})
      void deactivateVoiceAudioSession()
    }
  }

  async function startRecognition(interruptOnly = false) {
    if (!enabledRef.current || !appActiveRef.current || recognizingRef.current || startingRef.current || processingRef.current) return
    if (interruptOnly && !speechOutputRef.current) interruptOnly = false
    if (speechOutputRef.current && !interruptOnly) return
    if (!handsFreeRecognitionOptionsRef.current) {
      setError('Continuous speech recognition is not configured. Tap the microphone for one-shot voice search.')
      return
    }
    startingRef.current = true
    interruptOnlyRef.current = interruptOnly
    updateVoiceState(interruptOnly ? VOICE_STATE.SPEAKING : VOICE_STATE.LISTENING)
    try {
      ExpoSpeechRecognitionModule.start({ ...handsFreeRecognitionOptionsRef.current })
      recognizingRef.current = true
    } catch (e) {
      if (mountedRef.current) setError(e.message || 'Speech recognition could not start. Check microphone and speech permissions.')
      updateVoiceState(VOICE_STATE.ERROR)
    } finally {
      startingRef.current = false
    }
  }
  startRecognitionRef.current = startRecognition

  async function activateHandsFree(showErrorAlert = false) {
    if (activationInFlightRef.current) return
    activationInFlightRef.current = true
    try {
      handsFreeRecognitionOptionsRef.current = await getHandsFreeRecognitionOptions()
      let permission = await ExpoSpeechRecognitionModule.getPermissionsAsync()
      if (!permission.granted) permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync()
      if (!permission.granted) {
        const message = 'Microphone and speech recognition permission are required. Allow them in device settings to use the voice assistant.'
        setError(message)
        if (showErrorAlert) Alert.alert('Voice assistant unavailable', message)
        return
      }
      await voiceSettingsReadyRef.current
      audioCapabilitiesRef.current = await activateVoiceAudioSession()
      setHandsFree(true)
      if (!introducedRef.current) {
        introducedRef.current = true
        speakAssistant('Hi, I’m VoiceHire, your job search assistant. I can help you find jobs, refine filters, manage applications, and work on your resume. What would you like to do?')
      }
    } catch (e) {
      const message = e.message || 'Could not request microphone permission.'
      if (mountedRef.current) setError(message)
      if (showErrorAlert) Alert.alert('Voice assistant unavailable', message)
    } finally {
      activationInFlightRef.current = false
    }
  }

  React.useEffect(() => {
    void activateHandsFree()
  }, [voiceAssistant])

  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      const active = state === 'active'
      appActiveRef.current = active
      setAppActive(active)
      if (!active) {
        commandTurnGateRef.current.invalidate()
        voiceAssistant.cancelAssistantRequest?.()
        if (restartTimerRef.current) clearTimeout(restartTimerRef.current)
        restartTimerRef.current = null
        commandQueueRef.current = []
        commandDeduperRef.current.reset()
        lastInterimRef.current = ''
        recentAssistantSpeechRef.current = null
        if (recognizingRef.current || startingRef.current) ExpoSpeechRecognitionModule.abort()
        recognizingRef.current = false
        startingRef.current = false
        setListening(false)
        setLevel(0)
        if (speechFallbackTimerRef.current) {
          clearTimeout(speechFallbackTimerRef.current)
          speechFallbackTimerRef.current = null
        }
        Speech.stop().catch(() => {})
        speechRunRef.current += 1
        speechOutputRef.current = false
        interruptOnlyRef.current = false
        assistantSpeechTextRef.current = ''
        assistantSpeechCursorRef.current = 0
        assistantSpeechStartedAtRef.current = 0
        updateVoiceState(VOICE_STATE.IDLE)
        void deactivateVoiceAudioSession()
      } else if (enabledRef.current) {
        void activateVoiceAudioSession().then((caps) => {
          audioCapabilitiesRef.current = caps
          if (mountedRef.current && enabledRef.current && appActiveRef.current) {
            scheduleRecognition(400)
          }
        })
      }
    })
    return () => subscription.remove()
  }, [])

  React.useEffect(() => {
    if (enabled && appActive) scheduleRecognition(300)
    else if (!enabled && recognizingRef.current) ExpoSpeechRecognitionModule.abort()
    return () => {
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current)
      restartTimerRef.current = null
    }
  }, [enabled, appActive])

  React.useEffect(() => () => {
    commandTurnGateRef.current.invalidate()
    if (restartTimerRef.current) clearTimeout(restartTimerRef.current)
    if (speechFallbackTimerRef.current) clearTimeout(speechFallbackTimerRef.current)
    if (recognizingRef.current) ExpoSpeechRecognitionModule.abort()
    Speech.stop().catch(() => {})
    void deactivateVoiceAudioSession()
    speechRunRef.current += 1
    enabledRef.current = false
    voiceAssistant.handsFreeEnabled = false
    voiceAssistant.toggleHandsFree = null
    voiceAssistant.speakResponse = null
    voiceAssistant.stopSpeaking = null
    voiceAssistant.setVoiceState = null
    voiceAssistant.getConversationHistory = null
    voiceAssistant.recordConversationTurn = null
    voiceAssistant.getAvailableSpeechVoices = null
    voiceAssistant.getSelectedSpeechVoice = null
    voiceAssistant.selectSpeechVoice = null
    voiceAssistant.runManualCommand = null
    voiceAssistant.runInterpretedCommand = null
  }, [voiceAssistant])

  async function toggleHandsFree() {
    if (enabledRef.current) {
      setHandsFree(false)
      return
    }
    await activateHandsFree(true)
  }
  async function getAvailableSpeechVoices() {
    await voiceSettingsReadyRef.current
    return [...availableVoicesRef.current]
  }
  function getSelectedSpeechVoice() {
    return speechVoiceIdentifierRef.current
  }
  async function selectSpeechVoice(identifier) {
    await voiceSettingsReadyRef.current
    const voice = availableVoicesRef.current.find((item) => item.identifier === identifier)
    if (!voice) throw new Error('That voice is no longer available on this device.')
    await saveSpeechVoice(voice.identifier)
    speechVoiceIdentifierRef.current = voice.identifier
    speechVoiceLanguageRef.current = voice.language || 'en-IN'
    voiceSettingsErrorRef.current = ''
    voiceAssistant.selectedVoiceIdentifier = voice.identifier
    voiceAssistant.voiceSettingsError = ''
  }
  voiceAssistant.toggleHandsFree = toggleHandsFree
  voiceAssistant.speakResponse = speakNatural
  voiceAssistant.stopSpeaking = () => {
    commandTurnGateRef.current.invalidate()
    voiceAssistant.cancelAssistantRequest?.()
    stopAssistantSpeech({ preserveListeningState: true })
  }
  voiceAssistant.setVoiceState = updateVoiceState
  voiceAssistant.getConversationHistory = () => conversationHistoryRef.current.map((turn) => ({ ...turn }))
  voiceAssistant.recordConversationTurn = recordConversationTurn
  voiceAssistant.getAvailableSpeechVoices = getAvailableSpeechVoices
  voiceAssistant.getSelectedSpeechVoice = getSelectedSpeechVoice
  voiceAssistant.selectSpeechVoice = selectSpeechVoice
  React.useEffect(() => {
    const status = { enabled, listening, error, voiceState }
    voiceAssistant.handsFreeEnabled = enabled
    voiceAssistant.handsFreeListening = listening
    voiceAssistant.handsFreeError = error
    voiceAssistant.voiceState = voiceState
    voiceAssistant.handsFreeLevel = level
    voiceAssistant.listeners.forEach((listener) => listener(status))
  }, [enabled, listening, error, level, voiceState, voiceAssistant])

  async function answerInfoRequest(request, speakTurn, isCurrent) {
    if (request.kind === 'time' || request.kind === 'date') {
      speakTurn(timeSpeech(request.kind))
      return
    }
    if (request.kind === 'news') {
      try {
        const res = await api.news(request.topic)
        if (isCurrent()) speakTurn(res.text, { natural: false })
      } catch {
        speakTurn('Sorry, I could not fetch the news right now. Please try again in a moment.')
      }
      return
    }
    // weather: a named city, or where the phone is
    try {
      let coords = null
      let place = ''
      if (request.city) {
        const found = await geocodeCity(request.city)
        if (!found) { speakTurn(`Sorry, I couldn't find a place called ${request.city}.`); return }
        coords = found
        place = found.name
      } else {
        const permission = await Location.requestForegroundPermissionsAsync()
        if (permission.status !== 'granted') {
          speakTurn('I need location permission to check the weather where you are. You can also ask, for example, what is the weather in Hyderabad.')
          return
        }
        const position = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60 * 1000 })
          || await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
        coords = position.coords
        try {
          const [address] = await Location.reverseGeocodeAsync({ latitude: coords.latitude, longitude: coords.longitude })
          place = address?.city || address?.district || address?.subregion || address?.region || ''
        } catch { /* the weather still works without a place name */ }
      }
      const data = await fetchWeather(coords)
      if (isCurrent()) speakTurn(weatherSpeech(data, place))
    } catch (e) {
      speakTurn('Sorry, I could not get the weather right now. Please check your internet and location, then try again.')
    }
  }

  async function dispatchCommand(text, turn, { manual = false, interpreted = false } = {}) {
    const isCurrent = () => commandTurnGateRef.current.isCurrent(turn) && (manual || enabledRef.current) && appActiveRef.current
    if (!interpreted) lastUserTextRef.current = String(text || '')
    const speakTurn = (message, { natural = true } = {}) => {
      if (isCurrent()) speakNatural(message, { isCurrent, natural })
    }
    // The page couldn't match the words: ask Cohere to rewrite them into an app command and run that once.
    const understandWithAi = async () => {
      if (interpreted) return false
      let result
      try {
        result = await api.interpret({
          text,
          page: PAGE_LABELS[getActiveRouteName(navigationRef.getRootState())] || 'Find jobs',
          last_reply: (lastAssistantMessageRef.current || '').slice(0, 500),
        })
      } catch {
        return false
      }
      if (!isCurrent() || !result?.available) return false
      if (result.command && normalizeVoiceText(result.command) !== normalizeVoiceText(text)) {
        await dispatchCommand(result.command, turn, { manual, interpreted: true })
        return true
      }
      if (result.clarify) {
        speakTurn(result.clarify)
        return true
      }
      return false
    }
    if (!isCurrent()) return
    updateVoiceState(VOICE_STATE.PROCESSING)
    const interruption = parseInterruption(text)
    if (interruption) {
      if (speechOutputRef.current) stopAssistantSpeech({ preserveListeningState: !interruption.remainder })
      if (interruption.remainder) text = interruption.remainder
      else if (!/^cancel\b/.test(normalizeVoiceText(text))) return
    }
    text = correctTranscript(text) // "this card changes" -> "discard changes", "pro file" -> "profile"
    const normalized = normalizeVoiceText(text)
    const route = getActiveRouteName(navigationRef.getRootState())
    // Mock interview in progress: what you say is your answer (even if it mentions "profile" or "password"),
    // unless it is a short request to leave for another page.
    if (route === 'Interview' && voiceAssistant.interviewCapturing && voiceAssistant.pageCommandHandler) {
      const leaving = parseNavigation(text)?.destination && normalized.split(' ').length <= 6 && !parseInterviewCommand(text)
      if (!leaving) {
        const handled = await voiceAssistant.pageCommandHandler(text, isCurrent)
        if (handled !== false) return
      }
    }
    // Secrets are never read out, on any page, and never sent to the AI.
    if (isSensitiveRequest(text)) {
      speakTurn('Sorry, I can’t read out passwords or other private details like OTPs, card numbers, bank details or ID numbers. Your password is stored scrambled, so no one can read it, not even me.', { natural: false })
      return
    }
    // Weather (your location), time and date (your phone's clock) and the latest news, from any page.
    const infoRequest = parseInfoRequest(text)
    if (infoRequest) {
      await answerInfoRequest(infoRequest, speakTurn, isCurrent)
      return
    }
    // "open profile and change my name to Ravi": go there, then run the rest on that page
    const compound = pendingConfirmationRef.current ? null : splitNavigationCommand(text)
    if (compound) {
      setError('')
      if (compound.destination === route) {
        const handler = route === 'Search' ? voiceAssistant.homeCommandHandler : voiceAssistant.pageCommandHandler
        if (handler) {
          const handled = await handler(compound.remainder, isCurrent)
          if (isCurrent() && handled === false) speakTurn(`You are on ${PAGE_LABELS[route]}, but I didn’t recognize “${compound.remainder}”. Ask what you can do on this page for examples.`)
          return
        }
      }
      voiceAssistant.pendingPageCommand = { text: compound.remainder, isCurrent }
      navigationRef.navigate('Main', { screen: compound.destination })
      return
    }
    if (pendingConfirmationRef.current === 'signout') {
      if (/^(?:yes|yeah|yep|sure|okay|ok|confirm|do it)(?:\s+please)?$/.test(normalized)) {
        pendingConfirmationRef.current = null
        if (!onSignOut) {
          setError('Sign out is not available right now. Please try again.')
          return
        }
        setHandsFree(false)
        await onSignOut()
        return
      }
      if (/^(?:no|nope|cancel|keep me signed in)(?:\s+please)?$/.test(normalized)) {
        pendingConfirmationRef.current = null
        speakTurn('Okay, I will keep you signed in.')
        return
      }
      pendingConfirmationRef.current = null
    }
    if (SIGN_OUT_RE.test(normalized)) {
      pendingConfirmationRef.current = 'signout'
      speakTurn('Do you want me to sign out? Say yes or no. Your sign-in credentials stay typed, not spoken.')
      return
    }
    if (APP_PAGES_HELP_RE.test(normalized)) {
      speakTurn('The app pages are Find jobs, Applied, Profile, My resumes, and Interview. Say “open Find jobs”, “go to Applied”, “open Profile”, “show My resumes”, or “start a mock interview for data analyst”. You can also ask me the weather, the time, or the latest AI news. On Find jobs, search, open a job, apply, give feedback, or say “clear filters” to reset the search. On Applied, read or refresh your applications, ask how many you have, or ask for the status of a numbered application. On Profile, read your details or say “update my skills to Python and SQL”; I will ask before saving, and you can say yes, no, or discard changes. In My resumes, list saved resumes or download one by number. Say “back” to return to the previous tab. Say “sign out” when you want to leave; I will ask you to confirm. Sign-in credentials must be typed.')
      return
    }
    if (isCurrentPageQuestion(text)) {
      const pageLabels = PAGE_LABELS
      speakTurn(`You are on ${pageLabels[route] || 'the sign-in page'}.`)
      return
    }
    if (isRepeatRequest(text)) {
      const last = lastAssistantMessageRef.current || recentAssistantSpeechRef.current?.text
      speakTurn(last || 'I have not said anything yet. Tell me what you would like to do.', { natural: false })
      return
    }
    const rate = parseSpeechRateCommand(text)
    if (rate) {
      const next = rate === 'normal' ? 0.96 : rate === 'slower' ? Math.max(0.6, speechRateRef.current - 0.15) : Math.min(1.4, speechRateRef.current + 0.15)
      const atLimit = next === speechRateRef.current && rate !== 'normal'
      speechRateRef.current = next
      speakTurn(atLimit
        ? `That is already my ${rate === 'slower' ? 'slowest' : 'fastest'} speed.`
        : rate === 'normal' ? 'Okay, back to my normal speed.' : `Okay, I will speak ${rate === 'slower' ? 'more slowly' : 'faster'}. Is this better?`)
      return
    }
    if (isClearFiltersRequest(text)) {
      if (route === 'Search') {
        if (voiceAssistant.homeCommandHandler) await voiceAssistant.homeCommandHandler(text, isCurrent)
        else {
          setError('Job search is not ready yet. Please try that command again.')
          speakTurn('Job search is not ready yet. Please try that command again.')
        }
      } else {
        voiceAssistant.pendingPageCommand = { text, isCurrent }
        navigationRef.navigate('Main', { screen: 'Search' })
        setError('')
      }
      return
    }
    const pageAction = getVoicePageAction(text, route)
    if (pageAction) {
      if (route === pageAction && voiceAssistant.pageCommandHandler) {
        const handled = await voiceAssistant.pageCommandHandler(text, isCurrent)
        if (!isCurrent()) return
        if (handled) return
        if (await understandWithAi()) return
        speakTurn(`I can’t match that action on ${pageAction === 'Applications' ? 'Applied' : pageAction === 'Resume' ? 'Profile' : 'My resumes'}. Ask what you can do on this page for examples.`)
        return
      } else {
        voiceAssistant.pendingPageCommand = { text, isCurrent }
        navigationRef.navigate('Main', { screen: pageAction })
        setError('')
        return
      }
    }
    const navigation = parseNavigation(text)
    const destination = navigation?.destination || getVoiceDestination(text)
    if (destination) {
      setError('')
      const tips = {
        Search: 'Tell me a role, skill or city to search.',
        Applications: 'Say “read my applications” to hear them.',
        Resume: 'Say “read my profile” or “change my name to …”.',
        Saved: 'Say “show my saved resumes” to hear them.',
        Interview: 'Say “start a mock interview”, or name a role, like “start a mock interview for data analyst”.',
      }
      if (destination === route) {
        speakTurn(`You are already on ${PAGE_LABELS[destination]}. ${tips[destination]}`)
        return
      }
      navigationRef.navigate('Main', { screen: destination })
      speakTurn(`Opening ${PAGE_LABELS[destination]}. ${tips[destination]}`)
      return
    }
    // "open this section" — a page was meant but not named (fields on Profile are handled by the page)
    if (navigation?.ask && route !== 'Resume') {
      speakTurn('Which section would you like? Say Find jobs, Applied, Profile, or My resumes.')
      return
    }
    if (/^(?:please\s+)?(?:go\s+)?back(?:\s+please)?$|^(?:close|dismiss)(?:\s+(?:this|it|job))?$/i.test(normalized)) {
      if (route === 'Search' && voiceAssistant.homeCommandHandler) {
        const handled = await voiceAssistant.homeCommandHandler('back', isCurrent)
        if (!isCurrent() || handled !== false) return
      }
      const backDestination = voiceAssistant.navigateBack?.()
      const pageLabels = PAGE_LABELS
      speakTurn(backDestination ? `Back to ${pageLabels[backDestination] || 'the previous page'}.` : 'You are already on Find jobs.')
      return
    }
    if (route && route !== 'Search' && voiceAssistant.pageCommandHandler) {
      const handled = await voiceAssistant.pageCommandHandler(text, isCurrent)
      if (!isCurrent()) return
      if (handled) {
        setError('')
        return
      }
    }
    if (route !== 'Search') {
      if (!isJobSearchRequest(text)) {
        if (await understandWithAi()) return
        const pageHelp = {
          Applications: 'On Applied, say “read my applications”, “how many applications do I have”, “refresh my applications”, or “what is the status of my first application”.',
          Resume: 'On Profile, say “open the skills section”, “read my profile”, “what is my phone number”, “change my name to …”, “my email is …”, “add Docker to my skills”, “remove Java from my skills”, or “clear my projects”. I will ask before saving; say yes to save, no to keep editing, “undo”, or “discard changes”.',
          Saved: 'In My resumes, I can list your saved resumes or download one. Say “show my saved resumes”, “download my latest resume”, or “download the resume for” and a company name.',
          Interview: 'On Interview, say “start a mock interview”, or name a role, like “start a mock interview for data analyst”. During the interview, just answer, or say “repeat the question”, “skip”, “next question”, or “end the interview”.',
        }
        speakTurn(pageHelp[route] || 'I can help you search jobs or open the app pages. Ask “what pages are available?” for options.')
        return
      }
      voiceAssistant.pendingPageCommand = { text, isCurrent }
      navigationRef.navigate('Main', { screen: 'Search' })
      return
    }
    if (!voiceAssistant.homeCommandHandler) {
      setError('Job search is not ready yet. Please try that command again.')
      return
    }
    await voiceAssistant.homeCommandHandler(text, isCurrent, { interpreted })
    if (isCurrent()) setError('')
  }

  function runVoiceCommand(command, { manual = false, interpreted = false } = {}) {
    const turn = commandTurnGateRef.current.begin()
    voiceAssistant.cancelAssistantRequest?.()
    if (processingRef.current) {
      commandQueueRef.current = [{ text: command, turn, manual, interpreted }]
      return
    }

    processingRef.current = true
    const runNext = (entry) => {
      dispatchCommand(entry.text, entry.turn, { manual: entry.manual, interpreted: entry.interpreted }).catch((e) => {
        if (commandTurnGateRef.current.isCurrent(entry.turn)) {
          setError(e.message || 'The voice command could not be completed.')
          updateVoiceState(VOICE_STATE.ERROR)
        }
      }).finally(() => {
        const next = commandQueueRef.current.shift()
        if (next && (next.manual || enabledRef.current) && appActiveRef.current) {
          runNext(next)
          return
        }
        commandQueueRef.current = []
        processingRef.current = false
        if (enabledRef.current && appActiveRef.current && !recognizingRef.current) {
          const interruptOnly = speechOutputRef.current
          updateVoiceState(interruptOnly ? VOICE_STATE.SPEAKING : VOICE_STATE.LISTENING)
          scheduleRecognition(interruptOnly ? 150 : 700, interruptOnly)
        }
      })
    }
    runNext({ text: command, turn, manual, interpreted })
  }
  // Tap-to-speak (hands-free off) goes through the same command pipeline as hands-free voice.
  voiceAssistant.runManualCommand = (command) => runVoiceCommand(command, { manual: true })
  // A command the server's AI produced for another page (profile, applications…): run it, never re-interpret.
  voiceAssistant.runInterpretedCommand = (command) => runVoiceCommand(command, { manual: !enabledRef.current, interpreted: true })

  useSpeechRecognitionEvent('start', () => {
    if (!enabledRef.current) return
    if (!appActiveRef.current) {
      ExpoSpeechRecognitionModule.abort()
      recognizingRef.current = false
      setListening(false)
      updateVoiceState(VOICE_STATE.IDLE)
      return
    }
    recognizingRef.current = true
    startingRef.current = false
    setListening(true)
    setLevel(0)
    updateVoiceState(speechOutputRef.current ? VOICE_STATE.SPEAKING : VOICE_STATE.LISTENING)
  })
  useSpeechRecognitionEvent('volumechange', (event) => {
    if (enabledRef.current) setLevel(Math.max(0, Math.min(1, (event.value + 2) / 12)))
  })
  useSpeechRecognitionEvent('speechstart', () => {
    if (enabledRef.current && !speechOutputRef.current) interruptOnlyRef.current = false
  })
  useSpeechRecognitionEvent('result', (event) => {
    if (!enabledRef.current || !appActiveRef.current) return
    const phrase = event.isFinal
      ? chooseBestTranscript(event.results, { route: getActiveRouteName(navigationRef.getRootState()) })
      : event.results?.[0]?.transcript?.trim()
    if (!phrase) return
    if (!event.isFinal) {
      if (phrase === lastInterimRef.current) return
      lastInterimRef.current = phrase
    } else {
      lastInterimRef.current = ''
    }
    const interruption = parseInterruption(phrase)
    const recentSpeech = speechOutputRef.current ? null : recentAssistantSpeechRef.current
    const elapsed = Math.max(0, Date.now() - assistantSpeechStartedAtRef.current)
    const estimatedCursor = Math.floor(elapsed * 0.015)
    const resultType = classifyAssistantSpeechResult({
      transcript: phrase,
      spokenText: speechOutputRef.current ? assistantSpeechTextRef.current : '',
      speechCursor: assistantSpeechCursorRef.current || estimatedCursor,
      isFinal: event.isFinal,
      isInterruption: Boolean(interruption),
      recentSpeechText: recentSpeech?.text,
      recentSpeechCursor: recentSpeech?.cursor,
      recentSpeechEndedAt: recentSpeech?.endedAt,
    })
    if (resultType === 'echo') return
    if (speechOutputRef.current) {
      const shouldInterrupt = shouldInterruptAssistantSpeech({
        transcript: phrase,
        resultType,
        isFinal: event.isFinal,
        isInterruption: Boolean(interruption),
      })
      if (!shouldInterrupt) return
      const isPureStop = Boolean(interruption && !interruption.remainder && !/^cancel\b/.test(normalizeVoiceText(phrase)))
      commandTurnGateRef.current.invalidate()
      voiceAssistant.cancelAssistantRequest?.()
      stopAssistantSpeech({ preserveListeningState: isPureStop })
      if (isPureStop) {
        voiceAssistant.homeTranscriptHandler?.('')
        return
      }
    }
    voiceAssistant.homeTranscriptHandler?.(interruption?.remainder || phrase)
    if (!event.isFinal) return
    const command = interruption?.remainder || phrase
    if (interruption && !interruption.remainder && !/^cancel\b/.test(normalizeVoiceText(phrase))) {
      voiceAssistant.homeTranscriptHandler?.('')
      return
    }
    if (!commandDeduperRef.current.accept(command)) return
    voiceAssistant.homeTranscriptHandler?.('')
    runVoiceCommand(command)
  })
  useSpeechRecognitionEvent('end', () => {
    recognizingRef.current = false
    startingRef.current = false
    lastInterimRef.current = ''
    setListening(false)
    setLevel(0)
    if (enabledRef.current && appActiveRef.current && !processingRef.current) {
      const interruptOnly = speechOutputRef.current
      if (!interruptOnly) interruptOnlyRef.current = false
      updateVoiceState(interruptOnly ? VOICE_STATE.SPEAKING : VOICE_STATE.LISTENING)
      scheduleRecognition(600, interruptOnly)
    }
  })
  useSpeechRecognitionEvent('error', (event) => {
    recognizingRef.current = false
    startingRef.current = false
    if (!enabledRef.current || event.error === 'aborted' || event.error === 'no-speech' || event.error === 'speech-timeout') return
    if (event.error === 'busy') {
      if (appActiveRef.current && !processingRef.current) {
        scheduleRecognition(900, speechOutputRef.current)
      }
      return
    }
    const reason = event.error === 'network'
      ? 'Speech recognition is unavailable right now. Check your connection, then tap the microphone to retry.'
      : event.message || 'Speech recognition encountered an error.'
    if (['network', 'not-allowed', 'service-not-allowed', 'service-not-available', 'language-not-supported'].includes(event.error)) {
      setHandsFree(false)
      setError(reason)
    } else {
      setError(reason)
    }
    updateVoiceState(VOICE_STATE.ERROR)
  })

  return null
}

export default function App() {
  return <AuthProvider><AppShell /></AuthProvider>
}
function AppShell() {
  const auth = useAuth()
  const routeHistoryRef = React.useRef([])
  const currentRouteRef = React.useRef(null)
  const expectedBackRouteRef = React.useRef(null)
  const voiceAssistant = React.useRef({
    homeCommandHandler: null,
    homeTranscriptHandler: null,
    pageCommandHandler: null,
    pendingPageCommand: null,
    navigateBack: null,
    speakResponse: null,
    stopSpeaking: null,
    availableSpeechVoices: [],
    selectedVoiceIdentifier: null,
    voiceSettingsError: '',
    getAvailableSpeechVoices: null,
    getSelectedSpeechVoice: null,
    selectSpeechVoice: null,
    handsFreeEnabled: false,
    handsFreeListening: false,
    handsFreeError: '',
    handsFreeLevel: 0,
    toggleHandsFree: null,
    listeners: new Set(),
  }).current
  function recordNavigation(state) {
    const route = getActiveRouteName(state || navigationRef.getRootState())
    if (!route) return
    if (route === 'SignIn') {
      routeHistoryRef.current = []
      currentRouteRef.current = route
      expectedBackRouteRef.current = null
      return
    }
    if (!currentRouteRef.current || currentRouteRef.current === 'SignIn') {
      routeHistoryRef.current = [route]
      currentRouteRef.current = route
      expectedBackRouteRef.current = null
      return
    }
    if (expectedBackRouteRef.current === route) {
      expectedBackRouteRef.current = null
      currentRouteRef.current = route
      return
    }
    if (route !== currentRouteRef.current) {
      routeHistoryRef.current.push(route)
      currentRouteRef.current = route
    }
  }
  function navigateBack() {
    const history = routeHistoryRef.current
    const current = currentRouteRef.current
    const destination = getVoiceBackDestination(history, current)
    if (!destination) return null
    const currentIndex = history.lastIndexOf(current)
    if (currentIndex > 0) history.splice(currentIndex)
    else history.splice(0, history.length, destination)
    expectedBackRouteRef.current = destination
    currentRouteRef.current = destination
    navigationRef.navigate('Main', { screen: destination })
    return destination
  }
  voiceAssistant.navigateBack = navigateBack
  if (!auth.ready) return <View style={[styles.screen, { alignItems: 'center', justifyContent: 'center' }]}><ActivityIndicator size="large" color={colors.primary} /></View>
  return <VoiceAssistantContext.Provider value={voiceAssistant}>
    <StatusBar barStyle="dark-content" backgroundColor={colors.canvas} />
    <View style={{ flex: 1 }}>
      <NavigationContainer ref={navigationRef} onReady={recordNavigation} onStateChange={recordNavigation}>
        {auth.user ? <Stack.Navigator screenOptions={{ headerShown: false }}><Stack.Screen name="Main" component={MainTabs} /></Stack.Navigator> : <Stack.Navigator screenOptions={{ headerShown: false }}><Stack.Screen name="SignIn" component={LoginScreen} /></Stack.Navigator>}
      </NavigationContainer>
      {auth.user && <HandsFreeVoiceAssistant voiceAssistant={voiceAssistant} onSignOut={auth.signOut} />}
    </View>
  </VoiceAssistantContext.Provider>
}
