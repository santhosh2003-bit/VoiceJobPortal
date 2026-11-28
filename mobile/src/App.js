import React, { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, SafeAreaView, ScrollView, StatusBar, Text, TextInput, View } from 'react-native'
import { NavigationContainer, useIsFocused, useNavigation } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition'
import * as Speech from 'expo-speech'
import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { api, getToken, loadToken, saveToken } from './api'
import { colors, styles } from './theme'

const AuthContext = createContext(null)
const Stack = createNativeStackNavigator()
const Tabs = createBottomTabNavigator()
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
function Field({ label, value, onChangeText, placeholder, secureTextEntry, multiline, keyboardType, autoCapitalize }) {
  return <View style={{ marginTop: 13 }}><Text style={styles.label}>{label}</Text><TextInput
    value={value} onChangeText={onChangeText} placeholder={placeholder || label} placeholderTextColor="#94a3b8"
    secureTextEntry={secureTextEntry} multiline={multiline} keyboardType={keyboardType || 'default'}
    autoCapitalize={autoCapitalize || 'sentences'} textAlignVertical={multiline ? 'top' : 'center'}
    style={[styles.input, multiline && { minHeight: 92, paddingTop: 12 }]}
  /></View>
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
  return <SafeAreaView style={[styles.screen, { justifyContent: 'center', padding: 22 }]}>
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Text style={{ color: colors.primary, fontWeight: '800', letterSpacing: 2, fontSize: 12 }}>VOICE POWERED JOB SEARCH</Text>
      <Text style={[styles.heading, { fontSize: 34, marginTop: 10 }]}>{mode === 'login' ? 'Welcome back' : 'Create account'}</Text>
      <Text style={styles.subheading}>Search, compare, and apply to jobs by voice.</Text>
      <View style={[styles.card, { padding: 18, marginTop: 24 }]}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button title="Sign in" secondary={mode !== 'login'} onPress={() => { setMode('login'); setError('') }} style={{ flex: 1 }} />
          <Button title="Sign up" secondary={mode !== 'register'} onPress={() => { setMode('register'); setError('') }} style={{ flex: 1 }} />
        </View>
        {mode === 'register' && <Field label="Name" value={name} onChangeText={setName} />}
        <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
        <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry />
        <ErrorText>{error}</ErrorText>
        <Button title={busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'} disabled={busy} onPress={submit} style={{ marginTop: 18 }} />
        {mode === 'login' && <Pressable onPress={() => { setEmail('demo@voicehire.dev'); setPassword('Demo@123') }} style={{ paddingVertical: 14 }}><Text style={{ textAlign: 'center', color: colors.primary, fontWeight: '700' }}>Use demo account</Text></Pressable>}
      </View>
    </KeyboardAvoidingView>
  </SafeAreaView>
}

function JobCard({ job, onPress }) {
  return <Pressable onPress={onPress} style={styles.card}>
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
      <View style={{ flex: 1 }}><Text style={{ fontSize: 17, fontWeight: '800', color: colors.ink }}>{job.title}</Text><Text style={{ color: colors.muted, marginTop: 4 }}>{job.company}</Text></View>
      {job.applied && <Text style={[styles.chip, { color: colors.green, backgroundColor: colors.greenBg }]}>Applied</Text>}
    </View>
    <Text style={{ color: colors.muted, marginTop: 12 }}>{job.location} · {job.work_mode} · {job.experience_label}</Text>
    <Text style={{ color: colors.green, fontWeight: '700', marginTop: 5 }}>{job.salary_label}</Text>
    {job.snippet ? <Text numberOfLines={2} style={{ color: '#475569', marginTop: 9, lineHeight: 20 }}>{job.snippet}</Text> : null}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>{(job.skills || []).slice(0, 4).map((skill) => <Text key={skill} style={styles.chip}>{skill}</Text>)}</View>
    {job.recommendation_reason && job.recommendation_reason !== 'Ranked by your search filters' && <Text style={{ color: colors.violet, fontSize: 12, fontWeight: '600', marginTop: 10 }}>{job.recommendation_reason}</Text>}
  </Pressable>
}

function VoiceButton({ listening, onPress }) {
  return <Pressable onPress={onPress} style={{ width: 62, height: 62, borderRadius: 31, alignItems: 'center', justifyContent: 'center', backgroundColor: listening ? '#e11d48' : colors.primary, alignSelf: 'center', marginVertical: 12, elevation: 4 }}>
    <Text style={{ fontSize: 25 }}>{listening ? '■' : '🎙'}</Text>
  </Pressable>
}

function HomeScreen() {
  const { user, signOut } = useAuth()
  const navigation = useNavigation()
  const focused = useIsFocused()
  const [jobs, setJobs] = useState([])
  const [filters, setFilters] = useState({})
  const [total, setTotal] = useState(0)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [transcript, setTranscript] = useState('')
  const [listening, setListening] = useState(false)
  const [selected, setSelected] = useState(null)
  const [offer, setOffer] = useState(null)
  const [saved, setSaved] = useState([])
  const [actionBusy, setActionBusy] = useState(false)
  const [resumeChoiceOpen, setResumeChoiceOpen] = useState(false)
  const jobsRef = React.useRef(jobs); jobsRef.current = jobs
  const filtersRef = React.useRef(filters); filtersRef.current = filters
  const selectedRef = React.useRef(selected); selectedRef.current = selected
  const offerRef = React.useRef(offer); offerRef.current = offer

  async function loadJobs(nextFilters = filtersRef.current) {
    setBusy(true); setError('')
    try { const result = await api.jobs(nextFilters); setJobs(result.jobs || []); jobsRef.current = result.jobs || []; setTotal(result.total || 0); setFilters(result.filters || nextFilters); filtersRef.current = result.filters || nextFilters }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  useEffect(() => { loadJobs({}) }, [])

  async function speak(text) {
    const say = String(text || '').trim()
    if (say) Speech.speak(say, { language: 'en-IN', rate: 0.96 })
  }
  async function applyAction(action, resumeId = null) {
    const job = offerRef.current
    if (!job) return
    setActionBusy(true); setError('')
    try {
      let selectedResume = resumeId
      if (action === 'saved' && !selectedResume) selectedResume = saved[0]?.id
      if (action === 'saved' && !selectedResume) { Alert.alert('No saved resume', 'Generate a PDF from the Resume tab first.'); return }
      if (action === 'generate') {
        const result = await api.generateResume(job.id)
        const resumeIdFromHeader = Number(result.headers.get('X-Resume-Id')) || null
        await shareBlob(result.data, `${job.title.replace(/[^a-z0-9]+/gi, '-')}-resume.pdf`)
        selectedResume = resumeIdFromHeader
      }
      const result = await api.apply(job.id, selectedResume)
      setOffer(null); offerRef.current = null; setResumeChoiceOpen(false)
      await loadJobs(filtersRef.current)
      await speak(result.already_applied ? 'You have already applied for this job.' : action === 'saved' ? 'Your saved resume has been associated with your portal application.' : action === 'generate' ? 'Your tailored resume was generated and associated with your portal application.' : 'Your application was submitted without a resume.')
    } catch (e) { setError(e.message); await speak(e.message) } finally { setActionBusy(false) }
  }

  async function sendAssistant(text) {
    const clean = String(text || '').trim()
    if (!clean) return
    setTranscript(clean); setError('')
    if (offerRef.current) {
      if (/^(yes|yeah|yep|sure|okay|ok|do it|generate.*resume|create.*resume)/i.test(clean)) return applyAction('generate')
      if (/^(no|nope|skip|apply without|not now)/i.test(clean)) return applyAction('skip')
      if (/\b(use|choose|select|apply with)\b.*\b(saved|existing|latest|previous)\b.*\b(resume|pdf|cv)\b|\buse\s+(my\s+)?(latest|saved)\s+(resume|pdf|cv)\b/i.test(clean)) return applyAction('saved')
    }
    setBusy(true)
    try {
      const res = await api.assistant({ text: clean, filters: filtersRef.current, result_ids: jobsRef.current.map((job) => job.id), current_job_id: selectedRef.current?.id || null, voice: true })
      if (res.filters) { setFilters(res.filters); filtersRef.current = res.filters }
      if (res.jobs) { setJobs(res.jobs); jobsRef.current = res.jobs; setTotal(res.total || res.jobs.length) }
      if (res.job && ['open_job', 'search', 'job_section', 'job_question'].includes(res.intent)) setSelected(res.job)
      if (res.intent === 'close') setSelected(null)
      if (res.intent === 'resume_offer' && res.job) {
        setOffer(res.job); offerRef.current = res.job
        setResumeChoiceOpen(true)
        api.savedResumes().then(setSaved).catch(() => setSaved([]))
      }
      const reply = res.reply || res.segments?.map((part) => part.text).filter(Boolean).join(' ')
      setTranscript(reply || 'Done.')
      await speak(reply)
    } catch (e) { setError(e.message); await speak(e.message) } finally { setBusy(false) }
  }
  useSpeechRecognitionEvent('start', () => { if (focused) setListening(true) })
  useSpeechRecognitionEvent('end', () => { if (focused) setListening(false) })
  useSpeechRecognitionEvent('error', (event) => { if (focused) { setListening(false); if (event.error !== 'aborted') setError(event.message || 'Voice recognition failed. Try again or use search.') } })
  useSpeechRecognitionEvent('result', (event) => {
    if (!focused) return
    const phrase = event.results?.[0]?.transcript
    if (phrase) setTranscript(phrase)
    if (event.isFinal && phrase) sendAssistant(phrase)
  })
  async function startVoice() {
    if (listening) { ExpoSpeechRecognitionModule.stop(); return }
    try {
      const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync()
      if (!permission.granted) { setError('Allow microphone and speech recognition permission to use voice search.'); return }
      setError(''); ExpoSpeechRecognitionModule.start({ lang: 'en-IN', interimResults: true, continuous: false, addsPunctuation: true, iosTaskHint: 'search' })
    } catch (e) { setError(e.message || 'Voice recognition is unavailable on this device.') }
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
    <FlatList data={jobs} keyExtractor={(item) => String(item.id)} renderItem={({ item }) => <JobCard job={item} onPress={() => openJob(item)} />}
      contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" ListHeaderComponent={<>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}><Text style={{ color: colors.primary, fontWeight: '800', letterSpacing: 1.3, fontSize: 11 }}>VOICEHIRE · JOB SEARCH</Text><Pressable onPress={signOut}><Text style={{ color: colors.muted, fontWeight: '700' }}>Sign out</Text></Pressable></View>
        <Text style={[styles.heading, { marginTop: 7 }]}>Hi {user?.name?.split(' ')[0] || 'there'}, find your next role.</Text>
        <Text style={styles.subheading}>Search by voice or type a role, skill, or company.</Text>
        <VoiceButton listening={listening} onPress={startVoice} />
        <Text style={{ textAlign: 'center', color: listening ? colors.red : colors.muted, fontSize: 12, marginBottom: 10 }}>{listening ? 'Listening… tap to finish' : 'Tap the microphone and speak your search'}</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextInput value={query} onChangeText={setQuery} onSubmitEditing={() => loadJobs({ ...filters, q: query })} placeholder="Try ‘remote React developer’" returnKeyType="search" style={[styles.input, { flex: 1 }]} />
          <Button title="Search" onPress={() => loadJobs({ ...filters, q: query })} style={{ paddingHorizontal: 14 }} />
        </View>
        {transcript ? <Text style={{ color: colors.violet, fontSize: 13, marginTop: 10 }}>Assistant: {transcript}</Text> : null}
        <ErrorText>{error}</ErrorText>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 22 }}>
          <Text style={{ fontSize: 17, fontWeight: '800', color: colors.ink }}>{total} matching jobs</Text>
          <Pressable onPress={() => loadJobs({})}><Text style={{ color: colors.primary, fontWeight: '700' }}>Clear filters</Text></Pressable>
        </View>
        {busy && <ActivityIndicator color={colors.primary} style={{ margin: 16 }} />}
      </>} ListEmptyComponent={!busy ? <Text style={[styles.subheading, { textAlign: 'center', marginTop: 25 }]}>No jobs found. Try another search.</Text> : null} />

    <Modal visible={Boolean(selected)} animationType="slide" onRequestClose={() => setSelected(null)}>
      <SafeAreaView style={styles.screen}><ScrollView contentContainerStyle={styles.scroll}>
        <Pressable onPress={() => setSelected(null)}><Text style={{ color: colors.primary, fontWeight: '700', paddingVertical: 10 }}>‹ Back to jobs</Text></Pressable>
        {selected && <>
          <Text style={styles.heading}>{selected.title}</Text><Text style={styles.subheading}>{selected.company} · {selected.location}</Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 14, flexWrap: 'wrap' }}><Text style={styles.chip}>{selected.work_mode}</Text><Text style={styles.chip}>{selected.experience_label}</Text><Text style={styles.chip}>{selected.salary_label}</Text></View>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 16 }}><Button title="Apply" onPress={() => openApply(selected)} style={{ flex: 1 }} /><Button title="Listen" secondary onPress={() => speak(`${selected.title} at ${selected.company}. ${selected.description || ''}`)} style={{ flex: 1 }} /></View>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}><Button title={selected.user_feedback === 1 ? '✓ Good fit' : '👍 Good fit'} secondary onPress={() => feedback(selected, 1)} style={{ flex: 1 }} /><Button title={selected.user_feedback === -1 ? '✓ Not for me' : 'Not for me'} secondary onPress={() => feedback(selected, -1)} style={{ flex: 1 }} /></View>
          {[['About this role', selected.description], ['Responsibilities', selected.responsibilities?.join('\n• ')], ['Requirements', selected.requirements?.join('\n• ')], ['Skills', selected.skills?.join(' · ')], ['Benefits', selected.benefits?.join('\n• ')], ['Company', selected.company_info?.about]].map(([title, text]) => text ? <View key={title} style={styles.card}><Text style={{ fontWeight: '800', fontSize: 16, color: colors.ink }}>{title}</Text><Text style={{ color: '#475569', lineHeight: 22, marginTop: 8 }}>{text}</Text><Pressable onPress={() => speak(`${title}. ${text}`)}><Text style={{ color: colors.primary, fontWeight: '700', marginTop: 10 }}>Read aloud</Text></Pressable></View> : null)}
        </>}
      </ScrollView></SafeAreaView>
    </Modal>
    <Modal visible={resumeChoiceOpen} transparent animationType="slide" onRequestClose={() => { setResumeChoiceOpen(false); setOffer(null); offerRef.current = null }}>
      <View style={{ flex: 1, backgroundColor: '#0f172a88', justifyContent: 'flex-end' }}><View style={{ backgroundColor: '#fff', padding: 22, borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '85%' }}>
        <Text style={{ fontSize: 21, fontWeight: '800', color: colors.ink }}>Choose a resume</Text><Text style={styles.subheading}>For {offer?.title} · choose a tailored PDF, one you saved, or apply without one.</Text>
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
  else await file.preview()
}

function ApplicationsScreen() {
  const [items, setItems] = useState(null)
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  async function load() { try { setError(''); setItems(await api.applications()) } catch (e) { setError(e.message) } finally { setRefreshing(false) } }
  useEffect(() => { load() }, [])
  return <SafeAreaView style={styles.screen}><FlatList data={items || []} keyExtractor={(x) => String(x.job.id)} refreshing={refreshing} onRefresh={() => { setRefreshing(true); load() }} contentContainerStyle={styles.scroll}
    ListHeaderComponent={<><Text style={styles.heading}>My applications</Text><Text style={styles.subheading}>Jobs you applied to from VoiceHire.</Text><ErrorText>{error}</ErrorText>{items === null && <ActivityIndicator color={colors.primary} style={{ margin: 25 }} />}</>}
    ListEmptyComponent={items && <View style={styles.card}><Text style={{ fontWeight: '700', color: colors.ink }}>No applications yet</Text><Text style={styles.subheading}>Search for a job and apply by voice or button.</Text></View>}
    renderItem={({ item }) => <View style={styles.card}><Text style={{ fontSize: 17, fontWeight: '800', color: colors.ink }}>{item.job.title}</Text><Text style={styles.subheading}>{item.job.company} · {item.job.location}</Text><View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 }}><Text style={{ color: colors.green, fontWeight: '700' }}>{item.status}</Text><Text style={{ color: colors.muted, fontSize: 12 }}>{String(item.applied_at).slice(0, 16)}</Text></View>{item.resume && <Text style={{ color: colors.violet, marginTop: 10, fontSize: 12 }}>Resume: {item.resume.filename}</Text>}</View>} /></SafeAreaView>
}

function ResumeProfileScreen() {
  const focused = useIsFocused()
  const [profile, setProfile] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [dictating, setDictating] = useState(null)
  const dictatingRef = React.useRef(null)
  useEffect(() => { api.resumeProfile().then(setProfile).catch((e) => setError(e.message)) }, [])
  useSpeechRecognitionEvent('start', () => {})
  useSpeechRecognitionEvent('result', (event) => {
    if (!focused) return
    const text = event.results?.[0]?.transcript
    const field = dictatingRef.current
    if (event.isFinal && text && field) { setProfile((old) => ({ ...old, [field]: `${old?.[field] ? `${old[field]} ` : ''}${text}` })); setDictating(null); dictatingRef.current = null }
  })
  useSpeechRecognitionEvent('end', () => { setDictating(null); dictatingRef.current = null })
  async function dictate(field) {
    try { const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync(); if (!permission.granted) return setError('Allow microphone permission to dictate.'); setError(''); setDictating(field); dictatingRef.current = field; ExpoSpeechRecognitionModule.start({ lang: 'en-IN', interimResults: true, continuous: false, addsPunctuation: true }) }
    catch (e) { setError(e.message) }
  }
  async function save() {
    setBusy(true); setError(''); setNotice('')
    try { const result = await api.saveResumeProfile(profile); setProfile(result); setNotice('Your resume profile is saved for future applications.') }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return <SafeAreaView style={styles.screen}><KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}><ScrollView contentContainerStyle={styles.scroll}>
    <Text style={styles.heading}>Resume profile</Text><Text style={styles.subheading}>Enter your real experience once. VoiceHire uses it to tailor resumes and match job descriptions.</Text>
    <ErrorText>{error}</ErrorText>{notice ? <Text style={{ color: colors.green, marginTop: 12 }}>{notice}</Text> : null}
    {!profile ? <ActivityIndicator color={colors.primary} style={{ margin: 24 }} /> : PROFILE_FIELDS.map(([key, label]) => <View key={key}>
      <Field label={label} value={profile[key] || ''} multiline={['education', 'skills', 'experience', 'projects'].includes(key)} keyboardType={key === 'email' ? 'email-address' : 'default'} autoCapitalize={key === 'email' ? 'none' : 'sentences'} onChangeText={(value) => setProfile((old) => ({ ...old, [key]: value }))} />
      <Pressable onPress={() => dictating(key)}><Text style={{ color: dictating === key ? colors.red : colors.primary, fontSize: 12, fontWeight: '700', paddingTop: 7 }}>{dictating === key ? 'Listening…' : '🎙 Dictate this field'}</Text></Pressable>
    </View>)}
    <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18, marginTop: 18 }}>Skills and accomplishments are never invented from a job description. Your profile is private to your account.</Text>
    <Button title={busy ? 'Saving…' : 'Save resume profile'} disabled={busy || !profile} onPress={save} style={{ marginTop: 18 }} />
  </ScrollView></KeyboardAvoidingView></SafeAreaView>
}

function SavedResumesScreen() {
  const [items, setItems] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(null)
  async function load() { try { setItems(await api.savedResumes()); setError('') } catch (e) { setError(e.message) } }
  useEffect(() => { load() }, [])
  async function download(item) {
    setBusy(item.id); setError('')
    try { const result = await api.downloadResume(item.id); await shareBlob(result.data, item.filename) }
    catch (e) { setError(e.message) } finally { setBusy(null) }
  }
  return <SafeAreaView style={styles.screen}><FlatList data={items || []} keyExtractor={(x) => String(x.id)} contentContainerStyle={styles.scroll} onRefresh={load} refreshing={items === null}
    ListHeaderComponent={<><Text style={styles.heading}>My resumes</Text><Text style={styles.subheading}>Tailored PDF resumes saved to your account.</Text><ErrorText>{error}</ErrorText>{items === null && !error ? <ActivityIndicator color={colors.primary} style={{ margin: 24 }} /> : null}</>}
    ListEmptyComponent={items && <View style={styles.card}><Text style={{ fontWeight: '700', color: colors.ink }}>No saved PDFs yet</Text><Text style={styles.subheading}>Generate a tailored resume when applying for a job.</Text></View>}
    renderItem={({ item }) => <View style={[styles.card, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}><Text style={{ fontSize: 24 }}>📄</Text><View style={{ flex: 1 }}><Text style={{ color: colors.ink, fontWeight: '800' }}>{item.title}</Text><Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>{item.company} · {item.filename}</Text></View><Pressable disabled={busy !== null} onPress={() => download(item)}><Text style={{ color: colors.primary, fontWeight: '800' }}>{busy === item.id ? '…' : 'Download'}</Text></Pressable></View>} /></SafeAreaView>
}

function MainTabs() {
  return <Tabs.Navigator screenOptions={({ route }) => ({ headerShown: false, tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: '#64748b', tabBarLabelStyle: { fontSize: 11, fontWeight: '700' }, tabBarStyle: { height: 64, paddingTop: 7, paddingBottom: 7 }, tabBarIcon: ({ focused }) => <Text style={{ fontSize: 18, opacity: focused ? 1 : 0.6 }}>{({ Search: '⌕', Applications: '▤', Resume: '✎', Saved: '▧' })[route.name]}</Text> })}>
    <Tabs.Screen name="Search" component={HomeScreen} options={{ title: 'Find jobs' }} />
    <Tabs.Screen name="Applications" component={ApplicationsScreen} options={{ title: 'Applied' }} />
    <Tabs.Screen name="Resume" component={ResumeProfileScreen} options={{ title: 'Profile' }} />
    <Tabs.Screen name="Saved" component={SavedResumesScreen} options={{ title: 'My resumes' }} />
  </Tabs.Navigator>
}

export default function App() {
  return <AuthProvider><AppShell /></AuthProvider>
}
function AppShell() {
  const auth = useAuth()
  if (!auth.ready) return <View style={[styles.screen, { alignItems: 'center', justifyContent: 'center' }]}><ActivityIndicator size="large" color={colors.primary} /></View>
  return <><StatusBar barStyle="dark-content" backgroundColor={colors.canvas} /><NavigationContainer>
    {auth.user ? <Stack.Navigator screenOptions={{ headerShown: false }}><Stack.Screen name="Main" component={MainTabs} /></Stack.Navigator> : <Stack.Navigator screenOptions={{ headerShown: false }}><Stack.Screen name="SignIn" component={LoginScreen} /></Stack.Navigator>}
  </NavigationContainer></>
}
