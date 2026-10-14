# Security Policy

## Reporting a Vulnerability

If you discover a security issue, please **do not** open a public issue.

Instead, email the maintainer or use GitHub's [private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability).

## Scope

- **Web app** (Azure Static Web Apps, Azure Functions backend)
- **Authentication** (JWT tokens, password hashing)
- **Content moderation** (Azure AI Content Safety)
- **ESP32 firmware** (WiFi credentials, API endpoints)

Device firmware handles WiFi credentials locally — never transmit or log them.

## Secret Handling

- Keep production secrets out of GitHub, firmware source, docs, and issue
  content.
- Store production cloud secrets in the dedicated Key Vault
  `kv-love-letter-mailbox`.
- Use `scripts\list-keyvault-secrets.ps1` for metadata-only checks.
- Use `scripts\sync-app-settings-from-keyvault.ps1` to sync Static Web App
  settings from Key Vault without printing values.
- Use `scripts\invoke-with-keyvault-env.ps1` for local seed/provisioning tasks
  that require secret-backed environment variables.
- Device plaintext keys are one-time values. The backend stores only SHA-256
  hashes in Table Storage; rotate/re-provision the device if a plaintext key is
  lost or exposed.
