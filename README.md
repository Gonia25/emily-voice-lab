# Emily · Skybots Voice Lab

A browser-based voice rehearsal tool. HTTPS and microphone permission are needed for spoken input. No login or payment required.

**Just talk** uses speech recognition and a free hosted language model for fictional practice text. Recognition is selected automatically: an available browser speech service is preferred after the explicit microphone consent, and local Moonshine Small is used on capable devices, with Tiny for constrained devices. A locally running Silero neural speech detector distinguishes speech from persistent background sounds. No speech is recorded before Start call. Provider rate and availability limits apply.

**Voice playback** uses the free local Piper Lessac neural model. A verified premium/enhanced installed female English voice is available only if model preparation fails. The site preloads and verifies the model and generates the greeting before unlocking Start call. First-time loading can take time. There is no robotic or diagnostic speech fallback. If natural voice playback fails, the response can be replayed after recovery instead of switching to a robotic voice. The Piper model runs entirely on-device after its public assets are fetched.

**Use the script** uses the original local Emily pathway. All calls and appointments are simulated. No actual telephone call is made.

GitHub Pages: publish this repository's main branch from the root. No build command is required. Do not upload secrets or real customer conversations.
