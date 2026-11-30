import { registerRootComponent } from 'expo'
import { Blob } from 'expo-blob'
import App from './src/App'

// Expo Fetch avoids the React Native Blob base64 conversion when this is global.
globalThis.Blob = Blob
registerRootComponent(App)
