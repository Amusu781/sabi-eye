# Sabi Eye

**Point your phone. Tap anywhere. Hear what is in front of you.**

Sabi Eye is a mobile web app for blind and low-vision people in Nigeria. It uses the phone camera and Google Gemini to count Naira notes, read text and medicine labels, and describe the surroundings, and it speaks every answer aloud.

## The problem

Screen readers like TalkBack and VoiceOver make phones usable without sight, but they can't help with the physical world: a handful of banknotes, a medicine pack, a printed letter, an unfamiliar room. Existing visual-assistant apps are mostly English-first, global and not built around everyday Nigerian needs like counting Naira or reading a local pharmacy label. Mistakes are costly. A blind trader who is short-changed, or someone who takes expired medicine, pays for it directly.

## What it does

| Mode | What you get |
| --- | --- |
| **Count Money** | Identifies each Naira note (₦5 to ₦1000, old and redesigned 2022 notes) and says the total. If a note is hidden, folded or blurry it **refuses to guess**, says what went wrong and asks for another photo. |
| **Read Text** | Reads letters, receipts, signs and screens in reading order. |
| **Read Medicine** | Name, strength, directions, warnings and expiry date, and it says clearly if the medicine has expired. |
| **Around Me** | Describes the space using positions relative to you (ahead, left, right) and mentions obstacles and hazards first. |

- **Detail levels:** Quick (one sentence), Normal, Full (every word, every note).
- **Follow-up questions:** ask by voice ("what colour is it?", "read only the total"). It answers about the same photo. If speech recognition isn't available, you can type instead.
- **Built for screen readers:** the whole camera view is one large button, with ARIA labels and live regions so TalkBack and VoiceOver announce answers. There's also an option to turn off the built-in voice so it doesn't talk over the screen reader.
- **Tailored to the user:** talking speed, default detail level, start-up mode, a big high-contrast low-vision theme and vibration feedback. Settings are saved on the device.
- **Language:** English, Nigerian Pidgin and Yorùbá. The photo is always read in English first (most accurate, numbers as digits). For Pidgin and Yoruba, only that short answer is then translated (`/api/translate`: Spitch translation first for Yoruba, Gemini lite text-only first for Pidgin). The server rejects any translation that changes or drops a number (doses, money, dates) or Yoruba without tone marks, and tries the next engine. The English answer stays on screen under the translation as a safety backup. If translation fails, the app says so and speaks the English answer. Translated answers are read by natural Nigerian voices from [Spitch](https://spitch.app) (woman's or man's voice, set in Settings); if Spitch voice fails, the phone voice reads it.
- **Privacy:** photos are sent once to the AI for that answer and not stored by Sabi Eye. No face recognition: people are described generally and never identified.

## How AI is used

1. The phone captures a frame from the rear camera (or a saved photo), resized to at most 1280 px, as JPEG.
2. The browser sends it to Sabi Eye's own small backend (`/api/describe`) with the chosen mode, detail level and language. **The Gemini and Spitch API keys live only on the server.** For Pidgin and Yoruba, the English answer goes to `/api/translate`, then the translation goes to `/api/speak`, which returns Spitch MP3 audio. Each step is a separate short request, so each fits Netlify's ~10 second function limit.
3. The backend builds a prompt from [`lib/prompts.js`](lib/prompts.js): one shared safety system prompt (spoken style, never guess, no face identification, no medical advice beyond the label) plus a task prompt per mode and a length rule per detail level.
4. It calls **Gemini** (`gemini-3.8-flash` by default, configurable) through `generateContent` with the image inline. Gemini returns **structured JSON** `{status: "ok" | "unsure", spoken: "..."}`.
5. `unsure` answers are shown in amber with a triple vibration, so the user knows to retake the photo instead of trusting a guess.

## Run it

Requires Node 18 or newer. There are no npm dependencies.

```bash
git clone https://github.com/Amusu781/sabi-eye.git
cd sabi-eye
npm run dev        # demo mode with sample answers, no key needed -> http://localhost:3000
```

With real AI:

```bash
cp .env.example .env      # then put your key in GEMINI_API_KEY
npm start
```

Get a free key in Google AI Studio under "Get API key". The phone camera needs **HTTPS** (or localhost). To test on a phone, deploy it (below) or use a tunnel.

### Tests

```bash
npm test                                   # backend + prompt tests (node:test)
CHROME=/path/to/chrome node scripts/render-check.js   # optional: headless UI check with fake camera, saves docs/screenshots
```

### Deploy (Netlify, free tier)

The repo is ready for Netlify: `netlify.toml` publishes `public/` and routes `/api/*` to the functions in `netlify/functions/`.

1. Import the GitHub repo in Netlify (no build command needed).
2. Add the environment variable `GEMINI_API_KEY` (Site configuration > Environment variables). For Nigerian Pidgin/Yoruba voices and Yoruba translation also add `SPITCH_API_KEY`. Then redeploy. (Without `SPITCH_API_KEY`, Pidgin and Yoruba are translated by Gemini and read by the phone voice.)
3. Optional: `GEMINI_TIMEOUT_MS` (default 4500 on Netlify, so the main model plus the lite fallback fit inside Netlify's 10-second function limit).

### Deploy (Vercel, free tier)

The repo is ready for Vercel: `public/` is served as static files and `api/describe.js`, `api/translate.js`, `api/speak.js` and `api/health.js` run as serverless functions.

1. Import the GitHub repo in Vercel.
2. Add the environment variable `GEMINI_API_KEY` (and `SPITCH_API_KEY` for Pidgin/Yoruba voices).
3. Deploy.

Alternatively, on Render or Railway, run `npm start` as a Node web service with the same env var.

## Project structure

```
server.js            Node server (static files + API, rate limit 30 req / 5 min per IP)
api/                 Vercel serverless functions
netlify/functions/   Netlify functions (same handler)
netlify.toml         Netlify config (publish dir + /api redirect)
lib/prompts.js       All prompts: system, per-mode tasks, per-detail length rules
lib/gemini.js        Gemini REST call (structured JSON output)
lib/spitch.js        Spitch text-to-speech call (Yoruba/Pidgin voices, MP3)
lib/translate.js     English answer -> Yoruba/Pidgin (Spitch translate, Gemini lite), number and tone-mark checks
lib/handler.js       Validation, mock vs live, error handling
lib/mock.js          Sample answers for demo mode
public/              The app (HTML, CSS, JS; no build step)
test/                Unit + HTTP tests
scripts/render-check.js  Headless browser check
```

## Roadmap

- Pidgin and Yoruba voice questions (speech-to-text)
- Live mode: continuous description while the camera moves
- Personal object labels ("that's your blue bag")

## License

MIT, see [LICENSE](LICENSE).
