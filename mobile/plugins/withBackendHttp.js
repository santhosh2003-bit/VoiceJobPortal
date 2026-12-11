const { withAndroidManifest } = require('@expo/config-plugins')

// The local FastAPI server uses HTTP. This permits development builds to call
// it from Android; production deployments should use HTTPS.
module.exports = function withBackendHttp(config) {
  return withAndroidManifest(config, (mod) => {
    const application = mod.modResults.manifest.application?.[0]
    if (application) application.$['android:usesCleartextTraffic'] = 'true'
    return mod
  })
}
