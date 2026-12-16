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

## Phase 2

Added in-app broadcast announcements, customer support ticket submission and admin replies, maintenance purchase/funding pause, funding limits, support contact, read-only provider connectivity checks and provider-confirmed order/payment reconciliation. No new external service credentials are exposed. Existing signed webhooks remain active.

Tests required: matching and mismatching payment references, test/live domain, amount/currency mismatch, repeated verification and webhook race; verify provider order identity and refund only on confirmed failure/refund; ensure maintenance does not stop settlement; check user ticket isolation, notice publishing, input validation and mobile view.

Still pending: multiple admin roles, live provider account balances and failover, VTU.ng/airtime pricing, manual purchase dispatch, referrals/commission, email/push delivery, banners and legal/branding settings. These need separate implementation and provider-specific evidence; do not advertise as complete.

## Dashboard reference parity
Added customer segments (subscriber, agent, vendor), live per-segment customer counts and wallet totals, referrals attribution, authenticated Home/Support daily unique visitors (WAT), awaiting-reply support ticket counts, a dedicated credit-user shortcut, a current Super Admin account view and direct dashboard navigation. Segment changes are audited; do not affect pricing yet. No old PHP data is imported. Referral wallet balance is explicitly unavailable until a commission ledger is implemented. Provider account balance and anonymous website visits are not implemented. Test dashboard queries, filters, role changes, visit deduplication, referral linking, and all credit/debit paths on preview database before production.

## VTU-first integration
VTU.ng wallet read using GET /v1/wallet, provider switches, VTU data retail rules per subscriber/agent/vendor. VTU plans appear before MELE in customer catalog; no automatic fallback or resubmission. API key remains server-only. Sandbox balance explicitly labeled; live customer purchases require live key and existing purchase environment flag. Actual discounted cost is not inferred from catalog price. Confirm wallet response schema and permissions (wallet:read, bills:read, bills:write, transactions:read), verify all segment quotes match checkout, disable provider tests, and webhook/refund tests using isolated database before release. Reference: https://developer.vtu.ng/docs and https://vtu.ng/api. Remaining: MELE wallet and tier pricing, airtime discount, live provider reconciliation, automated failover, multiple admin roles and referral commission payouts.

## Existing API keys
The API Wallet page reads VTU.ng first and MELE second using server-side environment variables. MELE GET /user response follows https://meledata.ng/developer/docs. Provider balances are not customer liabilities. Do not copy live keys to Preview or test with live wallet funds. Production-only key configuration was confirmed by metadata inspection; key values were not read. A successful Vercel build is not a live API test. Configure the four admin credentials and verify against isolated test data before release.

## Local credential provisioning
Run `node scripts/setup-admin.mjs` locally from the repository. Enter the intended existing active user UUID and dedicated admin username. The script generates a strong password, scrypt hash and authenticator secret into a private file outside the repository in the operating system temporary directory. Add only the four YARIMA_ADMIN variables to the desired Vercel environment; enroll the Base32 secret in your authenticator. Store the password securely and delete the local plaintext file when finished. Never share it in chat. No credentials or database records are changed automatically.

MELE subscriber/agent/vendor overrides now use server-side segment lookup on catalog and checkout, including developer API. Old global price rules remain fallback defaults. Test all three segments, disabled rules, stale prices, and wholesale cost increases before production.

## Verified VTU cost capture
Successful signed VTU callbacks or matching provider lookup responses now record NGN cost when amount equals net amount and fee is zero. Nonzero fees or incomplete fields remain uncosted until the exact wallet debit can be verified. The financial dashboard remains gross profit on costed sales only. Unit tests for currency conversion and rejected ambiguous costs run before `npm run build`. These do not prove live database or payment behavior.

## Owner setup without Neon console access
Set `YARIMA_ADMIN_EMAIL` to the intended existing active user's email (or retain the existing UUID configuration). If both are set, both must match exactly. Duplicate case-insensitive emails fail closed. The email does not grant privileges without the dedicated password and authenticator. When no admin username is configured, sign in with the configured owner email. Open `/admin-setup.html` on the protected HTTPS Preview deployment, generate credentials locally, store the password and enroll the authenticator; then add only `YARIMA_ADMIN_PASSWORD_HASH` and `YARIMA_ADMIN_TOTP_HEX` as sensitive Preview variables, redeploy, and test access. The browser-generated PBKDF2 password hash uses SHA-256, 600,000 iterations and a random salt; existing scrypt configurations still work. Preview rejects business mutation requests after authentication; it does not guarantee the database is isolated. Do not copy live provider keys to preview. No activation occurs until a unique active matching Neon account and both credentials exist. Production release still requires acceptance testing.

## One-time preview activation
The owner no longer needs to paste the password hash or TOTP secret into Vercel. Set an existing active owner email in YARIMA_ADMIN_EMAIL, a 32-byte hex key in YARIMA_ADMIN_CREDENTIAL_KEY (sensitive, server-only), an operator-generated SHA-256 hash of a 32-byte activation token in YARIMA_ADMIN_SETUP_CODE_HASH and an ISO timestamp in YARIMA_ADMIN_SETUP_EXPIRES_AT on the protected Preview branch. Deliver the token privately to the designated owner; do not put the token in a URL or repository. The activation route accepts only same-origin POST requests in Preview, validates expiry and the token, requires a unique active matching Neon account, verifies possession of the selected authenticator, and atomically inserts a singleton credential record, guard counter, audited activation and 30-minute session. The password is stored as a salted scrypt hash and authenticator seed encrypted using AES-256-GCM with the owner UUID as associated data. A later activation attempt cannot overwrite the record. Legacy environment-based credentials still work and disable enrollment. Preview remains read-only for business operations. Remove setup hash/expiration after activation; do not rotate the credential encryption key without re-encryption. Never promote untested preview code or copy live provider keys to preview. Verify actual login and dashboard before releasing production.

## Password-only enrollment (explicit owner choice)
`YARIMA_ADMIN_PASSWORD_ONLY=true` enables password-only enrollment on the protected Preview branch; it does not downgrade existing TOTP credentials. The one-time invitation's code may be placed in a URL fragment so it is not sent to the host or in referrers; the setup page clears the fragment and submits it only in a same-origin POST. The owner sets a minimum 16-character password, with random generation available. Password-only credential records use an explicit marker, require opt-in at every login, retain per-owner five-attempt throttling and 15-minute sessions. Preview remains read-only for business operations. Password-only authentication is weaker than MFA; keep live financial actions protected and test before a production release. No default or plaintext password is stored.
