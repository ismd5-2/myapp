#!/usr/bin/env node
'use strict';

/**
 * VPS2 Android Agent release. Signing material never leaves this host.
 * Usage: node scripts/android-agent-release.cjs check | publish
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');

const workspace = process.env.ANDROID_AGENT_RELEASE_WORKTREE ||
  '/opt/ismd5/worktrees/agent-release-main';
const app = path.join(workspace, 'android/agent');
const sdk = '/opt/android-sdk/build-tools/35.0.0';
const signing = '/opt/ismd5/signing/android-agent';
const artifacts = '/opt/ismd5/artifacts';
const trustedCertificate = 'bf4eefeb8c705aed4c474c4d5722208484ae92cc1ac7dc1a73dbef3f200880fd';
const previous = path.join(artifacts, 'ismd5-android-agent-0.6.9-debug.apk');

function run(exe, args, options = {}) {
  const result = spawnSync(exe, args, {encoding:'utf8', maxBuffer:8*1024*1024,
    stdio:['ignore','pipe','pipe'], ...options});
  if (result.error || result.status !== 0) {
    throw new Error(`Command failed: ${path.basename(exe)} (exit ${result.status}): ${(result.stderr || result.error?.message || '').slice(-1800)}`);
  }
  return result.stdout || '';
}
function packageInfo(file) {
  const result = run(path.join(sdk,'aapt'), ['dump','badging',file]);
  const match = result.match(/^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'/m);
  if(!match) throw new Error('Invalid Android package metadata');
  return {name:match[1],code:Number(match[2]),version:match[3]};
}
function fingerprint(file) {
  const report = run(path.join(sdk,'apksigner'),['verify','--print-certs',file]);
  const match=report.match(/Signer #1 certificate SHA-256 digest: ([0-9a-f]+)/i);
  if(!match) throw new Error('Unsigned or unverifiable APK');
  return match[1].toLowerCase();
}
function validateIdentity(file, version, code) {
  const actual=packageInfo(file);
  if(actual.name!=='com.ismd5.agent' || actual.version!==version || actual.code!==code)
    throw new Error(`APK identity mismatch: ${JSON.stringify(actual)}`);
  return actual;
}
function sha(file) {
  const hash=crypto.createHash('sha256');
  const fd=fs.openSync(file,'r');
  try {
    const buffer=Buffer.alloc(1024*1024);
    let n=0;
    while((n=fs.readSync(fd,buffer,0,buffer.length,null))>0) hash.update(buffer.subarray(0,n));
  } finally {fs.closeSync(fd);}
  return hash.digest('hex');
}
function ensureTrustedSource() {
  if(!fs.existsSync(path.join(app,'gradlew'))) throw new Error('Missing Gradle project');
  // An isolated release checkout may have script-only changes; app contents must equal origin/main.
  const differences=run('git',['-C',workspace,'diff','--name-only','origin/main','--','android/agent']).trim();
  const uncommitted=run('git',['-C',workspace,'status','--porcelain','--','android/agent']).trim();
  if(differences || uncommitted) throw new Error('Android Agent source differs from origin/main');
  const old=packageInfo(previous);
  if(old.name!=='com.ismd5.agent' || fingerprint(previous)!==trustedCertificate)
    throw new Error('Previously installed APK signer differs from pinned identity');
  return old;
}
function versionFromGradle() {
  const config=fs.readFileSync(path.join(app,'app/build.gradle.kts'),'utf8');
  const name=config.match(/versionName\s*=\s*"([0-9]+\.[0-9]+\.[0-9]+)"/)?.[1];
  const code=Number(config.match(/versionCode\s*=\s*([0-9]+)/)?.[1]);
  if(!name || !Number.isInteger(code)) throw new Error('Invalid release version');
  return {name,code};
}
function main() {
  const mode=process.argv[2] || 'check';
  if(!['check','publish'].includes(mode) || process.argv.length>3)
    throw new Error('Usage: android-agent-release.cjs check|publish');
  const old=ensureTrustedSource();
  const version=versionFromGradle();
  if(version.code<=old.code) throw new Error('Version must increase from installed release');
  for (const file of ['agent-debug.key','agent-debug.crt']) {
    if(!fs.existsSync(path.join(signing,file))) throw new Error('Missing local signer');
  }
  const output=path.join(artifacts,`ismd5-android-agent-${version.name}-debug.apk`);
  const published=fs.existsSync(output);
  if(published) {
    validateIdentity(output,version.name,version.code);
    if(fingerprint(output)!==trustedCertificate) throw new Error('Published signer differs from pinned identity');
  }
  if(mode==='check' || published) {
    console.log(JSON.stringify({ready:true,version:version.name,code:version.code,
      previous:old.version,signerSha256:trustedCertificate,
      operation:mode,alreadyPublished:published}));
    return;
  }

  // Validate build first, then sign. No key content, temp key or tokens are logged.
  run(path.join(app,'gradlew'),['--no-daemon',':app:testDebugUnitTest',
    ':app:lintDebug',':app:assembleDebug'],{cwd:app,env:{
      ...process.env,ANDROID_HOME:'/opt/android-sdk',ANDROID_SDK_ROOT:'/opt/android-sdk'
    },timeout:30*60*1000});
  const unsigned=path.join(app,'app/build/outputs/apk/debug/app-debug.apk');
  validateIdentity(unsigned,version.name,version.code);

  fs.mkdirSync(artifacts,{recursive:true});
  const temp=fs.mkdtempSync(path.join(signing,'temporary-release-'));
  fs.chmodSync(temp,0o700);
  const pending=path.join(temp,'release.apk');
  try {
    const privateKey=path.join(temp,'key.pk8');
    run('openssl',['pkcs8','-topk8','-nocrypt','-in',
      path.join(signing,'agent-debug.key'),'-outform','DER','-out',privateKey]);
    fs.chmodSync(privateKey,0o600);
    run(path.join(sdk,'apksigner'),['sign','--key',privateKey,'--cert',
      path.join(signing,'agent-debug.crt'),'--out',pending,unsigned]);
    validateIdentity(pending,version.name,version.code);
    const signedFingerprint=fingerprint(pending);
    if(signedFingerprint!==trustedCertificate) throw new Error('Signing certificate mismatch');
    if(fs.existsSync(output)) {
      if(sha(output)!==sha(pending)) throw new Error('Existing release differs: refusing overwrite');
    } else {
      fs.renameSync(pending,output);
      fs.chmodSync(output,0o644);
    }
    run('/usr/local/bin/ismd5-publish-apk',[]);
    const evidence={package:'com.ismd5.agent',version:version.name,
      versionCode:version.code,signerSha256:signedFingerprint,
      sha256:sha(output),file:path.basename(output),published:true};
    fs.writeFileSync(path.join(artifacts,`android-agent-${version.name}-release.json`),
      JSON.stringify(evidence,null,2)+'\n',{mode:0o644});
    console.log(JSON.stringify(evidence));
  } finally {
    fs.rmSync(temp,{recursive:true,force:true});
  }
}
try {main();} catch(error) {console.error('RELEASE FAILED:',error.message);process.exitCode=1;}
