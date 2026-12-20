# `/provider`

This folder contains the files which help to communicate with the provider (OpenRouter).

## Files:

1. `client.ts`: basic OpenRouter config
2. `types.ts`: type definitions
3. `normalize.ts`: normalization (OpenRouter types -> Custom types)
4. `complete.ts`: main communication with the model
5. `index.ts`: bundle

## Backup model

Set `--fallback-model <openrouter-model-id>` to allow one backup attempt after the primary model exhausts its retries on a temporary provider error. Use a model that supports the same tools. Jig uses the smaller advertised context window for pruning and compaction when the models are listed by OpenRouter.

The backup receives the failed request, including completed tool results. Jig doesn't retry or switch after Ctrl-C or after streaming any text or reasoning. Later requests start with the primary again. Headless logs report switches on stderr.

Malformed tool arguments already return a tool error to the model without executing the tool. The model can submit a corrected call within the normal iteration and token limits.
