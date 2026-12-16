# Security Policy

## Supported Versions

| Version | Supported |
|---------|-----------|
| 1.3.x   | Yes       |
| < 1.3   | No        |

## Reporting a Vulnerability

Please report security vulnerabilities privately via GitHub Security Advisories:

- <https://github.com/mcp-tool-shop-org/synthesis/security/advisories/new>

Do not open a public issue for an unpatched vulnerability. You may also contact `64996768+mcp-tool-shop@users.noreply.github.com` if you cannot use GitHub Security Advisories.

Include:
- Description of the vulnerability
- Steps to reproduce
- Version affected
- Potential impact

### Response Timeline

| Action | Target |
|--------|--------|
| Acknowledge report | 48 hours |
| Assess severity | 7 days |
| Coordinated disclosure / release fix | 90 days |

## Scope

Synthesis is a **deterministic evaluation framework** for AI safety patterns.

- **Data touched:** Conversation transcripts (user+assistant messages) passed as input, evaluation results as JSON output
- **Data NOT touched:** No telemetry, no analytics, no network calls, no credential storage, no persistent state
- **Permissions:** Read: input data via function calls. Write: stdout/stderr and requested report output path only
- **No telemetry** is collected or sent
