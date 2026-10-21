package com.ismd5.agent;

import android.content.AttributionSource;
import android.content.IContentProvider;
import android.content.pm.ApplicationInfo;
import android.os.*;
import rikka.hidden.compat.ActivityManagerApis;
import rikka.hidden.compat.PackageManagerApis;

/** Started only by the local paired ADB transport, never as a normal app service. */
public final class EmbeddedShellMain {
    public static volatile int ownerUid=-1;
    public static void main(String[] args) throws Exception {
        if(args.length!=1 || !args[0].matches("[a-f0-9-]{36}")) throw new SecurityException("Start token required");
        if(android.os.Process.myUid()!=2000) throw new SecurityException("ADB shell only");
        ApplicationInfo info=PackageManagerApis.getApplicationInfoNoThrow("com.ismd5.agent",0,0);
        if(info==null) throw new SecurityException("Agent not installed");
        ownerUid=info.uid;
        Looper.prepareMainLooper();
        EmbeddedShizukuServer server=new EmbeddedShizukuServer(ownerUid);
        String authority="com.ismd5.agent.embedded";
        IContentProvider provider=null;
        try {
            provider=ActivityManagerApis.getContentProviderExternal(authority,0,null,authority);
            if(provider==null) throw new IllegalStateException("Agent provider unavailable");
            Bundle data=new Bundle();data.putBinder("service",server);data.putBinder("control",server.controlBinder());
            Bundle result;
            if(Build.VERSION.SDK_INT>=31)
                result=provider.call(new AttributionSource.Builder(2000).setPackageName("com.android.shell").build(),authority,"attach",args[0],data);
            else result=provider.call("com.android.shell",null,authority,"attach",args[0],data);
            if(result==null || !result.getBoolean("ok")) throw new SecurityException("Agent control disabled");
        } finally {
            if(provider!=null) ActivityManagerApis.removeContentProviderExternal(authority,null);
        }
        // If the APK changes, the client process dies and its linked binder terminates us.
        Looper.loop();
    }
}
