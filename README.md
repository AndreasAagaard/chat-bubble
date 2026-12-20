# ChatBubble

A floating liquid-glass bubble for Windows that keeps ChatGPT one click away.

- **Your Dot on your desktop.** Open your [ChatGPT Dot](https://chatgpt.com/dots) once and the bubble shows its animated character. It idles, waves when you hover, hops when you click, reads while the chat is open and talks during a call.
- **Looks built in.** ChatGPT opens in a rounded glass panel that grows out of the bubble. There is no title bar and no browser chrome.
- **Call it.** Double-click the bubble, or press `Ctrl+Alt+V`, to start a voice call with your Dot. The call keeps going when you hide the panel.
- **Never miss your Dot.** When your Dot writes while the chat is closed (for example a scheduled mail summary), you get a Windows notification and a red badge on the bubble. Click the notification to read it.
- **Make it yours.** Choose clear glass, frosted, any colour or rainbow, a rounded square or a circle, and the size.

## Shortcuts

| Keys | Does |
|---|---|
| Click bubble / `Ctrl+Alt+G` | Show or hide the chat (also brings back a hidden bubble) |
| Double-click / `Ctrl+Alt+V` | Start or end a call |
| `Ctrl+Alt+A` | Ask about the text selected in any app |
| `Ctrl+Alt+N` | New chat |
| `Ctrl+Alt+H` | Hide or show the bubble |
| Drag | Move the bubble (its position is remembered) |
| Right-click | Menu, including **Settings…** |

## Install

Needs Windows 10 or 11. To build the installer you also need [Node.js](https://nodejs.org) 20 or newer.

```powershell
git clone https://github.com/AndreasAagaard/chat-bubble.git
cd chat-bubble
npm install
npm run dist
```

Run `dist\ChatBubble Setup 1.0.0.exe`. It installs ChatBubble for your user only (no admin needed) and adds it to the Start menu. You can remove it from Windows Settings > Apps. To work on the code without installing, run `npm start` instead.

The first time, sign in to ChatGPT in the panel and open your Dot once. The bubble remembers it.
ChatBubble starts with Windows from then on. You can turn that off in Settings.

Open Settings from the bubble's right-click menu, the tray icon, or by running `npm start -- --settings` while ChatBubble is running.

## Privacy

- ChatGPT runs in its own browser profile in `%APPDATA%\ChatBubble`. Your sign-in, your Dot's address and its picture are stored there and never leave your computer.
- Nothing is sent anywhere except to ChatGPT itself, as in a normal browser.
- The microphone is allowed for ChatGPT so calls work. No other site gets it.
- `Ctrl+Alt+A` copies your current selection (it presses `Ctrl+C` for you) and pastes it into a new chat. It doesn't send anything until you do.

## Notes

- The call, new-chat and ask shortcuts press buttons on ChatGPT's page. If OpenAI changes the page, they may need an update.
- `CB_DEBUG=1` opens a local DevTools port (127.0.0.1:9339) for development. Leave it off for normal use.

Not affiliated with OpenAI. ChatGPT and Dots are OpenAI's; the Dot artwork is loaded from your own account and isn't part of this repository.

## License

MIT
