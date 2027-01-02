package com.ismd5.app

import android.content.Context
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import android.content.pm.PackageManager
import android.os.Build
import java.security.MessageDigest
import com.ismd5.core.ProtocolFailure

internal object NativePasskeys {
    // Only offer the server's native origin on a build signed with its registered certificate.
    fun supported(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < 28) return false
        val signer = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
            .signingInfo?.apkContentsSigners?.singleOrNull() ?: return false
        val fingerprint = MessageDigest.getInstance("SHA-256").digest(signer.toByteArray())
            .joinToString("") { "%02x".format(it) }
        return fingerprint == BuildConfig.PASSKEY_CERT_SHA256
    }

    suspend fun create(context: Context, options: String): String {
        if (Build.VERSION.SDK_INT < 28) throw ProtocolFailure()
        val result = CredentialManager.create(context).createCredential(
            context, androidx.credentials.CreatePublicKeyCredentialRequest(options)
        )
        return (result as? androidx.credentials.CreatePublicKeyCredentialResponse)?.registrationResponseJson
            ?: throw ProtocolFailure()
    }

    suspend fun authenticate(context: Context, options: String): String {
        val result = CredentialManager.create(context).getCredential(
            context = context,
            request = GetCredentialRequest(listOf(GetPublicKeyCredentialOption(options)))
        )
        val credential = result.credential as? PublicKeyCredential ?: throw ProtocolFailure()
        return credential.authenticationResponseJson
    }
}
