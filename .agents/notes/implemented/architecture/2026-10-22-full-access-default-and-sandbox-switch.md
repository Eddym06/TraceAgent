# Agent Note: sessions start with full disk access, with a Sandbox switch

Status: implemented

## Problem

A fresh session pinned `workspace-write` plus `ask`. People hit the sandbox before they knew it existed: tools were denied outside the server's working directory, and the only lever was a three-way "Access mode" menu whose names (`Workspace Write`) said nothing about what they protect. The requested product shape is the opposite default: the agent can use the disk, and confining it is an explicit choice made with a visible switch.

## Decision

- **The base bundle defaults to `danger-full-access`.** `sandbox-policy.mode` and the `approval` policy now fall back to `danger-full-access` / `never` instead of `workspace-write` / `ask`; `DSH_PERMISSION_MODE` still overrides both. The permission service infers its default preset from those two knobs, so a fresh session pins the `danger-full-access` preset with no further wiring. A person who already chose a default in General settings keeps it: the stored `permission.defaultPreset` outranks the composition default.
- **The composer gains a Sandbox switch beside the access chip.** `role="switch"` and `aria-checked`: on for any confined preset, off under Full access. Turning it on sends `/permission workspace-write` directly. Turning it off goes through the same risk acknowledgement as picking Full access in the menu, because leaving the sandbox is the same decision. The switch exists only while the host offers a `workspace-write` preset, so a host with a custom preset table never shows a switch that cannot work. The three-way menu stays for `Read Only` and for hosts with their own presets; both controls write through the one `/permission` command and read the one `permissions` projection.
- **A confined session can still browse the disk, with approval.** That half is [outside-workspace reads ask first](2026-10-22-outside-workspace-reads-ask-first.md).

## Alternatives considered

**Replace the access menu with the switch.** Rejected: `Read Only` has no place on a two-state switch, and hosts configure their own presets.

**Make only the web profile default to full access.** Rejected: the CLI and ACP profiles share the base bundle, and a different default per surface would make the same session mean different things depending on where it was opened. `DSH_PERMISSION_MODE` remains the per-deployment lever.

**Gate the switch-off with a dialog of its own.** Rejected: the existing Full access confirmation already carries the right text and acknowledgement.

## Consequences

Every golden prompt that renders the policy context (`Current DSH file policy: …`) and every web/CLI snapshot recorded under the old default changes with it; those fixtures are regenerated on a POSIX host, not edited by hand.

The shipped-composition and settings e2e expectations now name `danger-full-access` as the composition default and `Full access` as the initial General-settings value.

Tests cover the switch in both directions, the risk gate on the way out, and its absence when the host offers no `workspace-write` preset.
