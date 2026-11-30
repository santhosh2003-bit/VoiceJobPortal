const { withGradleProperties } = require('@expo/config-plugins')

module.exports = function withCmakeVersion(config) {
  return withGradleProperties(config, (mod) => {
    const cmakeVersion = mod.modResults.find(
      (property) => property.type === 'property' && property.key === 'android.cmakeVersion'
    )
    if (cmakeVersion) {
      cmakeVersion.value = '4.1.2'
    } else {
      mod.modResults.push({ type: 'property', key: 'android.cmakeVersion', value: '4.1.2' })
    }
    return mod
  })
}
