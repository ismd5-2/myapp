package com.ismd5.agent

import android.os.Bundle
import rikka.shizuku.ShizukuProvider

class LegacyShizukuProvider:ShizukuProvider() {
    override fun call(method:String,arg:String?,extras:Bundle?):Bundle? {
        val ctx=context ?: return null
        if(AgentControlPrefs(ctx).mode!=ControlMode.EXTERNAL) return null
        return super.call(method,arg,extras)
    }
}
