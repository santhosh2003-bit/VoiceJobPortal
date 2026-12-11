package com.voicehire.mobile

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap

class VoiceAudioSessionModule(
    reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

    private val audioManager: AudioManager? by lazy {
        reactApplicationContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    }
    private val mainHandler = Handler(Looper.getMainLooper())
    private val sessionLock = Any()

    private var sessionActive = false
    private var previousMode: Int? = null
    private var previousSpeakerphoneOn: Boolean? = null
    private var focusRequest: AudioFocusRequest? = null
    private var deviceCallback: AudioDeviceCallback? = null

    private val legacyFocusListener = AudioManager.OnAudioFocusChangeListener { /* keep transient session */ }

    override fun getName(): String = "VoiceAudioSession"

    @ReactMethod
    fun getCapabilities(promise: Promise) {
        try {
            promise.resolve(buildStateMap())
        } catch (e: Throwable) {
            promise.reject("AUDIO_CAPABILITIES_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun activateSession(promise: Promise) {
        mainHandler.post {
            try {
                activateSessionInternal()
                promise.resolve(buildStateMap())
            } catch (e: Throwable) {
                promise.reject("AUDIO_SESSION_ACTIVATE_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun deactivateSession(promise: Promise) {
        mainHandler.post {
            try {
                deactivateSessionInternal()
                promise.resolve(buildStateMap())
            } catch (e: Throwable) {
                promise.reject("AUDIO_SESSION_DEACTIVATE_ERROR", e.message, e)
            }
        }
    }

    override fun invalidate() {
        mainHandler.post {
            try {
                deactivateSessionInternal()
            } catch (_: Throwable) {
            }
        }
        super.invalidate()
    }

    private fun activateSessionInternal() {
        val manager = audioManager ?: return
        synchronized(sessionLock) {
            if (!sessionActive) {
                previousMode = manager.mode
                @Suppress("DEPRECATION")
                previousSpeakerphoneOn = manager.isSpeakerphoneOn
                requestFocus(manager)
                manager.mode = AudioManager.MODE_IN_COMMUNICATION
                registerDeviceCallback(manager)
                sessionActive = true
            }
            updateCommunicationRoute(manager)
        }
    }

    private fun deactivateSessionInternal() {
        val manager = audioManager ?: return
        synchronized(sessionLock) {
            if (!sessionActive) return
            sessionActive = false
            unregisterDeviceCallback(manager)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                try {
                    manager.clearCommunicationDevice()
                } catch (_: Throwable) {
                }
            }
            previousSpeakerphoneOn?.let { prevSpeaker ->
                try {
                    @Suppress("DEPRECATION")
                    manager.isSpeakerphoneOn = prevSpeaker
                } catch (_: Throwable) {
                }
            }
            previousMode?.let { prevMode ->
                try {
                    manager.mode = prevMode
                } catch (_: Throwable) {
                }
            }
            previousMode = null
            previousSpeakerphoneOn = null
            abandonFocus(manager)
        }
    }

    private fun requestFocus(manager: AudioManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val attrs = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build()
            val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                .setAudioAttributes(attrs)
                .setAcceptsDelayedFocusGain(false)
                .setOnAudioFocusChangeListener(legacyFocusListener, mainHandler)
                .build()
            focusRequest = req
            manager.requestAudioFocus(req)
        } else {
            @Suppress("DEPRECATION")
            manager.requestAudioFocus(
                legacyFocusListener,
                AudioManager.STREAM_VOICE_CALL,
                AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK,
            )
        }
    }

    private fun abandonFocus(manager: AudioManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            focusRequest?.let {
                try {
                    manager.abandonAudioFocusRequest(it)
                } catch (_: Throwable) {
                }
            }
            focusRequest = null
        } else {
            @Suppress("DEPRECATION")
            manager.abandonAudioFocus(legacyFocusListener)
        }
    }

    private fun registerDeviceCallback(manager: AudioManager) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || deviceCallback != null) return
        val callback = object : AudioDeviceCallback() {
            override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
                synchronized(sessionLock) {
                    if (sessionActive) updateCommunicationRoute(manager)
                }
            }

            override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) {
                synchronized(sessionLock) {
                    if (sessionActive) updateCommunicationRoute(manager)
                }
            }
        }
        deviceCallback = callback
        manager.registerAudioDeviceCallback(callback, mainHandler)
    }

    private fun unregisterDeviceCallback(manager: AudioManager) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
        deviceCallback?.let {
            try {
                manager.unregisterAudioDeviceCallback(it)
            } catch (_: Throwable) {
            }
        }
        deviceCallback = null
    }

    private fun hasExternalHeadset(manager: AudioManager): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            @Suppress("DEPRECATION")
            return manager.isWiredHeadsetOn || manager.isBluetoothScoOn || manager.isBluetoothA2dpOn
        }
        val outputs = manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        return outputs.any { device ->
            when (device.type) {
                AudioDeviceInfo.TYPE_WIRED_HEADSET,
                AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
                AudioDeviceInfo.TYPE_USB_HEADSET,
                AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
                AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
                AudioDeviceInfo.TYPE_HEARING_AID -> true
                else -> Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    device.type == AudioDeviceInfo.TYPE_BLE_HEADSET
            }
        }
    }

    private fun updateCommunicationRoute(manager: AudioManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val devices = manager.availableCommunicationDevices
            val preferredExternal = listOf(
                AudioDeviceInfo.TYPE_BLE_HEADSET,
                AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
                AudioDeviceInfo.TYPE_USB_HEADSET,
                AudioDeviceInfo.TYPE_WIRED_HEADSET,
                AudioDeviceInfo.TYPE_HEARING_AID,
            ).firstNotNullOfOrNull { targetType ->
                devices.firstOrNull { it.type == targetType }
            }
            if (preferredExternal != null) {
                manager.setCommunicationDevice(preferredExternal)
                return
            }
            if (!hasExternalHeadset(manager)) {
                val speaker = devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
                if (speaker != null) {
                    manager.setCommunicationDevice(speaker)
                }
            } else {
                manager.clearCommunicationDevice()
            }
            return
        }

        @Suppress("DEPRECATION")
        manager.isSpeakerphoneOn = !hasExternalHeadset(manager)
    }

    private fun buildStateMap(): WritableMap {
        val manager = audioManager
        return Arguments.createMap().apply {
            putBoolean("active", sessionActive)
            putBoolean("aecAvailable", AcousticEchoCanceler.isAvailable())
            putBoolean("nsAvailable", NoiseSuppressor.isAvailable())
            putBoolean("agcAvailable", AutomaticGainControl.isAvailable())
            putInt("sdkInt", Build.VERSION.SDK_INT)
            putInt("audioMode", manager?.mode ?: AudioManager.MODE_NORMAL)
            putBoolean("headsetConnected", manager?.let { hasExternalHeadset(it) } ?: false)
        }
    }
}
