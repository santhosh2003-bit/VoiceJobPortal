package com.voicehire.mobile

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.ViewManager

class VoiceAudioPackage : BaseReactPackage() {
    override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
        if (name == "VoiceAudioSession") VoiceAudioSessionModule(reactContext) else null

    override fun createViewManagers(
        reactContext: ReactApplicationContext,
    ): List<ViewManager<in Nothing, in Nothing>> = emptyList()

    override fun getReactModuleInfoProvider(): ReactModuleInfoProvider =
        ReactModuleInfoProvider {
            mapOf(
                "VoiceAudioSession" to ReactModuleInfo(
                    "VoiceAudioSession",
                    VoiceAudioSessionModule::class.java.name,
                    false,
                    false,
                    false,
                    false,
                ),
            )
        }
}
