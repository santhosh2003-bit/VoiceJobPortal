const { existsSync } = require('node:fs')
const { spawnSync } = require('node:child_process')
const path = require('node:path')

if (process.env.EAS_BUILD_PLATFORM !== 'android') {
  process.exit(0)
}

const sdkRoot = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
if (!sdkRoot) {
  console.error('Android SDK root was not set in the EAS build environment.')
  process.exit(1)
}

const cmakePath = path.join(sdkRoot, 'cmake', '4.1.2', 'bin', 'cmake')
if (existsSync(cmakePath)) {
  console.log('Android CMake 4.1.2 is already installed.')
  process.exit(0)
}

const sdkManager = path.join(sdkRoot, 'cmdline-tools', 'latest', 'bin', 'sdkmanager')
if (!existsSync(sdkManager)) {
  console.error(`Android SDK manager was not found at ${sdkManager}`)
  process.exit(1)
}

console.log('Installing Android CMake 4.1.2 for the EAS build...')
const install = spawnSync(
  'bash',
  ['-lc', `yes | "${sdkManager}" --install "cmake;4.1.2"`],
  { stdio: 'inherit', env: process.env },
)

if (install.error) {
  console.error(`Could not start Android SDK manager: ${install.error.message}`)
  process.exit(1)
}
if (install.status !== 0) {
  console.error(`Android CMake 4.1.2 installation failed (exit code ${install.status}).`)
  process.exit(install.status || 1)
}

if (!existsSync(cmakePath)) {
  console.error('SDK manager completed, but Android CMake 4.1.2 was not found afterward.')
  process.exit(1)
}

console.log('Android CMake 4.1.2 is ready.')
