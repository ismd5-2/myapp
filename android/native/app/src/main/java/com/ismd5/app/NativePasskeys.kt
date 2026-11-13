package com.ismd5.app

import android.content.Context
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.NoCredentialException
import com.ismd5.core.ProtocolFailure

internal object NativePasskeys {
    suspend fun authenticate(context: Context, options: String): String {
        val result = CredentialManager.create(context).getCredential(
            context = context,
            request = GetCredentialRequest(listOf(GetPublicKeyCredentialOption(options)))
        )
        val credential = result.credential as? PublicKeyCredential ?: throw ProtocolFailure()
        return credential.authenticationResponseJson
    }
}
