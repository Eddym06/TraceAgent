# Agent Note: Heavy libraries load on first use

Status: implemented

## Problem

Activating `tool-browser`, `attachment-local`, and `session-telemetry-otel` imported `playwright-core`, `sharp`, and the OpenTelemetry SDK in every launch: about 400 of the 1,300 files the Desktop Host opened and about 0.4 seconds of a warm launch, for features most launches do not use.

## Decision

Each owning plugin imports its library inside the operation that needs it: starting a browser, opening an image, and handing over the first authorized telemetry record. Telemetry configuration is still validated at activation. Records wait on one pipeline promise, so their order is unchanged and shutdown drains them within the same deadline. The telemetry pipeline is a named build entry because the package publishes a fixed file list.

## Consequences

The first browser start, image, or telemetry record pays the import. A missing or damaged library is reported by that operation instead of at launch; Desktop packaging still loads the native payloads in its smoke test.

## Alternatives considered

Mounting these plugins after the first screen was rejected: their tools and services would be missing from a session started immediately. Importing the libraries in the background after launch was rejected because it would compete with the first page load.
