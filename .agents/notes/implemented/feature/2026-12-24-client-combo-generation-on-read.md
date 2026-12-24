# Agent Note: Client combo generation on read

Status: implemented

## Problem

`ClientModuleRegistry` regenerated every combo script and source map each time a client plugin activated. During a Desktop launch that repeated the work for the whole table on every arrival and held the Host thread for about 4.5 of 6.5 warm seconds.

## Decision

A flush orders and partitions the table, which keeps cycle and URL-length errors at activation, and marks the graph as changed. The first `graph()` call or bundle request after a change addresses the combos. A combo revision hashes its inputs (ids, bundles, authored maps), so scripts and source maps are generated when first requested and kept for that generation.

## Consequences

The Host thread is free during activation, and a source map costs nothing until a debugger requests it. The first index request after a table change pays for generating the scripts once. The prior generation kept for in-flight requests is the last one that was read, not the last flush.

## Alternatives considered

Delaying the flush with a timer was rejected: it would still regenerate during long activations and would let `graph()` return a table without the latest arrivals. Generating combos at packaging time was rejected because profile plugins change the table.
