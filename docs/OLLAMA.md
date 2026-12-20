# Use Ollama for summaries

Ollama refuses requests from browser extensions by default. Until you allow them, Newswire shows "Ollama is blocking Newswire. Open AI settings and click Setup help." (Version 0.1.0 shows "Ollama returned HTTP 403.")

The same steps, with a ready-made command for your extension ID, are in Newswire under **Settings > AI & Summaries > Setup help** (shown when **Ollama** is selected).

## 1. Allow Newswire in Ollama

Set the environment variable `OLLAMA_ORIGINS` to `chrome-extension://<your-extension-id>`, then fully restart Ollama.

### Windows

Run this in PowerShell:

```powershell
setx OLLAMA_ORIGINS "chrome-extension://<your-extension-id>"
```

Quit Ollama from its taskbar (system tray) icon, then open it again from the Start menu. Closing the window is not enough.

### Mac (Ollama app)

Run this in Terminal:

```bash
launchctl setenv OLLAMA_ORIGINS "chrome-extension://<your-extension-id>"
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
Environment="OLLAMA_ORIGINS=chrome-extension://<your-extension-id>"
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
OLLAMA_ORIGINS="chrome-extension://<your-extension-id>" ollama serve
```

The Mac and Linux commands follow [Ollama's documentation](https://docs.ollama.com/faq) and have not been tested by us.

If `OLLAMA_ORIGINS` is already set, add `chrome-extension://<your-extension-id>` after a comma rather than replacing it.

You can copy the exact command from **Setup help** in Newswire, or find the extension ID on `chrome://extensions` (shown when Developer mode is on). An unpacked copy built from source has a different ID from a store copy. To allow every installed Chrome extension instead, replace `<your-extension-id>` with `*`.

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

| Message in Newswire                                                             | What to do                                                                                                                                      |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `Ollama is blocking Newswire. Open AI settings and click Setup help.`           | Ollama is still blocking extensions. Repeat step 1 and make sure Ollama was fully quit and restarted. (0.1.0 shows "Ollama returned HTTP 403.") |
| `Ollama does not have the model "<name>". Check the model name in AI settings.` | The model name does not match an installed model. Check `ollama list`, or download it with `ollama pull <name>`.                                |
| `Newswire could not reach Ollama at <address>. Check that Ollama is running.`   | Ollama is not running or the Base URL is wrong. Start Ollama and check the Base URL in AI settings.                                             |
| `Ollama took too long to respond. Try a smaller model.`                         | The model took longer than two minutes. Try a smaller model or wait for Ollama to finish loading it.                                            |
| `Ollama returned HTTP <status>.`                                                | Ollama returned an unexpected HTTP error status. Check Ollama's logs for details.                                                               |
| `Host permission is required for ollama.`                                       | Click Grant access in step 2.                                                                                                                   |
