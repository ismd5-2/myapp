package com.ismd5.agent;

interface IUiShell {
    String dumpUi() = 1;
    String capture() = 2;
    String tap(int x, int y) = 3;
    String swipe(int x1, int y1, int x2, int y2, int durationMs) = 4;
    String keyEvent(int keyCode) = 5;
    int shellUid() = 6;
    String selectAgentIme() = 7;
    String diagnoseApp(String packageName) = 8;
    String launchApp(String packageName) = 9;
    String captureForOcr() = 10;
    String captureSized(int maxWidth) = 11;
    void destroy() = 16777114;
}
