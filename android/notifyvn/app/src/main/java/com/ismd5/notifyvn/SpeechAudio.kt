package com.ismd5.notifyvn

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper

/** Process-wide audio observers, registered once. No microphone or phone permission. */
internal class SpeechAudio(private val app: Context, private val interrupt: (ReaderEvent) -> Unit) {
    private val manager = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val main = Handler(Looper.getMainLooper())
    private var focus: AudioFocusRequest? = null

    private fun changed(removed: Boolean) {
        if (AudioOutputs.inCall(app)) interrupt(ReaderEvent.CALL)
        else if (removed && !AudioOutputs.canSpeak(app)) interrupt(ReaderEvent.ROUTE)
        ReaderHealth.changed()
    }

    init {
        val devices = object : AudioDeviceCallback() {
            override fun onAudioDevicesAdded(addedDevices: Array<AudioDeviceInfo>) = changed(false)
            override fun onAudioDevicesRemoved(removedDevices: Array<AudioDeviceInfo>) = changed(true)
        }
        runCatching { manager.registerAudioDeviceCallback(devices, main) }
        if (Build.VERSION.SDK_INT >= 31) {
            runCatching { manager.addOnModeChangedListener(app.mainExecutor) { changed(false) } }
        }
        val noisy = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                if (intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY &&
                    AppSettings.enabled(app, AppSettings.HEADPHONES_ONLY)) interrupt(ReaderEvent.ROUTE)
            }
        }
        val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        runCatching {
            if (Build.VERSION.SDK_INT >= 33) app.registerReceiver(noisy, filter, Context.RECEIVER_NOT_EXPORTED)
            else app.registerReceiver(noisy, filter)
        }
    }

    fun acquire() {
        if (focus != null || !AppSettings.enabled(app, AppSettings.AUDIO_DUCK)) return
        val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
        lateinit var request: AudioFocusRequest
        request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(attrs)
            .setOnAudioFocusChangeListener({ change ->
                if (focus === request && (change == AudioManager.AUDIOFOCUS_LOSS ||
                        change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT)) interrupt(ReaderEvent.FOCUS)
            }, main).build()
        // Android 15 may deny background focus. Ducking remains optional.
        if (runCatching { manager.requestAudioFocus(request) }.getOrNull() ==
            AudioManager.AUDIOFOCUS_REQUEST_GRANTED) focus = request
    }

    fun release() {
        val request = focus ?: return
        focus = null
        runCatching { manager.abandonAudioFocusRequest(request) }
    }
}
