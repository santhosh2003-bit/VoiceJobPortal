const { withDangerousMod } = require('@expo/config-plugins')
const { applyAndroidSpeechAecPatch } = require('../scripts/patch-speech-recognition')

module.exports = function withAndroidSpeechAec(config) {
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      applyAndroidSpeechAecPatch(mod.modRequest.projectRoot)
      return mod
    },
  ])
}
