# Agent Note: Bring back the guided API key step

Status: implemented

## Problem

The product is meant for a general audience, and each person brings their own API key. Without a first-run step, a new user reached a ready-looking composer and met the missing key only as an error after sending a message.

## Decision

The owner asked on 2026-12-22 for a guided key step, which supersedes [the 2026-10-28 removal](2026-10-28-remove-api-key-onboarding.md). The `deepseek-official` step returns to `settings.onboarding`: it appears only when no provider can serve requests, can be postponed, explains what a key is in plain words, and links to the page that creates one. The welcome notice is rewritten to say that the agent can read and change files without asking each time, and its version is bumped so existing users see it once.

## Consequences

A first launch with no usable provider asks for a key before the composer can be used, unless the person postpones it. The onboarding e2e specs cover this step again.

## Alternatives considered

**Show the key form inside the composer on the first failed send.** Rejected: the person would have to write a request before learning they cannot send it.

## Known gaps

- The onboarding e2e expectations were not rerun.
