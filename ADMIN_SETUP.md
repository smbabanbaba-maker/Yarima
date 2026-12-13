# EL YARIMA admin setup — preview first

This branch adds a separate 30-minute admin session with password and authenticator TOTP, replay protection, database-backed login attempt limiting, account/wallet controls, atomic audited wallet adjustments, service controls, and MELE price overrides.

Configure securely in Vercel:
- YARIMA_ADMIN_USER_ID: UUID of the intended existing active account.
- YARIMA_ADMIN_USERNAME: dedicated admin username.
- YARIMA_ADMIN_PASSWORD_HASH: scrypt salt:hash (32 hex characters:128 hex characters), generated locally with Node crypto scryptSync(password, salt, 64), a random 16-byte hex salt and a unique password of at least 12 characters.
- YARIMA_ADMIN_TOTP_HEX: random 20-byte secret in hex. Provision its equivalent base32 representation in your authenticator (SHA1, 6 digits, 30 seconds).
- Use isolated preview database and sandbox providers. Never commit credentials.

Required acceptance checks: build; customer denial on all admin routes; invalid credentials, repeated OTP, cross-origin POST, expired session; logout; throttle; wallet duplicate reference/concurrency/insufficient funds; audit entries; service controls on customer/developer routes; price overrides and cost increases; responsive UI; existing analytics. No production funds should be used in tests.

Pending: multi-admin roles, order refund workflow, live provider balances/failover, VTU.ng and airtime pricing, payment reconciliation, notifications, support, referral/commission and general settings. No production configuration was changed.