# Emily · Skybots Voice Lab

A browser-based voice rehearsal tool. HTTPS and microphone permission are needed for spoken input. No login or payment required.

**Just talk** uses live local speech recognition and a free hosted language model for fictional practice text. It automatically uses the newer low-latency local Moonshine model on mobile and the higher-accuracy Small model on capable desktops, with automatic fallback if needed. The pre-call Enable microphone control discloses that an available browser speech service may process microphone audio; after permission, the call automatically prefers that service, with the local recognizer as a fallback. No speech is captured before Start call. Provider rate and availability limits apply. The captured greeting uses recorded neural audio. The live voice engine uses neural synthesis when prepared, an installed English voice when available, and an independent local diagnostic voice as a final audible fallback. Preparing the optional neural voice downloads model files; it is not required to start a call.

**Use the script** uses the original local Emily pathway. All calls and appointments are simulated. No actual telephone call is made.

GitHub Pages: publish this repository's main branch from the root. No build command is required. Do not upload secrets or real customer conversations.
