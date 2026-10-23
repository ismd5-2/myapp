package com.ismd5.notifyvn

import android.app.job.JobParameters
import android.app.job.JobService

/** Automatic check/download while online. Installation always requires explicit user interaction. */
class UpdateJobService : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        Thread {
            try {
                UpdateManager.check(applicationContext,auto=true)
                HotUpdate.check(applicationContext)
            }
            finally { jobFinished(params,false) }
        }.start()
        return true
    }
    override fun onStopJob(params: JobParameters): Boolean = true
}
