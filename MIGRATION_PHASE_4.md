# Migration Phase 4

Implemented on top of Phase 3.

## Added
- SMTP email service using dynamic config/environment fallback.
- One-time hashed auth tokens with TTL for email verification and password reset.
- Email verification send/confirm APIs and verification page.
- Forgot/reset password APIs and pages.
- Password reset revokes all active authentication sessions.
- RFC 6238 TOTP implementation using Node.js crypto.
- 2FA setup, confirmation, disable, login challenge, QR code and otpauth URI.
- Settings Security UI for enabling/disabling 2FA.
- AuthSession remains separate from analytics Session.

## Improvements over legacy app
- No plaintext reset/verification tokens in MongoDB.
- Generic forgot-password response prevents account enumeration.
- 2FA must be confirmed before activation.
- Login does not issue an auth session until the 2FA challenge succeeds.
- Legacy AJAX-injected scripts are re-executed after page/section loading.
- Settings is now authenticated and loads profile/security sections dynamically.
- App.postData/App.getData compatibility helpers restored for legacy view migration.

## Dependencies
- nodemailer
- qrcode

Banking remains excluded.
