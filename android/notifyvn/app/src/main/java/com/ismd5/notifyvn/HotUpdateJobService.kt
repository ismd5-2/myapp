package com.ismd5.notifyvn

import android.app.job.JobParameters
import android.app.job.JobService

/** Independent background hot-config checks, even when APK auto updates are disabled. */
class HotUpdateJobService: JobService() {
    override fun onStartJob(params:JobParameters):Boolean {
        Thread({
            try { HotUpdate.check(applicationContext) }
            finally { jobFinished(params,false) }
        },"hot-update-job").start()
        return true
    }
    override fun onStopJob(params:JobParameters)=true
}
