# Security and responsible disclosure

Sentinel Protocol (legacy repository name: Watchtower) is developed in public. Public source review supports accountability; it is not permission to access customer records, credentials, or protected infrastructure.

## Reporting security issues

Do not post credentials, customer information, exploit details, or unpatched vulnerabilities in public issues, discussions, or pull requests.

If GitHub's **Report a vulnerability** option is available, use it to submit a private security report. Otherwise contact the project's publicly listed business address to arrange a secure disclosure channel before sending technical details. Do not send secrets or personal data by email.

Include the affected component, a description of the issue, the potential impact, and a minimal reproduction using synthetic data. Avoid accessing third-party systems or customer records.

## Handling and release

Security reports are reviewed privately, with fixes tested in isolated environments before production changes. After remediation, a public advisory or release note may describe the impact and mitigation without exposing protected information.

Reporters must not assume that public code, a preview, or a visible endpoint authorizes testing against live services. Obtain explicit permission before testing infrastructure outside your own isolated environment.

## Protected information

Never commit secrets, credentials, private keys, production exports, resident records, private research, or internal security findings. Use documented environment-variable placeholders and synthetic test fixtures.
