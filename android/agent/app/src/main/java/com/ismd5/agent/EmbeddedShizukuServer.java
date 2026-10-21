package com.ismd5.agent;

import android.content.ComponentName;
import android.content.Intent;
import android.os.*;
import moe.shizuku.server.*;
import rikka.shizuku.ShizukuApiConstants;

/**
 * App-scoped implementation of the Shizuku 13 Binder protocol. Only this Agent UID
 * can attach, and only its fixed UiShellService can be bound. No general shell API.
 */
public final class EmbeddedShizukuServer extends IShizukuService.Stub {
    private final int owner;
    private final UiShellService ui = new UiShellService();
    private IShizukuApplication application;
    public EmbeddedShizukuServer(int owner) {this.owner=owner;}
    // Only EmbeddedShellMain calls this locally; no additional Binder operation is exported.
    public IBinder controlBinder() {return ui;}
    private void enforce() {
        if(Binder.getCallingUid()!=owner) throw new SecurityException("Agent UID only");
    }
    @Override public int getVersion() {enforce();return 13;}
    @Override public int getUid() {enforce();return android.os.Process.myUid();}
    @Override public String getSELinuxContext() {enforce();return "u:r:shell:s0";}
    @Override public int checkPermission(String permission) {enforce();return -1;}
    @Override public boolean checkSelfPermission() {enforce();return true;}
    @Override public boolean shouldShowRequestPermissionRationale() {enforce();return false;}
    @Override public void attachApplication(IShizukuApplication app,Bundle args) throws RemoteException {
        enforce();
        if(args==null || !"com.ismd5.agent".equals(args.getString(ShizukuApiConstants.ATTACH_APPLICATION_PACKAGE_NAME)))
            throw new SecurityException("Agent package only");
        application=app;
        app.asBinder().linkToDeath(()->System.exit(0),0);
        Bundle reply=new Bundle();
        reply.putInt(ShizukuApiConstants.BIND_APPLICATION_SERVER_UID,2000);
        reply.putInt(ShizukuApiConstants.BIND_APPLICATION_SERVER_VERSION,13);
        reply.putInt(ShizukuApiConstants.BIND_APPLICATION_SERVER_PATCH_VERSION,0);
        reply.putString(ShizukuApiConstants.BIND_APPLICATION_SERVER_SECONTEXT,"u:r:shell:s0");
        reply.putBoolean(ShizukuApiConstants.BIND_APPLICATION_PERMISSION_GRANTED,true);
        reply.putBoolean(ShizukuApiConstants.BIND_APPLICATION_SHOULD_SHOW_REQUEST_PERMISSION_RATIONALE,false);
        app.bindApplication(reply);
    }
    @Override public void requestPermission(int requestCode) throws RemoteException {
        enforce();if(application==null) throw new SecurityException("Attach first");
        Bundle reply=new Bundle();reply.putBoolean(ShizukuApiConstants.REQUEST_PERMISSION_REPLY_ALLOWED,true);
        application.dispatchRequestPermissionResult(requestCode,reply);
    }
    @Override public int addUserService(IShizukuServiceConnection conn,Bundle args) throws RemoteException {
        enforce();
        ComponentName component=args==null?null:args.getParcelable(ShizukuApiConstants.USER_SERVICE_ARG_COMPONENT);
        if(component==null || !"com.ismd5.agent".equals(component.getPackageName())
                || !UiShellService.class.getName().equals(component.getClassName()))
            throw new SecurityException("Fixed Agent service only");
        conn.connected(ui);return 3;
    }
    @Override public int removeUserService(IShizukuServiceConnection conn,Bundle args) {enforce();return 0;}
    @Override public void exit() {enforce();System.exit(0);}
    private SecurityException unsupported() {enforce();return new SecurityException("Unsupported Agent operation");}
    @Override public IRemoteProcess newProcess(String[] cmd,String[] env,String dir) {throw unsupported();}
    @Override public String getSystemProperty(String name,String fallback) {throw unsupported();}
    @Override public void setSystemProperty(String name,String value) {throw unsupported();}
    @Override public void attachUserService(IBinder binder,Bundle args) {throw unsupported();}
    @Override public void dispatchPackageChanged(Intent intent) {throw unsupported();}
    @Override public boolean isHidden(int uid) {enforce();return false;}
    @Override public void dispatchPermissionConfirmationResult(int uid,int pid,int code,Bundle data) {throw unsupported();}
    @Override public int getFlagsForUid(int uid,int mask) {throw unsupported();}
    @Override public void updateFlagsForUid(int uid,int mask,int value) {throw unsupported();}
}
