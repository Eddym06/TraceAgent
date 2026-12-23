# Agent Note: Enter saves a typed API key

Status: implemented

## Problem

The first-run step asks for an API key and focuses its field. A person who pasted the key and pressed Enter saw nothing happen, because the provider card is not a form and only its button saved.

## Decision

Enter in the key field of `ProviderEditor` runs the same save as the button, under the same conditions, and only when a key was typed. The first-run step and the Models page share the field.

## Alternatives considered

**Wrap the card in a `<form>`.** Rejected: the card also holds the model list with its own buttons and fields, where Enter must not save everything.

## Consequences

Enter on an empty or invalid key still does nothing, as the disabled button shows.
