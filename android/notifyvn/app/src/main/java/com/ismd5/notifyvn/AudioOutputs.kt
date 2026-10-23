package com.ismd5.notifyvn

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build

object AudioOutputs {
    fun isExternalAudioConnected(context: Context): Boolean {
        val manager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        return manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { device ->
            when (device.type) {
                AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
                AudioDeviceInfo.TYPE_WIRED_HEADSET,
                AudioDeviceInfo.TYPE_USB_HEADSET,
                AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
                AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> true
                else -> Build.VERSION.SDK_INT >= 31 &&
                        device.type == AudioDeviceInfo.TYPE_BLE_HEADSET
            }
        }
    }

    fun canSpeak(context: Context): Boolean =
        !AppSettings.enabled(context, AppSettings.HEADPHONES_ONLY) ||
                isExternalAudioConnected(context)
}
