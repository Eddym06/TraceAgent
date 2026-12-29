# Use the Web UI

English | [中文](index.zh.md)

Start the Web UI through the [root README](../../../README.md#run); the command prints its URL. This guide begins after that server is running. The `ta` process uses its invoking directory as the default filesystem location, but a fresh Web UI has no selected workspace until you add one.

The server needs Node.js `^22.19.0 || >=24.0.0`. Windows installs Node.js 22.17 by default; the command rejects it with the detected version, the required range, and where to install Node.js 24, so a pre-22.19 runtime never looks like a working server.

## Configure a model

Open **Settings → Models**, enter a [DeepSeek API key](https://platform.deepseek.com/), and save it. The model route becomes usable immediately without restarting the server.

The [model configuration guide](./providers.md) covers other providers and custom OpenAI-compatible endpoints.

## Choose a workspace

To work on a project, open the workspace menu next to the message box, add the project directory, and select it.

You can also start writing at once. When you have no workspace yet, TraceAgent opens **Quick start**, a general workspace in `TraceAgent/quick-start` below your home directory. Its sessions share that one folder. The menu keeps offering it when you have other workspaces.

When a quick idea grows, select **Turn into a project** above the message box. TraceAgent shows which files belong to the conversation, creates a folder next to `quick-start` with its own workspace, and continues the conversation there. Files made by other sessions stay where they are. The agent can also suggest it and choose the name, or you can ask for it in the chat; it asks you first unless it has full access outside Manual mode.

## Run a task

Start a session and send:

> Summarize this repository and identify its main packages.

The agent can read and edit workspace files, run commands, delegate work, and maintain a plan. The Web UI asks before operations that require approval under the active permission policy.

## Continue

- [Configure models](./providers.md)
- [Use the Python SDK](./python-sdk.md)
- [Use other CLI modes](../../../apps/cli/README.md)
- [Develop a plugin](../develop/basic/index.md)
