# Emily · Skybots Voice Lab

A browser-based voice rehearsal tool. HTTPS and microphone permission are needed for spoken input. No login or payment required.

**Just talk** uses speech recognition and a free hosted language model for fictional practice text. Recognition is selected automatically: an available browser speech service is preferred after the explicit microphone consent, and local Moonshine Small is used on capable devices, with Tiny for constrained devices. A locally running Silero neural speech detector distinguishes speech from persistent background sounds. No speech is recorded before Start call. Provider rate and availability limits apply.

**Voice playback** defaults to a responsive, expressive local Piper Kristin female neural voice trained on public-domain audiobook recordings. Settings also includes Studio, an original blend of four Apache-licensed Kokoro female style vectors; it can be much slower on CPU-only devices. Both synthesize locally without payment or quotas, preserve punctuation and use natural phrasing, per-phrase speed, deliberate pauses, and safely scoped authored emphasis. The app preloads and verifies the selected voice before unlocking Start call. A verified premium/enhanced installed female English voice is available only if model preparation fails. No robotic or diagnostic speech fallback.

**Use the script** uses the original local Emily pathway. All calls and appointments are simulated. No actual telephone call is made.

GitHub Pages: publish this repository's main branch from the root. No build command is required. Do not upload secrets or real customer conversations.
