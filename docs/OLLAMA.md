# Use Ollama for summaries

Ollama refuses requests from browser extensions by default. Until you allow them, Newswire shows "Ollama returned HTTP 403."

## 1. Allow browser extensions in Ollama

Set the environment variable `OLLAMA_ORIGINS` to `chrome-extension://*`, then fully restart Ollama.

### Windows

Run this in PowerShell:

```powershell
setx OLLAMA_ORIGINS "chrome-extension://*"
```

Quit Ollama from its taskbar (system tray) icon, then open it again from the Start menu. Closing the window is not enough.

### Mac (Ollama app)

Run this in Terminal:

```bash
launchctl setenv OLLAMA_ORIGINS "chrome-extension://*"
```

Quit and reopen Ollama. This setting is lost when the Mac restarts, so you must run it again.

### Linux (systemd service)

Open the service override file:

```bash
sudo systemctl edit ollama.service
```

Add these lines and save:

```ini
[Service]
Environment="OLLAMA_ORIGINS=chrome-extension://*"
```

Reload systemd:

```bash
sudo systemctl daemon-reload
```

Restart Ollama:

```bash
sudo systemctl restart ollama
```

### Started by hand in a terminal (Mac or Linux)

Start Ollama with the variable set:

```bash
OLLAMA_ORIGINS="chrome-extension://*" ollama serve
```

The Mac and Linux commands follow [Ollama's documentation](https://docs.ollama.com/faq) and have not been tested by us.

If `OLLAMA_ORIGINS` is already set, add `chrome-extension://*` after a comma rather than replacing it.

The `*` lets every installed Chrome extension use Ollama. To allow only Newswire, replace `*` with Newswire's ID from `chrome://extensions` (shown when Developer mode is on). An unpacked copy built from source has a different ID from a store copy.

## 2. Configure Newswire

1. Open **Settings**, then **AI & Summaries**.
2. Set **Summary provider** to **Ollama**.
3. Type the model name in **Model (Ollama)** exactly as `ollama list` shows it, including the part after the colon, for example `gemma4:e2b`. If left blank, Newswire uses `llama3.2`.
4. Leave **Base URL** at `http://localhost:11434` unless Ollama runs elsewhere.
5. Under **Provider host access**, click **Grant access** next to Ollama and accept Chrome's prompt.

## 3. Try it

Open a story and click **Summarize**, or **Summarize thread** on a comment page. The first summary is slower because Ollama has to load the model into memory.

Tested with `gemma4:e2b` on Ollama 0.40.18 on Windows for both article and thread summaries.

## Privacy

The article or comments being summarized are sent only to the Ollama address in settings, by default your own computer.

## Troubleshooting

| Message in Newswire                                                                   | What to do                                                                                                                                         |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Ollama returned HTTP 403."                                                           | Ollama is still blocking extensions. Repeat step 1 and make sure Ollama was fully quit and restarted.                                              |
| "Ollama returned HTTP 404."                                                           | The model name does not match an installed model. Check `ollama list`, or download it with `ollama pull <name>`.                                   |
| "Could not reach local Ollama server." or a message starting "Ollama request failed:" | Ollama is not running, the Base URL is wrong, or the model took longer than two minutes. Start Ollama, check the Base URL, or try a smaller model. |
| "Host permission is required for ollama."                                             | Click Grant access in step 2.                                                                                                                      |
