const fs = require('fs')
const path = require('path')

function patchFile(filePath, marker, replacer) {
  if (!fs.existsSync(filePath)) return false
  const original = fs.readFileSync(filePath, 'utf8')
  if (original.includes(marker)) return false
  const updated = replacer(original)
  if (updated === original) {
    throw new Error(`Could not apply Android AEC patch to ${filePath}`)
  }
  fs.writeFileSync(filePath, updated, 'utf8')
  return true
}

function applyAndroidSpeechAecPatch(projectRoot = path.resolve(__dirname, '..')) {
  const pkgRoot = path.join(
    projectRoot,
    'node_modules',
    'expo-speech-recognition',
    'android',
    'src',
    'main',
    'java',
    'expo',
    'modules',
    'speechrecognition',
  )
  if (!fs.existsSync(pkgRoot)) return { patched: 0 }

  let patched = 0

  if (
    patchFile(
      path.join(pkgRoot, 'ExpoSpeechRecognitionOptions.kt'),
      'androidVoiceProcessingEnabled',
      (src) =>
        src.replace(
          /val iosVoiceProcessingEnabled: Boolean\? = false/,
          'val iosVoiceProcessingEnabled: Boolean? = false\n\n    @Field\n    val androidVoiceProcessingEnabled: Boolean? = false',
        ),
    )
  ) {
    patched += 1
  }

  if (
    patchFile(
      path.join(pkgRoot, 'ExpoSpeechService.kt'),
      'androidVoiceProcessingEnabled',
      (src) =>
        src.replace(
          /if \(options\.recordingOptions\?\.persist == true\) \{\s*audioRecorder = ExpoAudioRecorder\(reactContext, resolveFilePathFromConfig\(options\.recordingOptions\)\)\s*\} else if \(options\.continuous == true\) \{\s*\/\/ Feature: Continuous transcription from microphone using `RecognizerIntent\.EXTRA_AUDIO_SOURCE`\s*\/\/ This also has the side effect of not playing the "beep" sound when starting and stopping recognition\s*audioRecorder = ExpoAudioRecorder\(reactContext, null\)\s*\}/,
          `val useVoiceProcessing = options.androidVoiceProcessingEnabled == true\n            if (options.recordingOptions?.persist == true) {\n                audioRecorder = ExpoAudioRecorder(reactContext, resolveFilePathFromConfig(options.recordingOptions), useVoiceProcessing)\n            } else if (options.continuous == true) {\n                // Feature: Continuous transcription from microphone using \`RecognizerIntent.EXTRA_AUDIO_SOURCE\`\n                // This also has the side effect of not playing the "beep" sound when starting and stopping recognition\n                audioRecorder = ExpoAudioRecorder(reactContext, null, useVoiceProcessing)\n            }`,
        ),
    )
  ) {
    patched += 1
  }

  if (
    patchFile(
      path.join(pkgRoot, 'ExpoAudioRecorder.kt'),
      'AcousticEchoCanceler',
      (src) => {
        let next = src.replace(
          'import android.media.MediaRecorder',
          'import android.media.MediaRecorder\nimport android.media.audiofx.AcousticEchoCanceler\nimport android.media.audiofx.NoiseSuppressor',
        )
        next = next.replace(
          'private val outputFilePath: String?,',
          'private val outputFilePath: String?,\n    private val useVoiceProcessing: Boolean = false,',
        )
        next = next.replace(
          'private val bufferSizeInBytes = AudioRecord.getMinBufferSize(sampleRateInHz, channelConfig, audioFormat)',
          'private val bufferSizeInBytes = AudioRecord.getMinBufferSize(sampleRateInHz, channelConfig, audioFormat).let { if (it > 0) maxOf(it, 4096) else 4096 }\n    private var echoCanceler: AcousticEchoCanceler? = null\n    private var noiseSuppressor: NoiseSuppressor? = null',
        )
        next = next.replace(
          /AudioRecord\(\s*MediaRecorder\.AudioSource\.VOICE_RECOGNITION,/,
          'AudioRecord(\n            if (useVoiceProcessing) MediaRecorder.AudioSource.VOICE_COMMUNICATION else MediaRecorder.AudioSource.VOICE_RECOGNITION,',
        )
        next = next.replace(
          'this.startRecording()',
          `if (useVoiceProcessing) {
                try {
                    if (AcousticEchoCanceler.isAvailable()) {
                        echoCanceler = AcousticEchoCanceler.create(this.audioSessionId)?.apply { enabled = true }
                    }
                } catch (e: Throwable) {
                    Log.w(TAG, "Failed to attach AcousticEchoCanceler", e)
                }
                try {
                    if (NoiseSuppressor.isAvailable()) {
                        noiseSuppressor = NoiseSuppressor.create(this.audioSessionId)?.apply { enabled = true }
                    }
                } catch (e: Throwable) {
                    Log.w(TAG, "Failed to attach NoiseSuppressor", e)
                }
            }
            this.startRecording()`,
        )
        next = next.replace(
          'audioRecorder?.release()',
          `try { echoCanceler?.release() } catch (_: Throwable) {}
        echoCanceler = null
        try { noiseSuppressor?.release() } catch (_: Throwable) {}
        noiseSuppressor = null
        audioRecorder?.release()`,
        )
        return next
      },
    )
  ) {
    patched += 1
  }

  return { patched }
}

if (require.main === module) {
  const result = applyAndroidSpeechAecPatch()
  console.log(`expo-speech-recognition Android AEC patch check complete (updated ${result.patched} file(s))`)
}

module.exports = { applyAndroidSpeechAecPatch }
