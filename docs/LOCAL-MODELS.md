# Use llama.cpp or a custom server for summaries

Requires Newswire 0.1.1 or a source build.

Besides Ollama (see [docs/OLLAMA.md](OLLAMA.md)), Newswire can send summary requests to `llama.cpp` or any server that supports OpenAI-style `POST /chat/completions`.

The same steps are in Newswire under **Settings > AI & Summaries > Setup help** when **llama.cpp** or **Custom server** is selected.

## llama.cpp

1. Start `llama-server` with your model:

```bash
llama-server -m your-model.gguf --port 9931 -c 8192
```

Older versions of llama.cpp used port `8080` instead of `9931`.

2. In Newswire, open **Settings > AI & Summaries** and set **Summary provider** to **llama.cpp**.
3. Leave **Server address** at `http://localhost:9931/v1` unless your server runs elsewhere.
4. Leave **Model (llama.cpp)** blank to use the first model returned by `GET /models`, or click **Find models** to pick one.
5. Add an API key only if your server requires one.
6. Under **Provider host access**, click **Grant access** next to llama.cpp and accept Chrome's prompt.

Newswire sends `chat_template_kwargs: { enable_thinking: false }` to llama.cpp to skip reasoning tokens when supported.

## Custom server

Any server that accepts OpenAI-style `POST /chat/completions` works. If it also provides `GET /models`, **Find models** lists available models and a blank model uses the first one.

Example addresses (from each project's documentation, untested by us):

- LM Studio: `http://localhost:1234/v1`
- Jan: `http://127.0.0.1:1337/v1`
- KoboldCpp: `http://localhost:5001/v1`
- LocalAI: `http://localhost:8080/v1`

Addresses work with or without `/v1` or `/chat/completions`. An API key is optional and sent as a `Bearer` token only if entered.

If a custom address uses `http://` and is not on this computer or a private network, Newswire warns that text and any API key travel unencrypted.

## Thread detail

Under **Settings > AI & Summaries > Behavior**, **Thread detail** controls how large comment threads are summarized:

- **Auto** (default): quick for local providers (`ollama`, `llamacpp`, `custom`, `chrome-builtin`), full for cloud providers.
- **Quick**: one breadth-first call across top-level discussions (about 5,000 estimated tokens, comments clipped to 500 chars).
- **Full**: splits and merges comments up to **Max comments in prompt**, retrying a failed section once and skipping it if it still fails.

After a quick summary of a large thread, click **Summarize more** in the summary panel to run full mode once.

## Privacy

The article or comments being summarized are sent to the address entered in settings, by default your own computer for llama.cpp, plus your API key if you add one.
