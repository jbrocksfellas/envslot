---
title: Alternatives
description: Other ways to manage .env files and secrets, and when they're a better fit than envslot.
---

envslot aims to be the simplest thing that keeps config files in sync across machines and people, with production kept apart. That's a narrow goal, and plenty of projects need more, or less. This page lists other approaches and when they might suit you better.

## Infisical

[Infisical](https://infisical.com) is an open-source secrets platform with a polished UI, SDKs, secret rotation, dynamic secrets, integrations with most CI and cloud providers, and a Kubernetes operator. If you need those features, or have a team big enough to want SSO and approval workflows, Infisical is the better choice.

The cost is weight. Self-hosting it means running Postgres and Redis alongside the app. It's also built around key-value secrets, so storing a whole `.mcp.json` or a certificate means working around the model rather than with it.

## Doppler

[Doppler](https://www.doppler.com) is a hosted secrets manager with an excellent CLI and a generous free tier. If you're happy for your secrets to live with a third party and don't want to run anything yourself, it's a good option. It can't be self-hosted.

## HashiCorp Vault and OpenBao

[Vault](https://www.vaultproject.io) and its open-source fork [OpenBao](https://openbao.org) are the heavyweight option, with dynamic database credentials, PKI, leases and fine-grained policies. They're the right tool when secrets management is a core part of your infrastructure. For syncing a handful of `.env` files, they're a lot of system to operate.

## SOPS, git-crypt and dotenvx

[SOPS](https://github.com/getsops/sops), [git-crypt](https://github.com/AGWA/git-crypt) and [dotenvx](https://dotenvx.com) take a different approach: they encrypt the files and commit them to git. There's no server at all, and the files already live at the right paths.

This works well when everyone who needs a secret can be given a decryption key, and changes are infrequent. It gets awkward when you want to give someone access to development but not production, revoke a person without re-encrypting everything, or keep personal values out of the shared repository. SOPS handles per-file recipients best of the three.

## A password manager and a script

Many people keep `.env` files as notes in 1Password or Bitwarden, and write a short script that uses the password manager's CLI to write them to disk. If you already pay for a password manager and only work alone, this is hard to beat.

It starts to creak with collaborators. Password managers don't model projects and environments, so access is managed by hand across vaults or collections, and machine access usually means a token that can read far more than one project. 1Password can't be self-hosted. Vaultwarden can, but it implements a password manager, not a config store.

## Chezmoi

[Chezmoi](https://www.chezmoi.io) manages dotfiles across machines with templates that can pull secrets from many password managers. It's excellent for your own home directory. It's less suited to per-project files shared with other people, which is the case envslot is built for.

## When envslot is the right fit

envslot makes sense if you want files rather than variables, a server you host yourself on something small, collaborators who shouldn't see production, and very little to maintain. If that's not you, one of the tools above probably is.
