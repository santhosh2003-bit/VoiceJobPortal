import { StyleSheet } from 'react-native'

export const colors = {
  ink: '#111827', muted: '#64748b', line: '#e2e8f0', surface: '#ffffff', canvas: '#f8fafc',
  primary: '#4f46e5', primaryDark: '#312e81', violet: '#7c3aed', lavender: '#f5f3ff',
  green: '#047857', greenBg: '#ecfdf5', red: '#be123c', redBg: '#fff1f2', navy: '#0b1024',
}
export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  scroll: { padding: 18, paddingBottom: 36 },
  heading: { fontSize: 26, fontWeight: '800', color: colors.ink, letterSpacing: -0.5 },
  subheading: { fontSize: 14, lineHeight: 21, color: colors.muted, marginTop: 5 },
  card: { backgroundColor: colors.surface, borderRadius: 18, padding: 16, borderWidth: 1, borderColor: colors.line, marginTop: 12 },
  input: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 12, minHeight: 46, paddingHorizontal: 13, paddingVertical: 11, color: colors.ink, fontSize: 15 },
  button: { minHeight: 46, paddingHorizontal: 16, borderRadius: 12, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, backgroundColor: colors.primary },
  buttonText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  secondaryButton: { minHeight: 44, paddingHorizontal: 14, borderRadius: 12, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 7, backgroundColor: colors.lavender, borderWidth: 1, borderColor: '#ddd6fe' },
  secondaryText: { color: colors.primaryDark, fontWeight: '700', fontSize: 14 },
  label: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 6, letterSpacing: 0.25 },
  error: { color: colors.red, backgroundColor: colors.redBg, borderRadius: 12, padding: 12, marginTop: 12, lineHeight: 20 },
  chip: { alignSelf: 'flex-start', backgroundColor: colors.lavender, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 99, color: colors.primaryDark, overflow: 'hidden', fontSize: 12, fontWeight: '700' },
})
