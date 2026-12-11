// Live information spoken by the assistant: weather (Open-Meteo, free, no key) and the phone's own clock.
// The phone calls Open-Meteo directly, so the user's location never reaches the VoiceHire server.

const WEATHER_WORDS = {
  0: 'clear skies', 1: 'mostly clear skies', 2: 'partly cloudy skies', 3: 'overcast skies',
  45: 'fog', 48: 'freezing fog', 51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle',
  56: 'freezing drizzle', 57: 'heavy freezing drizzle', 61: 'light rain', 63: 'rain', 65: 'heavy rain',
  66: 'freezing rain', 67: 'heavy freezing rain', 71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains',
  80: 'light showers', 81: 'showers', 82: 'heavy showers', 85: 'snow showers', 86: 'heavy snow showers',
  95: 'a thunderstorm', 96: 'a thunderstorm with hail', 99: 'a severe thunderstorm with hail',
}

function weatherDescription(code) {
  return WEATHER_WORDS[Number(code)] || 'mixed weather'
}

async function getJson(url, fetchImpl = fetch) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10000)
  try {
    const response = await fetchImpl(url, { signal: controller.signal })
    if (!response.ok) throw new Error(`Weather service error (${response.status})`)
    return await response.json()
  } finally {
    clearTimeout(timer)
  }
}

/** "Pune" -> { latitude, longitude, name } using Open-Meteo's geocoder (India first). */
async function geocodeCity(city, fetchImpl = fetch) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=5&language=en&format=json`
  const data = await getJson(url, fetchImpl)
  const results = data?.results || []
  const place = results.find((r) => r.country_code === 'IN') || results[0]
  if (!place) return null
  return { latitude: place.latitude, longitude: place.longitude, name: [place.name, place.admin1].filter(Boolean).join(', ') }
}

async function fetchWeather({ latitude, longitude }, fetchImpl = fetch) {
  const url = 'https://api.open-meteo.com/v1/forecast'
    + `?latitude=${latitude}&longitude=${longitude}`
    + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m'
    + '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1'
  return getJson(url, fetchImpl)
}

/** Open-Meteo response -> one spoken sentence. */
function weatherSpeech(data, placeName) {
  const now = data?.current
  if (!now) return 'Sorry, I could not get the weather right now.'
  const round = (n) => Math.round(Number(n))
  const where = placeName ? ` in ${placeName}` : ''
  let text = `Right now${where} it's ${round(now.temperature_2m)} degrees Celsius with ${weatherDescription(now.weather_code)}`
  if (Math.abs(Number(now.apparent_temperature) - Number(now.temperature_2m)) >= 2) {
    text += `, and it feels like ${round(now.apparent_temperature)}`
  }
  text += `. Humidity is ${round(now.relative_humidity_2m)} percent and the wind is ${round(now.wind_speed_10m)} kilometres per hour.`
  const day = data.daily
  if (day?.temperature_2m_max?.length) {
    text += ` Today's high is ${round(day.temperature_2m_max[0])} and the low is ${round(day.temperature_2m_min[0])} degrees.`
    const rain = Number(day.precipitation_probability_max?.[0])
    if (Number.isFinite(rain)) {
      text += rain >= 60 ? ` There's a ${rain} percent chance of rain, so carry an umbrella.`
        : rain >= 30 ? ` There's a ${rain} percent chance of rain.` : ' Rain is unlikely.'
    }
  }
  return text
}

/** The phone's clock -> "It's 3:45 PM." / "Today is Sunday, 6 December 2026." */
function timeSpeech(kind, now = new Date()) {
  if (kind === 'time') {
    const time = now.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })
    return `It's ${time.replace(/\s*([ap])\.?\s*m\.?/i, (_, x) => ` ${x.toUpperCase()}M`)}.`
  }
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  return `Today is ${days[now.getDay()]}, ${now.getDate()} ${months[now.getMonth()]} ${now.getFullYear()}.`
}

module.exports = { fetchWeather, geocodeCity, timeSpeech, weatherDescription, weatherSpeech }
