# Registration policy — 1.71.0

Admin → Website → Website settings → General contains **Allow new member registrations**. The switch is on by default. Save the General form to apply it; only the existing authorized Website settings role can write it, and normal device verification, CSRF and audit controls apply. Reload to confirm the persisted value.

When closed, `/auth/register` explains that registration is closed and offers sign-in; the sign-in page hides its registration link. The server rejects public account creation even through a direct request, an already-open form or a Google/Facebook authorization flow begun earlier. Already-linked Google/Facebook identities, password/2FA, Passkey and Telegram sign-in for existing members keep working. Explicitly linking a social identity to an existing authenticated account is not new registration. Initial system setup and accounts created by an administrator keep their own existing authorization rules.

## Personal-data consent

The web registration checkbox starts unchecked. Its statement is: “I agree to the collection and processing of my personal data to create, manage and protect my account.” Vietnamese and English text are in the normal translation dictionary. Password registration and the Google/Facebook registration buttons require that affirmative choice. Requests must send the exact boolean `privacyConsent: true`; strings, numbers, missing values and objects are rejected. Consent does not replace CAPTCHA, password rules or email verification.

OAuth consent is stored in its browser-bound, expiring, single-use LoginFlow before leaving the site. Callback query parameters cannot grant consent. A new social member starting from the sign-in page without consent is returned to registration to read and accept the statement; existing linked members can sign in without registering again. The server rechecks closure before creating an account, including after password hashing.

Only successful new registrations store a receipt in `User.registrationConsent`: server-generated `acceptedAt`, statement `version` and `source` (`password`, `google` or `facebook`). The current statement version is `2026-11-04`. Client timestamps/source/version fields are ignored. The receipt is excluded from ordinary User queries and public user responses. Existing users have no synthetic consent receipt. Backup retains these fields with the User collection; there is no destructive migration.

## Verify and recover

1. Save registration off, reload Admin, and open registration in a separate browser. The form and signup link should be absent; a direct POST must fail without creating a user.
2. Keep a form open before closing registration, then submit it with consent: the server must reject it. Existing members must still sign in.
3. Reopen registration. Missing consent must not submit; a valid registration with consent must create an account and its server receipt. Check Google/Facebook first-registration and already-linked-login separately.
4. Check Vietnamese/English, light/dark and 320/390/1280 layouts. Run the related registration policy workflow and normal Fast CI on the exact head before the normal deployment pipeline.

Older source re-enables the old creation behavior on rollback. Preserve the current backup and previous image; do not change registration settings in production merely to test this feature. Browser/HTTP fixtures do not certify live Google/Facebook account-provider acceptance.

The owner selected Website/Admin first. Native APK UI is deferred: older API clients without a user-approved consent field cannot create new accounts and should use web registration. Existing Native sign-in remains available.
