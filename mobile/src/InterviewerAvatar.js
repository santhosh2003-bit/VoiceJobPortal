import React, { useEffect, useRef } from 'react'
import { Animated, Easing, Text, View } from 'react-native'

// An animated AI interviewer drawn with plain views (no image assets).
//   mood:    'neutral' | 'listening' | 'thinking' | 'happy' | 'concerned' | 'encouraging'
//   talking: the mouth moves while the assistant is speaking
const MOOD_LABEL = {
  neutral: 'Ready when you are', listening: 'Listening…', thinking: 'Thinking…', happy: 'Great answer!',
  concerned: "Let's fix that", encouraging: 'You can do this',
}
const SKIN = '#f2c9a5'
const HAIR = '#3b2a26'
const INK = '#2b1d1a'

function useLoop(factory, active) {
  const value = useRef(new Animated.Value(0)).current
  useEffect(() => {
    if (!active) {
      value.stopAnimation()
      value.setValue(0)
      return undefined
    }
    const loop = Animated.loop(factory(value))
    loop.start()
    return () => loop.stop()
  }, [active])
  return value
}

export default function InterviewerAvatar({ mood = 'neutral', talking = false, size = 132, showLabel = true }) {
  const s = size / 132 // everything is drawn for 132px and scaled
  const blink = useLoop((v) => Animated.sequence([
    Animated.delay(2600),
    Animated.timing(v, { toValue: 1, duration: 90, useNativeDriver: true }),
    Animated.timing(v, { toValue: 0, duration: 110, useNativeDriver: true }),
  ]), true)
  const mouth = useLoop((v) => Animated.sequence([
    Animated.timing(v, { toValue: 1, duration: 140, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    Animated.timing(v, { toValue: 0.3, duration: 120, useNativeDriver: true }),
    Animated.timing(v, { toValue: 0.8, duration: 130, useNativeDriver: true }),
    Animated.timing(v, { toValue: 0, duration: 150, useNativeDriver: true }),
  ]), talking)
  const pulse = useLoop((v) => Animated.sequence([
    Animated.timing(v, { toValue: 1, duration: 900, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    Animated.timing(v, { toValue: 0, duration: 0, useNativeDriver: true }),
  ]), mood === 'listening' && !talking)
  const dots = useLoop((v) => Animated.timing(v, { toValue: 3, duration: 1200, easing: Easing.linear, useNativeDriver: false }),
    mood === 'thinking')

  const eyeScaleY = blink.interpolate({ inputRange: [0, 1], outputRange: [1, 0.1] })
  const tilt = mood === 'encouraging' ? '-6deg' : mood === 'thinking' ? '4deg' : '0deg'
  const look = mood === 'thinking' ? { x: 3 * s, y: -3 * s } : { x: 0, y: 0 }
  const browTilt = mood === 'concerned' ? 14 : mood === 'listening' ? -6 : 0
  const browLift = mood === 'listening' || mood === 'happy' ? -3 * s : mood === 'concerned' ? 2 * s : 0
  const ring = mood === 'happy' ? '#16a34a' : mood === 'concerned' ? '#f97316' : mood === 'listening' ? '#7c3aed' : '#4f46e5'

  const eye = (side) => mood === 'happy' && !talking
    ? <View key={side} style={{ width: 16 * s, height: 8 * s, borderTopLeftRadius: 9 * s, borderTopRightRadius: 9 * s, borderWidth: 3 * s, borderBottomWidth: 0, borderColor: INK }} />
    : <Animated.View key={side} style={{ width: 11 * s, height: 13 * s, borderRadius: 6 * s, backgroundColor: INK, transform: [{ translateX: look.x }, { translateY: look.y }, { scaleY: eyeScaleY }] }}>
        <View style={{ position: 'absolute', top: 2 * s, left: 2 * s, width: 4 * s, height: 4 * s, borderRadius: 2 * s, backgroundColor: '#fff' }} />
      </Animated.View>
  const brow = (side) => <View key={side} style={{
    width: 18 * s, height: 3.5 * s, borderRadius: 2 * s, backgroundColor: HAIR,
    transform: [{ translateY: browLift }, { rotate: `${side === 'left' ? browTilt : -browTilt}deg` }],
  }} />

  let mouthView
  if (talking) {
    mouthView = <Animated.View style={{ width: 22 * s, height: 16 * s, borderRadius: 10 * s, backgroundColor: '#7a2e2e', overflow: 'hidden', transform: [{ scaleY: mouth.interpolate({ inputRange: [0, 1], outputRange: [0.25, 1] }) }] }}>
      <View style={{ position: 'absolute', bottom: 0, left: 4 * s, right: 4 * s, height: 6 * s, borderRadius: 4 * s, backgroundColor: '#e57373' }} />
    </Animated.View>
  } else if (mood === 'happy') {
    mouthView = <View style={{ width: 38 * s, height: 18 * s, borderBottomLeftRadius: 19 * s, borderBottomRightRadius: 19 * s, backgroundColor: '#7a2e2e', overflow: 'hidden' }}>
      <View style={{ height: 5 * s, backgroundColor: '#fff' }} />
    </View>
  } else if (mood === 'concerned') {
    mouthView = <View style={{ width: 26 * s, height: 10 * s, borderTopLeftRadius: 13 * s, borderTopRightRadius: 13 * s, borderWidth: 3 * s, borderBottomWidth: 0, borderColor: INK, marginTop: 4 * s }} />
  } else if (mood === 'thinking') {
    mouthView = <View style={{ width: 18 * s, height: 3 * s, borderRadius: 2 * s, backgroundColor: INK, transform: [{ translateX: 6 * s }, { rotate: '-8deg' }] }} />
  } else if (mood === 'listening') {
    mouthView = <View style={{ width: 12 * s, height: 10 * s, borderRadius: 6 * s, backgroundColor: '#7a2e2e' }} />
  } else {
    const wide = mood === 'encouraging' ? 34 : 28
    mouthView = <View style={{ width: wide * s, height: 12 * s, borderBottomLeftRadius: 14 * s, borderBottomRightRadius: 14 * s, borderWidth: 3 * s, borderTopWidth: 0, borderColor: INK }} />
  }

  return <View style={{ alignItems: 'center' }} accessibilityRole="image" accessibilityLabel={`AI interviewer, ${talking ? 'speaking' : MOOD_LABEL[mood] || mood}`}>
    <View style={{ width: size + 24 * s, height: size + 24 * s, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View pointerEvents="none" style={{
        position: 'absolute', width: size + 20 * s, height: size + 20 * s, borderRadius: (size + 20 * s) / 2, borderWidth: 3 * s, borderColor: ring,
        opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [mood === 'listening' && !talking ? 0.7 : 0.35, 0] }),
        transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.18] }) }],
      }} />
      <View style={{ width: size + 8 * s, height: size + 8 * s, borderRadius: (size + 8 * s) / 2, borderWidth: 4 * s, borderColor: ring, backgroundColor: '#eef2ff', alignItems: 'center', justifyContent: 'flex-end', overflow: 'hidden', transform: [{ rotate: tilt }] }}>
        {/* shoulders and collar */}
        <View style={{ position: 'absolute', bottom: -30 * s, width: 112 * s, height: 62 * s, borderTopLeftRadius: 50 * s, borderTopRightRadius: 50 * s, backgroundColor: '#4f46e5' }} />
        <View style={{ position: 'absolute', bottom: 12 * s, width: 16 * s, height: 16 * s, backgroundColor: '#fff', transform: [{ rotate: '45deg' }] }} />
        {/* neck */}
        <View style={{ position: 'absolute', bottom: 22 * s, width: 22 * s, height: 18 * s, backgroundColor: '#e0b089' }} />
        {/* head */}
        <View style={{ position: 'absolute', bottom: 34 * s, width: 70 * s, height: 80 * s, borderRadius: 36 * s, backgroundColor: SKIN, alignItems: 'center' }}>
          <View style={{ position: 'absolute', top: -6 * s, width: 76 * s, height: 34 * s, borderTopLeftRadius: 38 * s, borderTopRightRadius: 38 * s, borderBottomLeftRadius: 12 * s, borderBottomRightRadius: 22 * s, backgroundColor: HAIR }} />
          <View style={{ position: 'absolute', top: 28 * s, flexDirection: 'row', gap: 16 * s }}>{[brow('left'), brow('right')]}</View>
          <View style={{ position: 'absolute', top: 36 * s, flexDirection: 'row', gap: 20 * s, alignItems: 'center' }}>{[eye('left'), eye('right')]}</View>
          {mood === 'happy' ? <View style={{ position: 'absolute', top: 50 * s, flexDirection: 'row', gap: 34 * s }}>
            <View style={{ width: 10 * s, height: 6 * s, borderRadius: 5 * s, backgroundColor: '#f19a9a', opacity: 0.8 }} />
            <View style={{ width: 10 * s, height: 6 * s, borderRadius: 5 * s, backgroundColor: '#f19a9a', opacity: 0.8 }} />
          </View> : null}
          <View style={{ position: 'absolute', top: 47 * s, width: 6 * s, height: 9 * s, borderBottomLeftRadius: 4 * s, borderBottomRightRadius: 4 * s, backgroundColor: '#dba383' }} />
          <View style={{ position: 'absolute', top: 60 * s, alignItems: 'center' }}>{mouthView}</View>
        </View>
      </View>
      {mood === 'thinking' ? <View pointerEvents="none" style={{ position: 'absolute', top: 2 * s, right: 0, flexDirection: 'row', gap: 4 * s, backgroundColor: '#fff', borderRadius: 12 * s, paddingHorizontal: 8 * s, paddingVertical: 5 * s, borderWidth: 1, borderColor: '#e2e8f0' }}>
        {[0, 1, 2].map((i) => <Animated.View key={i} style={{ width: 6 * s, height: 6 * s, borderRadius: 3 * s, backgroundColor: '#7c3aed', opacity: dots.interpolate({ inputRange: [0, 1, 2, 3], outputRange: i === 0 ? [1, 0.3, 0.3, 1] : i === 1 ? [0.3, 1, 0.3, 0.3] : [0.3, 0.3, 1, 0.3] }) }} />)}
      </View> : null}
    </View>
    {showLabel ? <Text style={{ marginTop: 6, color: ring, fontWeight: '800', fontSize: 12, letterSpacing: 0.3 }}>{talking ? 'Speaking…' : MOOD_LABEL[mood] || ''}</Text> : null}
  </View>
}
