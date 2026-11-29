const fs = require('fs')
const path = require('path')
const { AndroidConfig, withDangerousMod, withMainApplication, withPlugins } = require('@expo/config-plugins')

function withVoiceAudioNativeFiles(config) {
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const projectRoot = mod.modRequest.projectRoot
      const targetDir = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        'com',
        'voicehire',
        'mobile',
      )
      fs.mkdirSync(targetDir, { recursive: true })
      for (const file of ['VoiceAudioSessionModule.kt', 'VoiceAudioPackage.kt']) {
        const src = path.join(projectRoot, 'native', 'android', file)
        const dst = path.join(targetDir, file)
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, dst)
        }
      }
      return mod
    },
  ])
}

function withVoiceAudioPackageRegistration(config) {
  return withMainApplication(config, (mod) => {
    const contents = mod.modResults.contents
    if (!contents.includes('VoiceAudioPackage()')) {
      mod.modResults.contents = contents.replace(
        /PackageList\(this\)\.packages\.apply\s*\{/,
        (match) => `${match}\n          add(VoiceAudioPackage())`,
      )
    }
    return mod
  })
}

module.exports = function withVoiceAudioSession(config) {
  return withPlugins(config, [
    [AndroidConfig.Permissions.withPermissions, ['android.permission.MODIFY_AUDIO_SETTINGS']],
    withVoiceAudioNativeFiles,
    withVoiceAudioPackageRegistration,
  ])
}
