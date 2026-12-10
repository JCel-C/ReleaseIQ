# Security policy

## Reporting a vulnerability

Please report security problems privately, never in a public issue:

- **GitHub:** use **Security → Report a vulnerability** on this repository (private advisory), or
- **Email:** the `Contact` address in `/.well-known/security.txt` of the Release Steward service you use (for the hosted service: https://releaseiq.nodesandnotions.com/.well-known/security.txt).

Include what you found, how to reproduce it and what an attacker could do with it. We acknowledge reports within **2 business days**, keep you updated, and won't take action against good-faith research that avoids privacy violations, data destruction and service disruption.

## Supported versions

Release Steward is a hosted service deployed from `main`. Fixes go to `main` and are deployed; there are no maintained older versions.

## How Release Steward is secured

See [`docs/security/`](docs/security/README.md): the security overview, incident response plan, and access control policy.
